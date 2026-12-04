-- Mailbox health: Google revokes the refresh token after a password change,
-- a 2FA reset or a removed permission. The server records it, so the admin
-- page shows which mailbox needs to be connected again.
alter table public.supportos_mailboxes
  add column auth_status text not null default 'ok' check (auth_status in ('ok', 'reconnect')),
  add column auth_failed_at timestamptz;

-- Access groups: a mailbox can be given to a whole group, and single people of
-- that group can be excluded from one mailbox.
create table public.supportos_mail_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  created_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index supportos_mail_groups_name_idx on public.supportos_mail_groups (lower(btrim(name)));
create index supportos_mail_groups_created_by_idx on public.supportos_mail_groups (created_by);

create table public.supportos_mail_group_members (
  group_id uuid not null references public.supportos_mail_groups(id) on delete cascade,
  user_id uuid not null references public.supportos_users(id) on delete cascade,
  added_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index supportos_mail_group_members_user_idx on public.supportos_mail_group_members (user_id, group_id);
create index supportos_mail_group_members_added_by_idx on public.supportos_mail_group_members (added_by);

create table public.supportos_mailbox_group_access (
  mailbox_id uuid not null references public.supportos_mailboxes(id) on delete cascade,
  group_id uuid not null references public.supportos_mail_groups(id) on delete cascade,
  granted_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (mailbox_id, group_id)
);
create index supportos_mailbox_group_access_group_idx on public.supportos_mailbox_group_access (group_id, mailbox_id);
create index supportos_mailbox_group_access_granted_by_idx on public.supportos_mailbox_group_access (granted_by);

create table public.supportos_mailbox_exclusions (
  mailbox_id uuid not null references public.supportos_mailboxes(id) on delete cascade,
  user_id uuid not null references public.supportos_users(id) on delete cascade,
  excluded_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (mailbox_id, user_id)
);
create index supportos_mailbox_exclusions_user_idx on public.supportos_mailbox_exclusions (user_id);
create index supportos_mailbox_exclusions_excluded_by_idx on public.supportos_mailbox_exclusions (excluded_by);

-- Who can open a mailbox: direct access, or a group's access minus exclusions.
-- A direct grant always wins over an exclusion.
create view public.supportos_mailbox_access with (security_invoker = true) as
  select m.mailbox_id, m.user_id, null::uuid as group_id
  from public.supportos_mailbox_members m
  union all
  select a.mailbox_id, gm.user_id, a.group_id
  from public.supportos_mailbox_group_access a
  join public.supportos_mail_group_members gm on gm.group_id = a.group_id
  where not exists (
    select 1 from public.supportos_mailbox_exclusions e
    where e.mailbox_id = a.mailbox_id and e.user_id = gm.user_id
  );

alter table public.supportos_mail_groups enable row level security;
alter table public.supportos_mail_group_members enable row level security;
alter table public.supportos_mailbox_group_access enable row level security;
alter table public.supportos_mailbox_exclusions enable row level security;
revoke all on public.supportos_mail_groups, public.supportos_mail_group_members,
  public.supportos_mailbox_group_access, public.supportos_mailbox_exclusions,
  public.supportos_mailbox_access from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_mail_groups, public.supportos_mail_group_members,
  public.supportos_mailbox_group_access, public.supportos_mailbox_exclusions to service_role;
grant select on public.supportos_mailbox_access to service_role;
