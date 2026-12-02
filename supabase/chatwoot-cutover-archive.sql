-- Run only after the production Chatwoot API is paused and in-flight requests have drained.
-- Archive the current account's unscoped state before changing CHATWOOT_* credentials.
-- For rollback, pause chat traffic again and restore the archived rows before resuming the old account.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

lock table public.supportos_chatwoot_router_state,
  public.supportos_chatwoot_presence,
  public.supportos_chatwoot_routing,
  public.supportos_chatwoot_agent_limits,
  public.supportos_chatwoot_widget_settings,
  public.supportos_chatwoot_operations,
  public.supportos_chatwoot_webhook_config in share row exclusive mode;

do $$
begin
  if exists (select 1 from public.supportos_chatwoot_router_state where router_lease_until > now())
    or exists (select 1 from public.supportos_chatwoot_routing where operation_token is not null and operation_expires_at > now())
    or exists (select 1 from public.supportos_chatwoot_presence where accepting and heartbeat_at > now() - interval '90 seconds') then
    raise exception 'Chatwoot is still active. Keep traffic paused and retry after routing and presence have drained.';
  end if;
end;
$$;

create schema if not exists private;
-- No IF NOT EXISTS: accidentally rerunning this transaction must never overwrite the backup.
create table private.supportos_chatwoot_cutover_archive (
  archived_at timestamptz not null default now(),
  snapshot jsonb not null
);
alter table private.supportos_chatwoot_cutover_archive enable row level security;
revoke all on private.supportos_chatwoot_cutover_archive from public, anon, authenticated, service_role;

insert into private.supportos_chatwoot_cutover_archive (snapshot)
select jsonb_build_object(
  'presence', (select coalesce(jsonb_agg(to_jsonb(row)), '[]') from public.supportos_chatwoot_presence row),
  'routing', (select coalesce(jsonb_agg(to_jsonb(row)), '[]') from public.supportos_chatwoot_routing row),
  'agent_limits', (select coalesce(jsonb_agg(to_jsonb(row)), '[]') from public.supportos_chatwoot_agent_limits row),
  'widget_settings', (select coalesce(jsonb_agg(to_jsonb(row)), '[]') from public.supportos_chatwoot_widget_settings row),
  'operations', (select to_jsonb(row) from public.supportos_chatwoot_operations row where id = 'main'),
  'router_state', (select to_jsonb(row) - 'schedule_key' from public.supportos_chatwoot_router_state row where id = 'main'),
  'webhook_config', (select to_jsonb(row) from public.supportos_chatwoot_webhook_config row where id = 'main')
);

delete from public.supportos_chatwoot_presence;
delete from public.supportos_chatwoot_routing;
delete from public.supportos_chatwoot_agent_limits;
delete from public.supportos_chatwoot_widget_settings;
delete from public.supportos_chatwoot_webhook_config;
update public.supportos_chatwoot_operations set
  settings = settings || '{"agents":{},"inboxes":{}}', updated_at = now(), updated_by = null
where id = 'main';
update public.supportos_chatwoot_router_state set
  last_agent_id = null, last_inbox_id = null, last_run_at = null,
  router_lease_token = null, router_lease_until = null, updated_at = now()
where id = 'main';

commit;
