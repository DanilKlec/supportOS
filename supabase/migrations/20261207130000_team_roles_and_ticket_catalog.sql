-- 1. Roles KYC, Risk and VIP: for now they only open tickets. Each role is
--    linked to its team, so giving someone the role puts them on the team.
-- 2. A team joins chats only when it is switched on and its role allows chats.
-- 3. Ticket types (with their list fields) and macros move from the code into
--    directories edited in the admin panel.
-- Safe to run again.

insert into public.supportos_roles (id, name, description, is_system, level) values
  ('kyc', 'KYC', 'Тикеты команды KYC: верификация игроков', false, 10),
  ('risk', 'Risk', 'Тикеты команды Risk', false, 10),
  ('vip', 'VIP', 'Тикеты команды VIP', false, 10)
on conflict (id) do nothing;

insert into public.supportos_role_permissions (role_id, permission_id)
select r.id, p.id
from (values ('kyc'), ('risk'), ('vip')) as r(id)
cross join (values ('work'), ('tickets.use')) as p(id)
on conflict do nothing;

-- KYC takes player verification tickets from Risk.
insert into public.supportos_teams (id, name, description)
values ('kyc', 'KYC', 'Верификация игроков')
on conflict (id) do nothing;

-- A team already linked to another role keeps it.
update public.supportos_teams set role_id = id, updated_at = now()
where id in ('kyc', 'risk', 'vip') and role_id is null;

-- Teams that already have a chat team stay in chats; the others join when switched on.
alter table public.supportos_teams add column if not exists in_chats boolean not null default false;
update public.supportos_teams set in_chats = true where chatwoot_team_id is not null and not in_chats;

-- Ticket types: the team that gets them, the starting priority and the fields
-- the author fills in. A type in use is archived, never deleted.
create table if not exists public.supportos_ticket_types (
  id text primary key check (id ~ '^[a-z][a-z0-9_]{1,39}$'),
  name text not null check (char_length(name) between 1 and 80),
  team_id text not null references public.supportos_teams(id) on delete restrict,
  priority text not null default 'normal' check (priority in ('normal', 'high', 'urgent')),
  fields jsonb not null default '[]'::jsonb check (jsonb_typeof(fields) = 'array' and pg_column_size(fields) <= 16000),
  position integer not null default 0,
  archived boolean not null default false,
  updated_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists supportos_ticket_types_team_idx on public.supportos_ticket_types (team_id);
create index if not exists supportos_ticket_types_updated_by_idx on public.supportos_ticket_types (updated_by);

-- Macros: a status and a comment a team applies in one click. No teams means every team.
create table if not exists public.supportos_ticket_macros (
  id text primary key check (id ~ '^[a-z][a-z0-9_]{1,39}$'),
  name text not null check (char_length(name) between 1 and 80),
  status text not null check (status in ('new', 'in_progress', 'need_info', 'resolved', 'rejected', 'closed')),
  comment text not null default '' check (char_length(comment) <= 2000),
  teams text[],
  position integer not null default 0,
  archived boolean not null default false,
  updated_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists supportos_ticket_macros_updated_by_idx on public.supportos_ticket_macros (updated_by);

alter table public.supportos_ticket_types enable row level security;
alter table public.supportos_ticket_macros enable row level security;
revoke all on public.supportos_ticket_types, public.supportos_ticket_macros from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_ticket_types, public.supportos_ticket_macros to service_role;

-- What was in the code until now. Rows already edited in the admin panel stay.
insert into public.supportos_ticket_types (id, name, team_id, priority, fields, position) values
  ('account_closure', 'Закрытие аккаунта', 'vip', 'high', '[{"id":"reason","label":"Причина","kind":"select","required":true,"options":["Самоисключение / ответственная игра","Не устраивает сервис","Создаёт новый аккаунт","Другое"]},{"id":"balance","label":"Баланс на счёте","kind":"select","required":false,"options":["Нет баланса","Есть баланс, нужен вывод","Не уточнял(а)"]}]'::jsonb, 10),
  ('vip_request', 'Запрос для VIP-менеджера', 'vip', 'normal', '[]'::jsonb, 20),
  ('verification', 'Верификация', 'kyc', 'normal', '[{"id":"documents","label":"Документы получены","kind":"select","required":false,"options":["Да","Нет","Частично"]}]'::jsonb, 30),
  ('risk_check', 'Проверка Risk', 'risk', 'normal', '[{"id":"reason","label":"Причина","kind":"select","required":true,"options":["Мультиаккаунт","Подозрительные ставки","Подозрительный платёж","Другое"]}]'::jsonb, 40),
  ('payment', 'Платёж / вывод', 'finance', 'high', '[{"id":"amount","label":"Сумма и валюта","kind":"text","required":false,"options":[]},{"id":"transaction","label":"ID транзакции","kind":"text","required":false,"options":[]}]'::jsonb, 50),
  ('technical', 'Техническая проблема', 'tech', 'normal', '[{"id":"device","label":"Устройство / браузер","kind":"text","required":false,"options":[]}]'::jsonb, 60),
  ('other', 'Другое', 'vip', 'normal', '[]'::jsonb, 70)
on conflict (id) do nothing;

insert into public.supportos_ticket_macros (id, name, status, comment, teams, position) values
  ('ask_documents', 'Запросить документы', 'need_info', 'Попросите игрока прислать документы для верификации: фото документа, удостоверяющего личность, и подтверждение адреса (не старше 3 месяцев).', array['kyc', 'risk', 'vip'], 10),
  ('ask_details', 'Нужно уточнение', 'need_info', 'Уточните у игрока, пожалуйста: ', null, 20),
  ('ask_transaction', 'Запросить данные платежа', 'need_info', 'Попросите игрока прислать ID транзакции, сумму, дату и скриншот из банка или платёжной системы.', array['finance'], 30),
  ('in_progress', 'Взяли в работу', 'in_progress', 'Взяли в работу, вернёмся с ответом.', null, 40),
  ('escalated', 'Передано разработчикам', 'in_progress', 'Передали проблему разработчикам, срок ответа сообщим дополнительно.', array['tech'], 50),
  ('rejected', 'Отклонить', 'rejected', 'Запрос отклонён. Причина: ', null, 60)
on conflict (id) do nothing;
