-- Zammad integration and team productivity.
-- 1. One Zammad connection: its address, a sealed API token and a sealed
--    webhook signing token. Only the server reads them.
-- 2. A copy of Zammad tickets, their messages and agents, kept fresh by the
--    webhook and by a catch-up sync. Statistics are counted from this copy.
-- 3. Zammad groups are linked to SupportOS teams.
-- 4. Permission team.stats opens the productivity page.
-- Safe to run again.

create table if not exists public.supportos_zammad_settings (
  id smallint primary key default 1 check (id = 1),
  base_url text check (base_url is null or base_url ~ '^https://[^/?#@]+$'),
  token_sealed text,
  webhook_secret_sealed text,
  sync_enabled boolean not null default true,
  last_sync_at timestamptz,
  sync_cursor timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 500),
  updated_by uuid references public.supportos_users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists supportos_zammad_settings_updated_by_idx on public.supportos_zammad_settings (updated_by);

create table if not exists public.supportos_zammad_groups (
  id integer primary key,
  name text not null default '',
  active boolean not null default true,
  team_id text references public.supportos_teams(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists supportos_zammad_groups_team_idx on public.supportos_zammad_groups (team_id);

-- Zammad people. An agent is matched to a SupportOS account by email.
create table if not exists public.supportos_zammad_users (
  id integer primary key,
  email text not null default '',
  name text not null default '',
  agent boolean not null default false,
  active boolean not null default true,
  user_id uuid references public.supportos_users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists supportos_zammad_users_user_idx on public.supportos_zammad_users (user_id);
create index if not exists supportos_zammad_users_email_idx on public.supportos_zammad_users (lower(email));

create table if not exists public.supportos_zammad_tickets (
  id integer primary key,
  number text not null,
  title text not null default '',
  state text not null default '',
  state_type text not null default '',
  priority_id integer,
  group_id integer,
  owner_id integer,
  customer_id integer,
  channel text not null default '',
  customer_name text not null default '',
  customer_email text not null default '',
  tags text[] not null default '{}',
  article_count integer not null default 0,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  first_response_at timestamptz,
  first_response_escalation_at timestamptz,
  close_at timestamptz,
  close_escalation_at timestamptz,
  escalation_at timestamptz,
  pending_time timestamptz,
  last_contact_customer_at timestamptz,
  last_contact_agent_at timestamptz,
  synced_at timestamptz not null default now()
);
create index if not exists supportos_zammad_tickets_updated_idx on public.supportos_zammad_tickets (updated_at desc);
create index if not exists supportos_zammad_tickets_created_idx on public.supportos_zammad_tickets (created_at);
create index if not exists supportos_zammad_tickets_close_idx on public.supportos_zammad_tickets (close_at);
create index if not exists supportos_zammad_tickets_owner_idx on public.supportos_zammad_tickets (owner_id, state_type);
create index if not exists supportos_zammad_tickets_group_idx on public.supportos_zammad_tickets (group_id);

create table if not exists public.supportos_zammad_articles (
  id integer primary key,
  ticket_id integer not null references public.supportos_zammad_tickets(id) on delete cascade,
  sender text not null default '',
  kind text not null default '',
  internal boolean not null default false,
  created_by_id integer,
  author text not null default '',
  body text not null default '' check (char_length(body) <= 20000),
  html boolean not null default false,
  created_at timestamptz not null
);
create index if not exists supportos_zammad_articles_ticket_idx on public.supportos_zammad_articles (ticket_id, created_at);
create index if not exists supportos_zammad_articles_author_idx on public.supportos_zammad_articles (created_by_id, created_at);
create index if not exists supportos_zammad_articles_created_idx on public.supportos_zammad_articles (created_at);

-- State and owner changes seen by the sync: reopenings and handovers.
create table if not exists public.supportos_zammad_events (
  id bigint generated always as identity primary key,
  ticket_id integer not null references public.supportos_zammad_tickets(id) on delete cascade,
  kind text not null check (kind in ('state', 'owner', 'reopen')),
  before text,
  after text,
  owner_id integer,
  at timestamptz not null default now()
);
create index if not exists supportos_zammad_events_ticket_idx on public.supportos_zammad_events (ticket_id);
create index if not exists supportos_zammad_events_at_idx on public.supportos_zammad_events (at, kind);

-- Webhook deliveries: a repeated delivery is ignored. The last ones are shown in the admin panel.
create table if not exists public.supportos_zammad_deliveries (
  id text primary key check (char_length(id) between 1 and 120),
  trigger_name text not null default '' check (char_length(trigger_name) <= 200),
  ticket_id integer,
  ok boolean not null default true,
  note text not null default '' check (char_length(note) <= 300),
  received_at timestamptz not null default now()
);
create index if not exists supportos_zammad_deliveries_received_idx on public.supportos_zammad_deliveries (received_at desc);

do $$ declare t text; begin
  foreach t in array array['supportos_zammad_settings', 'supportos_zammad_groups', 'supportos_zammad_users',
    'supportos_zammad_tickets', 'supportos_zammad_articles', 'supportos_zammad_events', 'supportos_zammad_deliveries'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
grant usage, select on sequence public.supportos_zammad_events_id_seq to service_role;

insert into public.supportos_permissions (id, name, description, creator_only)
values ('team.stats', 'Статистика команды', 'Продуктивность сотрудников и команд по тикетам', false)
on conflict (id) do nothing;

insert into public.supportos_role_permissions (role_id, permission_id)
select r.id, 'team.stats' from public.supportos_roles r where r.id in ('creator', 'admin', 'shift')
on conflict do nothing;
