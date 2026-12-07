-- Roles KYC, Risk and VIP: for now they only open tickets. Each role is linked
-- to its team, so giving someone the role puts them on the team and its queue.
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
