create table public.supportos_team_announcements (
  id uuid primary key,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  message text not null check (char_length(btrim(message)) between 1 and 2000),
  author_id uuid references auth.users(id) on delete set null,
  author_name text not null check (char_length(btrim(author_name)) between 1 and 120),
  created_at timestamptz not null default now()
);

create index supportos_team_announcements_order_idx on public.supportos_team_announcements (created_at desc, id desc);
create index supportos_team_announcements_author_idx on public.supportos_team_announcements (author_id);

alter table public.supportos_team_announcements enable row level security;
revoke all on public.supportos_team_announcements from public, anon, authenticated, service_role;
grant select, insert on public.supportos_team_announcements to service_role;
