-- Automation of players' letters on the Tickets page: rules that tag a new
-- letter and hand it to a team, the response target (SLA) with working hours,
-- automatic assignment and closing, answers in one click, who is writing an
-- answer right now and the player's rating of an answer.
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

-- Working hours for the response target: the timer runs only on these days and
-- hours in this time zone (all day, every day by default).
alter table public.supportos_mail_automation
  add column if not exists sla_days smallint[] not null default '{1,2,3,4,5,6,7}',
  add column if not exists sla_from_hour smallint not null default 0 check (sla_from_hour between 0 and 23),
  add column if not exists sla_to_hour smallint not null default 24 check (sla_to_hour between 1 and 24),
  add column if not exists sla_timezone text not null default 'Europe/Bucharest' check (char_length(sla_timezone) between 1 and 64),
  add column if not exists csat boolean not null default false;

-- Answers in one click: a mail template, tags to set and the status after sending.
create table if not exists public.supportos_mail_quick_replies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  position integer not null default 0,
  template_id uuid not null references public.supportos_mail_templates(id) on delete cascade,
  tag_ids uuid[] not null default '{}',
  status_after text check (status_after in ('open', 'pending', 'closed')),
  created_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists supportos_mail_quick_replies_template_idx on public.supportos_mail_quick_replies (template_id);
create index if not exists supportos_mail_quick_replies_created_by_idx on public.supportos_mail_quick_replies (created_by);
alter table public.supportos_mail_quick_replies enable row level security;
revoke all on public.supportos_mail_quick_replies from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.supportos_mail_quick_replies to service_role;

-- Who is writing an answer to a letter right now, so two people don't answer it twice.
create table if not exists public.supportos_mail_drafting (
  mailbox_id uuid not null references public.supportos_mailboxes(id) on delete cascade,
  thread_id text not null check (char_length(thread_id) between 1 and 200),
  user_id uuid not null references public.supportos_users(id) on delete cascade,
  at timestamptz not null default now(),
  primary key (mailbox_id, thread_id, user_id)
);
create index if not exists supportos_mail_drafting_user_idx on public.supportos_mail_drafting (user_id);
alter table public.supportos_mail_drafting enable row level security;
revoke all on public.supportos_mail_drafting from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.supportos_mail_drafting to service_role;

create or replace function public.supportos_mail_drafting_touch(p_mailbox uuid, p_thread text, p_user uuid)
returns void
language sql
set search_path = public
as $$
  insert into public.supportos_mail_drafting (mailbox_id, thread_id, user_id, at)
  values (p_mailbox, p_thread, p_user, now())
  on conflict (mailbox_id, thread_id, user_id) do update set at = excluded.at;
  delete from public.supportos_mail_drafting where at < now() - interval '10 minutes';
$$;
revoke all on function public.supportos_mail_drafting_touch(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.supportos_mail_drafting_touch(uuid, text, uuid) to service_role;

-- The player's rating of an answer, from the link at the end of the letter.
create table if not exists public.supportos_mail_ratings (
  token text primary key check (token ~ '^[0-9a-f]{32}$'),
  mailbox_id uuid not null references public.supportos_mailboxes(id) on delete cascade,
  thread_id text not null check (char_length(thread_id) between 1 and 200),
  agent_id uuid references public.supportos_users(id) on delete set null,
  score smallint check (score in (-1, 1)),
  created_at timestamptz not null default now(),
  rated_at timestamptz
);
create index if not exists supportos_mail_ratings_thread_idx on public.supportos_mail_ratings (mailbox_id, thread_id);
create index if not exists supportos_mail_ratings_agent_idx on public.supportos_mail_ratings (agent_id);
create index if not exists supportos_mail_ratings_rated_idx on public.supportos_mail_ratings (rated_at) where rated_at is not null;
alter table public.supportos_mail_ratings enable row level security;
revoke all on public.supportos_mail_ratings from public, anon, authenticated, service_role;
grant select, insert, update on public.supportos_mail_ratings to service_role;
