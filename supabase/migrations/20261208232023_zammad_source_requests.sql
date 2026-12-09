create table public.supportos_zammad_source_requests (
  actor_id uuid not null references public.supportos_users(id) on delete cascade,
  request_id uuid not null,
  fingerprint text not null check (length(fingerprint) = 64),
  result jsonb,
  created_at timestamptz not null default now(),
  primary key (actor_id, request_id)
);

alter table public.supportos_zammad_source_requests enable row level security;
revoke all on public.supportos_zammad_source_requests from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_zammad_source_requests to service_role;
