-- The agent monitor was removed from the app on 2026-11-27 (LiveChat removal).
-- Its tables, sequences and RPCs are no longer read or written by any code.
-- Dropped without an archive at the owner's request on 2026-12-02.
-- Permissions monitor.read/monitor.write stay: Chatwoot supervision reuses them.
drop function if exists public.monitor_assign(date, text, text, boolean, text);
drop function if exists public.monitor_import_schedule(date, jsonb, jsonb, text);
drop function if exists public.monitor_ingest(jsonb, timestamp with time zone, text);
drop function if exists public.monitor_lock(text, integer);
drop function if exists public.monitor_login_limit(text);
drop function if exists public.monitor_report(date, timestamp with time zone);

drop table if exists public.monitor_assignment_audit;
drop table if exists public.monitor_assignments;
drop table if exists public.monitor_observations;
drop table if exists public.monitor_agents;
drop table if exists public.monitor_control;
