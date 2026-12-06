-- SLA for tickets: each priority has a time for the team's first reaction and
-- for the resolution. The clock runs around the clock and stops while the team
-- waits for the author ("need_info"); the pause is added to the resolve deadline.
alter table public.supportos_tickets
  add column if not exists first_response_at timestamptz,
  add column if not exists response_due_at timestamptz,
  add column if not exists resolve_due_at timestamptz,
  add column if not exists sla_paused_at timestamptz;

-- Existing open tickets get deadlines from the same table the server uses
-- (shared/ticket-types.js: ticketSla), counted from their creation.
update public.supportos_tickets t
set response_due_at = t.created_at + make_interval(mins => s.response),
    resolve_due_at = t.created_at + make_interval(mins => s.resolve),
    sla_paused_at = case when t.status = 'need_info' then now() end
from (values ('normal', 240, 1440), ('high', 60, 480), ('urgent', 15, 120)) as s(priority, response, resolve)
where s.priority = t.priority and t.response_due_at is null;

-- A ticket that someone already took or answered has had its first reaction.
update public.supportos_tickets t
set first_response_at = coalesce(
  (select min(e.created_at) from public.supportos_ticket_events e
   where e.ticket_id = t.id and e.kind <> 'created' and e.actor_id is distinct from t.author_id),
  case when t.assignee_id is not null or t.status <> 'new' then t.updated_at end)
where t.first_response_at is null;

create index if not exists supportos_tickets_resolve_due_idx
  on public.supportos_tickets (resolve_due_at) where status in ('new', 'in_progress', 'need_info');

-- Files attached to a ticket. They live in the private "ticket-attachments"
-- bucket under <ticket id>/<attachment id>; browsers get a short signed link
-- from the server after the ticket access check.
create table if not exists public.supportos_ticket_attachments (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.supportos_tickets(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  mime text not null check (char_length(mime) between 3 and 120),
  size integer not null check (size between 1 and 2621440),
  path text not null unique check (path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$'),
  uploaded_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists supportos_ticket_attachments_ticket_idx on public.supportos_ticket_attachments (ticket_id, created_at);
create index if not exists supportos_ticket_attachments_uploaded_by_idx on public.supportos_ticket_attachments (uploaded_by);

alter table public.supportos_ticket_attachments enable row level security;
revoke all on public.supportos_ticket_attachments from public, anon, authenticated, service_role;
grant select, insert on public.supportos_ticket_attachments to service_role;

alter table public.supportos_ticket_events drop constraint if exists supportos_ticket_events_kind_check;
alter table public.supportos_ticket_events add constraint supportos_ticket_events_kind_check
  check (kind in ('created', 'status', 'assignee', 'priority', 'comment', 'attachment'));

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets(id, name, public, file_size_limit)
    values ('ticket-attachments', 'ticket-attachments', false, 2621440)
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;
  end if;
end $$;
