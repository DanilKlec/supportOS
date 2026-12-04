-- Built-in tickets: an agent hands a player's request from a chat or a letter
-- to the team that resolves it (VIP for account closure, and so on).
create table public.supportos_ticket_teams (
  id text primary key check (id ~ '^[a-z][a-z0-9_-]{1,39}$'),
  name text not null check (char_length(name) between 1 and 80),
  created_at timestamptz not null default now()
);

create table public.supportos_ticket_team_members (
  team_id text not null references public.supportos_ticket_teams(id) on delete cascade,
  user_id uuid not null references public.supportos_users(id) on delete cascade,
  added_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

create index supportos_ticket_team_members_user_idx on public.supportos_ticket_team_members (user_id, team_id);
create index supportos_ticket_team_members_added_by_idx on public.supportos_ticket_team_members (added_by);

create table public.supportos_tickets (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity unique,
  type text not null check (type ~ '^[a-z][a-z0-9_]{1,39}$'),
  team_id text not null references public.supportos_ticket_teams(id),
  status text not null default 'new' check (status in ('new', 'in_progress', 'need_info', 'resolved', 'rejected', 'closed')),
  priority text not null default 'normal' check (priority in ('normal', 'high', 'urgent')),
  title text not null check (char_length(title) between 1 and 200),
  details text not null default '' check (char_length(details) <= 8000),
  fields jsonb not null default '{}'::jsonb check (jsonb_typeof(fields) = 'object' and pg_column_size(fields) <= 16000),
  player jsonb not null default '{}'::jsonb check (jsonb_typeof(player) = 'object' and pg_column_size(player) <= 4000),
  source_kind text not null default 'manual' check (source_kind in ('chat', 'mail', 'manual')),
  source jsonb not null default '{}'::jsonb check (jsonb_typeof(source) = 'object' and pg_column_size(source) <= 4000),
  author_id uuid references public.supportos_users(id) on delete set null,
  assignee_id uuid references public.supportos_users(id) on delete set null,
  resolution text not null default '' check (char_length(resolution) <= 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index supportos_tickets_team_status_idx on public.supportos_tickets (team_id, status, created_at desc);
create index supportos_tickets_author_idx on public.supportos_tickets (author_id, created_at desc);
create index supportos_tickets_assignee_idx on public.supportos_tickets (assignee_id, status);
create index supportos_tickets_player_login_idx on public.supportos_tickets ((lower(player->>'login'))) where player ? 'login';
create index supportos_tickets_player_email_idx on public.supportos_tickets ((lower(player->>'email'))) where player ? 'email';

create table public.supportos_ticket_events (
  id bigint generated always as identity primary key,
  ticket_id uuid not null references public.supportos_tickets(id) on delete cascade,
  actor_id uuid references public.supportos_users(id) on delete set null,
  kind text not null check (kind in ('created', 'status', 'assignee', 'priority', 'comment')),
  body text not null default '' check (char_length(body) <= 4000),
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  created_at timestamptz not null default now()
);

create index supportos_ticket_events_ticket_idx on public.supportos_ticket_events (ticket_id, id);
create index supportos_ticket_events_actor_idx on public.supportos_ticket_events (actor_id);

alter table public.supportos_ticket_teams enable row level security;
alter table public.supportos_ticket_team_members enable row level security;
alter table public.supportos_tickets enable row level security;
alter table public.supportos_ticket_events enable row level security;
revoke all on public.supportos_ticket_teams, public.supportos_ticket_team_members,
  public.supportos_tickets, public.supportos_ticket_events from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.supportos_ticket_teams, public.supportos_ticket_team_members to service_role;
grant select, insert, update on public.supportos_tickets to service_role;
grant select, insert on public.supportos_ticket_events to service_role;

insert into public.supportos_ticket_teams (id, name) values
  ('vip', 'VIP-команда'),
  ('finance', 'Финансы'),
  ('risk', 'Риск и верификация'),
  ('tech', 'Технический отдел');
