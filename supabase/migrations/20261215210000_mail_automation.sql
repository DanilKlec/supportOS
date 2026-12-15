-- Automation of players' letters on the Tickets page: rules that tag a new
-- letter and hand it to a team, the team's response target (SLA), automatic
-- assignment and closing letters the player stopped answering.
-- Safe to run more than once.

create table if not exists public.supportos_mail_rules (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  position integer not null default 0,
  enabled boolean not null default true,
  match_field text not null default 'any' check (match_field in ('any', 'subject', 'text', 'from', 'to')),
  match_text text not null check (char_length(btrim(match_text)) between 1 and 200),
  mailbox_id uuid references public.supportos_mailboxes(id) on delete cascade,
  tag_ids uuid[] not null default '{}',
  team_id text references public.supportos_teams(id) on delete set null,
  created_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists supportos_mail_rules_mailbox_idx on public.supportos_mail_rules (mailbox_id);
create index if not exists supportos_mail_rules_team_idx on public.supportos_mail_rules (team_id);
create index if not exists supportos_mail_rules_created_by_idx on public.supportos_mail_rules (created_by);

alter table public.supportos_mail_rules enable row level security;
revoke all on public.supportos_mail_rules from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.supportos_mail_rules to service_role;

-- One row of settings for the whole workspace.
create table if not exists public.supportos_mail_automation (
  id boolean primary key default true check (id),
  sla_minutes integer not null default 30 check (sla_minutes between 0 and 10080),
  autoclose_days integer not null default 0 check (autoclose_days between 0 and 60),
  autoassign boolean not null default false,
  updated_by uuid references public.supportos_users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists supportos_mail_automation_updated_by_idx on public.supportos_mail_automation (updated_by);
insert into public.supportos_mail_automation (id) values (true) on conflict do nothing;

alter table public.supportos_mail_automation enable row level security;
revoke all on public.supportos_mail_automation from public, anon, authenticated, service_role;
grant select, insert, update on public.supportos_mail_automation to service_role;

-- The team a letter was handed to by a rule.
alter table public.supportos_mail_threads
  add column if not exists team_id text references public.supportos_teams(id) on delete set null;
create index if not exists supportos_mail_threads_team_idx on public.supportos_mail_threads (team_id);
