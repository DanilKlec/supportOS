create table public.supportos_chatwoot_vip_profiles (
  account_key text not null check (account_key ~ '^[0-9a-f]{64}$'),
  team_id bigint not null check (team_id > 0),
  operator_user_id uuid references auth.users(id) on delete set null,
  operator_agent_id bigint not null check (operator_agent_id > 0),
  vip_agent_id bigint not null check (vip_agent_id > 0 and vip_agent_id <> operator_agent_id),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (account_key, vip_agent_id)
);

create unique index supportos_chatwoot_vip_current_operator_idx
  on public.supportos_chatwoot_vip_profiles (account_key, team_id, operator_user_id)
  where enabled;
create index supportos_chatwoot_vip_owner_idx
  on public.supportos_chatwoot_vip_profiles (operator_user_id);

alter table public.supportos_chatwoot_vip_profiles enable row level security;
revoke all on public.supportos_chatwoot_vip_profiles from public, anon, authenticated, service_role;
grant select, insert, update (enabled) on public.supportos_chatwoot_vip_profiles to service_role;
