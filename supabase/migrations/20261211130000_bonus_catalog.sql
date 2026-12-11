-- Bonus catalogue filled by the Slack bot. Only the server (service_role) reads
-- and writes it; the page goes through /api/bonus-catalog with bonuses.read.

create table public.supportos_bonus_imports (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  channel_id text not null,
  message_ts text not null check (message_ts ~ '^[0-9]{10,12}\.[0-9]{6}$'),
  slack_user_id text not null,
  command text not null check (command in ('bonus', 'undo', 'stats', 'help')),
  outcome text not null default 'pending' check (outcome in ('pending', 'accepted', 'rejected', 'failed')),
  affected integer not null default 0 check (affected >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, channel_id, message_ts)
);

create table public.supportos_bonus_catalog (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.supportos_bonus_imports(id),
  project text not null check (project ~ '^[A-Z0-9][A-Z0-9_-]{0,29}$'),
  name text not null check (char_length(trim(name)) between 1 and 180),
  segment text not null default '' check (char_length(segment) <= 180),
  bonus_type text not null check (char_length(trim(bonus_type)) between 1 and 80),
  date_start date,
  date_end date,
  fields jsonb not null default '{}'::jsonb check (jsonb_typeof(fields) = 'object'),
  archived_at timestamptz,
  archived_by_import uuid references public.supportos_bonus_imports(id),
  created_at timestamptz not null default now(),
  check ((date_start is null and date_end is null)
    or (date_start is not null and date_end is not null and date_start <= date_end))
);

create index supportos_bonus_catalog_browse on public.supportos_bonus_catalog (project, created_at desc);
create index supportos_bonus_catalog_import on public.supportos_bonus_catalog (import_id);
create index supportos_bonus_catalog_archived_by on public.supportos_bonus_catalog (archived_by_import);
create unique index supportos_bonus_catalog_live_unique on public.supportos_bonus_catalog
  (project, lower(trim(name)), lower(trim(bonus_type)), lower(trim(segment)),
   coalesce(date_start, date '0001-01-01'), coalesce(date_end, date '9999-12-31'))
  where archived_at is null;
-- As in the old sheet: the same named promotion with the same start in a project is a duplicate.
create unique index supportos_bonus_catalog_dated_unique on public.supportos_bonus_catalog
  (project, lower(trim(name)), date_start)
  where archived_at is null and date_start is not null;

alter table public.supportos_bonus_imports enable row level security;
alter table public.supportos_bonus_catalog enable row level security;
revoke all on public.supportos_bonus_imports, public.supportos_bonus_catalog from public, anon, authenticated;
grant select, insert, update on public.supportos_bonus_imports, public.supportos_bonus_catalog to service_role;

create or replace function public.supportos_bonus_status(p_archived timestamptz, p_start date, p_end date)
returns text language sql stable set search_path = '' as $$
  select case when p_archived is not null then 'archived'
    when p_start > (now() at time zone 'UTC')::date then 'upcoming'
    when p_end < (now() at time zone 'UTC')::date then 'expired'
    else 'active' end
$$;

-- Claims a Slack message once. Slack retries the same event; a retry of a
-- message still being processed or already done gets null. A failed one is retried.
create or replace function public.supportos_bonus_claim(
  p_workspace text, p_channel text, p_ts text, p_user text, p_command text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.supportos_bonus_imports (workspace_id, channel_id, message_ts, slack_user_id, command)
  values (p_workspace, p_channel, p_ts, p_user, p_command)
  on conflict (workspace_id, channel_id, message_ts) do update
    set outcome = 'pending', updated_at = now()
    where public.supportos_bonus_imports.outcome = 'failed'
       or (public.supportos_bonus_imports.outcome = 'pending'
           and public.supportos_bonus_imports.updated_at < now() - interval '5 minutes')
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.supportos_bonus_finish(p_import uuid, p_outcome text, p_affected integer default 0)
returns void language sql security invoker set search_path = '' as $$
  update public.supportos_bonus_imports
  set outcome = p_outcome, affected = greatest(p_affected, 0), updated_at = now()
  where id = p_import
$$;

-- Stores the parsed rows and marks the message accepted in one transaction.
create or replace function public.supportos_bonus_store(p_import uuid, p_rows jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare v_count integer;
begin
  insert into public.supportos_bonus_catalog (import_id, project, name, segment, bonus_type, date_start, date_end, fields)
  select p_import, r.project, r.name, coalesce(r.segment, ''), r.bonus_type, r.date_start, r.date_end, coalesce(r.fields, '{}'::jsonb)
  from jsonb_to_recordset(p_rows) as r(project text, name text, segment text, bonus_type text,
    date_start date, date_end date, fields jsonb)
  on conflict do nothing;
  get diagnostics v_count = row_count;
  perform public.supportos_bonus_finish(p_import, 'accepted', v_count);
  return v_count;
end $$;

-- #отмена: archives the author's latest batch that still has live rows.
create or replace function public.supportos_bonus_undo(p_import uuid)
returns integer language plpgsql security invoker set search_path = '' as $$
declare v_self public.supportos_bonus_imports; v_count integer;
begin
  select * into v_self from public.supportos_bonus_imports where id = p_import;
  update public.supportos_bonus_catalog b
  set archived_at = now(), archived_by_import = p_import
  where b.archived_at is null and b.import_id = (
    select i.id from public.supportos_bonus_imports i
    where i.slack_user_id = v_self.slack_user_id and i.channel_id = v_self.channel_id
      and i.workspace_id = v_self.workspace_id and i.command = 'bonus' and i.outcome = 'accepted'
      and exists (select 1 from public.supportos_bonus_catalog live where live.import_id = i.id and live.archived_at is null)
    order by i.message_ts::numeric desc limit 1);
  get diagnostics v_count = row_count;
  perform public.supportos_bonus_finish(p_import, 'accepted', v_count);
  return v_count;
end $$;

create or replace function public.supportos_bonus_stats()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with catalog as (
    select project, created_at, public.supportos_bonus_status(archived_at, date_start, date_end) as status
    from public.supportos_bonus_catalog)
  select jsonb_build_object(
    'active', count(*) filter (where status = 'active'),
    'expired', count(*) filter (where status = 'expired'),
    'upcoming', count(*) filter (where status = 'upcoming'),
    'archived', count(*) filter (where status = 'archived'),
    'week', count(*) filter (where created_at >= now() - interval '7 days' and status <> 'archived'),
    'month', count(*) filter (where created_at >= now() - interval '30 days' and status <> 'archived'),
    'by_project', coalesce((select jsonb_object_agg(project, n) from (
      select project, count(*) as n from catalog where status = 'active' group by project) p), '{}'::jsonb))
  from catalog
$$;

create or replace function public.supportos_bonus_catalog_read(
  p_project text, p_type text, p_status text, p_search text, p_limit integer, p_offset integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with catalog as (
    select id, project, name, segment, bonus_type, date_start::text as date_start, date_end::text as date_end,
      fields, created_at, public.supportos_bonus_status(archived_at, date_start, date_end) as status
    from public.supportos_bonus_catalog
  ), filtered as (
    select * from catalog
    where (p_project = '' or project = p_project)
      and (p_type = '' or bonus_type = p_type)
      and (case when p_status = '' then status <> 'archived' else status = p_status end)
      and (p_search = '' or concat_ws(' ', name, project, segment, bonus_type, fields::text) ilike p_search)
  ), page as (
    select * from filtered order by created_at desc, id desc
    limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'items', coalesce((select jsonb_agg(to_jsonb(page) order by created_at desc, id desc) from page), '[]'::jsonb),
    'projects', coalesce((select jsonb_agg(project order by project) from (select distinct project from catalog) p), '[]'::jsonb),
    'types', coalesce((select jsonb_agg(bonus_type order by bonus_type) from (select distinct bonus_type from catalog) t), '[]'::jsonb))
$$;

revoke all on function
  public.supportos_bonus_status(timestamptz, date, date),
  public.supportos_bonus_claim(text, text, text, text, text),
  public.supportos_bonus_finish(uuid, text, integer),
  public.supportos_bonus_store(uuid, jsonb),
  public.supportos_bonus_undo(uuid),
  public.supportos_bonus_stats(),
  public.supportos_bonus_catalog_read(text, text, text, text, integer, integer)
from public, anon, authenticated;
grant execute on function
  public.supportos_bonus_status(timestamptz, date, date),
  public.supportos_bonus_claim(text, text, text, text, text),
  public.supportos_bonus_finish(uuid, text, integer),
  public.supportos_bonus_store(uuid, jsonb),
  public.supportos_bonus_undo(uuid),
  public.supportos_bonus_stats(),
  public.supportos_bonus_catalog_read(text, text, text, text, integer, integer)
to service_role;
