-- Bonus catalogue, part 2: manual editing, archive, sections and history,
-- plus an import entry point for data moved from BonusHub.

alter table public.supportos_bonus_catalog
  alter column import_id drop not null,
  add column vip boolean not null default false,
  add column details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  add column source text not null default 'slack' check (source in ('slack', 'manual', 'import')),
  add column created_by uuid,
  add column created_by_name text not null default '',
  add column updated_at timestamptz not null default now(),
  add column updated_by uuid,
  add column updated_by_name text not null default '';

-- BonusHub keeps bonuses without a type; the length limit stays.
alter table public.supportos_bonus_catalog drop constraint supportos_bonus_catalog_bonus_type_check;
alter table public.supportos_bonus_catalog add constraint supportos_bonus_catalog_bonus_type_check
  check (char_length(bonus_type) <= 80);
create index supportos_bonus_catalog_dates on public.supportos_bonus_catalog (date_end, date_start);

create table public.supportos_bonus_history (
  id bigint generated always as identity primary key,
  bonus_id uuid not null,
  action text not null check (action in ('create', 'update', 'archive', 'restore', 'delete', 'import')),
  actor uuid,
  actor_name text not null default '',
  snapshot jsonb not null,
  at timestamptz not null default now()
);
create index supportos_bonus_history_at on public.supportos_bonus_history (at desc);
create index supportos_bonus_history_bonus on public.supportos_bonus_history (bonus_id, at desc);
alter table public.supportos_bonus_history enable row level security;
revoke all on public.supportos_bonus_history from public, anon, authenticated;
grant select, insert on public.supportos_bonus_history to service_role;

-- Same rules as BonusHub: sport by bonus type, VIP by flag/type/segment,
-- no-deposit unless the type or a minimum deposit says otherwise.
create or replace function public.supportos_bonus_direction(p_type text)
returns text language sql immutable set search_path = '' as $$
  select case when lower(p_type) ~ '(freebet|free money bet|no risk bet|sport|спорт|фрибет)' then 'sport' else 'casino' end
$$;

create or replace function public.supportos_bonus_is_vip(p_vip boolean, p_type text, p_segment text)
returns boolean language sql immutable set search_path = '' as $$
  select p_vip or lower(p_type) like '%vip%' or lower(p_segment) ~ '(vip|вип)'
$$;

create or replace function public.supportos_bonus_is_nodep(p_type text, p_min_deposit text)
returns boolean language sql immutable set search_path = '' as $$
  select case
    when lower(p_type) ~ '(no-deposit|no deposit|бездеп)' then true
    when lower(p_type) ~ '(deposit|депозит)' then false
    else coalesce(nullif(substring(replace(coalesce(p_min_deposit, ''), ',', '.') from '^\s*([0-9]+(\.[0-9]+)?)'), '')::numeric, 0) <= 0
  end
$$;

create or replace function public.supportos_bonus_json(b public.supportos_bonus_catalog)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', b.id, 'project', b.project, 'name', b.name, 'segment', b.segment, 'bonus_type', b.bonus_type,
    'vip', b.vip, 'date_start', b.date_start::text, 'date_end', b.date_end::text,
    'fields', b.fields, 'details', b.details, 'source', b.source,
    'archived', b.archived_at is not null,
    'status', public.supportos_bonus_status(b.archived_at, b.date_start, b.date_end),
    'direction', public.supportos_bonus_direction(b.bonus_type),
    'is_vip', public.supportos_bonus_is_vip(b.vip, b.bonus_type, b.segment),
    'is_nodep', public.supportos_bonus_is_nodep(b.bonus_type, b.fields->>'min_deposit'),
    'created_by_name', b.created_by_name, 'created_at', b.created_at,
    'updated_by_name', b.updated_by_name, 'updated_at', b.updated_at)
$$;

drop function public.supportos_bonus_catalog_read(text, text, text, text, integer, integer);
-- p_status: '' (current: active and upcoming), active, upcoming, ending (ends within 3 days),
-- archive (expired or archived), expired, archived, all.
create or replace function public.supportos_bonus_catalog_read(
  p_project text, p_type text, p_status text, p_search text, p_limit integer, p_offset integer,
  p_direction text default '', p_section text default '', p_sort text default '')
returns jsonb language sql stable security invoker set search_path = '' as $$
  with today as (select (now() at time zone 'UTC')::date as d),
  catalog as (
    select b.*, public.supportos_bonus_status(b.archived_at, b.date_start, b.date_end) as status
    from public.supportos_bonus_catalog b
  ), filtered as (
    select c.* from catalog c, today
    where (p_project = '' or c.project = p_project)
      and (p_type = '' or c.bonus_type = p_type)
      and (p_direction = '' or public.supportos_bonus_direction(c.bonus_type) = p_direction)
      and (p_section = ''
        or (p_section = 'vip' and public.supportos_bonus_is_vip(c.vip, c.bonus_type, c.segment))
        or (p_section = 'nodep' and public.supportos_bonus_is_nodep(c.bonus_type, c.fields->>'min_deposit')))
      and case p_status
        when '' then c.status in ('active', 'upcoming')
        when 'all' then true
        when 'archive' then c.status in ('expired', 'archived')
        when 'ending' then c.status = 'active' and c.date_end is not null and c.date_end <= today.d + 3
        else c.status = p_status end
      and (p_search = '' or concat_ws(' ', c.name, c.project, c.segment, c.bonus_type, c.fields::text, c.details::text) ilike p_search)
  ), ordered as (
    select id, row_number() over (order by
      case when p_sort = 'ending' or p_status = 'ending' then date_end end asc nulls last,
      case when p_status in ('archive', 'expired', 'archived') and p_sort <> 'oldest' then coalesce(date_end, created_at::date) end desc nulls last,
      case when p_sort = 'oldest' then coalesce(date_end, created_at::date) end asc nulls last,
      created_at desc, id desc) as ord
    from filtered
  ), page as (
    select * from ordered order by ord
    limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'items', coalesce((select jsonb_agg(public.supportos_bonus_json(b) order by p.ord)
      from page p join public.supportos_bonus_catalog b on b.id = p.id), '[]'::jsonb),
    'projects', coalesce((select jsonb_agg(project order by project) from (select distinct project from catalog) p), '[]'::jsonb),
    'types', coalesce((select jsonb_agg(bonus_type order by bonus_type) from (select distinct bonus_type from catalog where bonus_type <> '') t), '[]'::jsonb),
    'counts', (select jsonb_build_object(
      'active', count(*) filter (where c.status = 'active'),
      'upcoming', count(*) filter (where c.status = 'upcoming'),
      'ending', count(*) filter (where c.status = 'active' and c.date_end is not null and c.date_end <= today.d + 3),
      'archive', count(*) filter (where c.status in ('expired', 'archived')))
      from catalog c, today))
$$;

create or replace function public.supportos_bonus_log(p_bonus public.supportos_bonus_catalog, p_action text, p_actor uuid, p_actor_name text)
returns void language sql security invoker set search_path = '' as $$
  insert into public.supportos_bonus_history (bonus_id, action, actor, actor_name, snapshot)
  values (p_bonus.id, p_action, p_actor, coalesce(p_actor_name, ''), public.supportos_bonus_json(p_bonus))
$$;

-- Creates (p_id null) or updates a bonus from the page. Duplicates raise 23505.
create or replace function public.supportos_bonus_save(p_id uuid, p_row jsonb, p_actor uuid, p_actor_name text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v public.supportos_bonus_catalog;
begin
  if p_id is null then
    insert into public.supportos_bonus_catalog (project, name, segment, bonus_type, vip, date_start, date_end, fields, details,
      source, created_by, created_by_name, updated_by, updated_by_name)
    values (p_row->>'project', p_row->>'name', coalesce(p_row->>'segment', ''), coalesce(p_row->>'bonus_type', ''),
      coalesce((p_row->>'vip')::boolean, false), (p_row->>'date_start')::date, (p_row->>'date_end')::date,
      coalesce(p_row->'fields', '{}'::jsonb), coalesce(p_row->'details', '{}'::jsonb),
      'manual', p_actor, coalesce(p_actor_name, ''), p_actor, coalesce(p_actor_name, ''))
    returning * into v;
    perform public.supportos_bonus_log(v, 'create', p_actor, p_actor_name);
  else
    update public.supportos_bonus_catalog set
      project = p_row->>'project', name = p_row->>'name', segment = coalesce(p_row->>'segment', ''),
      bonus_type = coalesce(p_row->>'bonus_type', ''), vip = coalesce((p_row->>'vip')::boolean, false),
      date_start = (p_row->>'date_start')::date, date_end = (p_row->>'date_end')::date,
      fields = coalesce(p_row->'fields', '{}'::jsonb), details = coalesce(p_row->'details', '{}'::jsonb),
      updated_at = now(), updated_by = p_actor, updated_by_name = coalesce(p_actor_name, '')
    where id = p_id returning * into v;
    if v.id is null then return null; end if;
    perform public.supportos_bonus_log(v, 'update', p_actor, p_actor_name);
  end if;
  return public.supportos_bonus_json(v);
end $$;

create or replace function public.supportos_bonus_set_archived(p_id uuid, p_archived boolean, p_actor uuid, p_actor_name text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v public.supportos_bonus_catalog;
begin
  update public.supportos_bonus_catalog
  set archived_at = case when p_archived then coalesce(archived_at, now()) end,
      updated_at = now(), updated_by = p_actor, updated_by_name = coalesce(p_actor_name, '')
  where id = p_id returning * into v;
  if v.id is null then return null; end if;
  perform public.supportos_bonus_log(v, case when p_archived then 'archive' else 'restore' end, p_actor, p_actor_name);
  return public.supportos_bonus_json(v);
end $$;

create or replace function public.supportos_bonus_delete(p_id uuid, p_actor uuid, p_actor_name text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare v public.supportos_bonus_catalog;
begin
  delete from public.supportos_bonus_catalog where id = p_id returning * into v;
  if v.id is null then return false; end if;
  perform public.supportos_bonus_log(v, 'delete', p_actor, p_actor_name);
  return true;
end $$;

-- Archive cleanup: deletes bonuses that ended or were archived before p_before.
create or replace function public.supportos_bonus_purge_archive(p_before date, p_actor uuid, p_actor_name text)
returns integer language plpgsql security invoker set search_path = '' as $$
declare v public.supportos_bonus_catalog; n integer := 0;
begin
  for v in delete from public.supportos_bonus_catalog
    where (archived_at is not null and archived_at::date < p_before) or (date_end is not null and date_end < p_before
      and date_end < (now() at time zone 'UTC')::date)
    returning * loop
    perform public.supportos_bonus_log(v, 'delete', p_actor, p_actor_name);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.supportos_bonus_history_read(p_bonus uuid, p_search text, p_limit integer, p_offset integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with filtered as (
    select * from public.supportos_bonus_history h
    where (p_bonus is null or h.bonus_id = p_bonus)
      and (p_search = '' or concat_ws(' ', h.actor_name, h.action, h.snapshot->>'name', h.snapshot->>'project') ilike p_search)
  ), page as (
    select * from filtered order by at desc, id desc
    limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'bonus_id', bonus_id, 'action', action,
      'actor_name', actor_name, 'snapshot', snapshot, 'at', at) order by at desc, id desc) from page), '[]'::jsonb))
$$;

-- Moves bonuses from BonusHub. Rows already present (same project, name and start) are skipped.
create or replace function public.supportos_bonus_import(p_rows jsonb, p_actor_name text default 'BonusHub')
returns integer language plpgsql security invoker set search_path = '' as $$
declare v public.supportos_bonus_catalog; n integer := 0; r jsonb;
begin
  for r in select * from jsonb_array_elements(p_rows) loop
    insert into public.supportos_bonus_catalog (project, name, segment, bonus_type, vip, date_start, date_end, fields, details,
      archived_at, source, created_by_name, created_at, updated_by_name, updated_at)
    values (r->>'project', r->>'name', coalesce(r->>'segment', ''), coalesce(r->>'bonus_type', ''),
      coalesce((r->>'vip')::boolean, false), (r->>'date_start')::date, (r->>'date_end')::date,
      coalesce(r->'fields', '{}'::jsonb), coalesce(r->'details', '{}'::jsonb),
      case when coalesce((r->>'archived')::boolean, false) then coalesce((r->>'updated_at')::timestamptz, now()) end,
      'import', coalesce(r->>'created_by', ''), coalesce((r->>'created_at')::timestamptz, now()),
      coalesce(r->>'created_by', ''), coalesce((r->>'updated_at')::timestamptz, now()))
    on conflict do nothing
    returning * into v;
    if found then
      perform public.supportos_bonus_log(v, 'import', null, p_actor_name);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- Slack writes go to the history too.
create or replace function public.supportos_bonus_store(p_import uuid, p_rows jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare v_count integer; v_user text;
begin
  select slack_user_id into v_user from public.supportos_bonus_imports where id = p_import;
  with added as (
    insert into public.supportos_bonus_catalog (import_id, project, name, segment, bonus_type, vip, date_start, date_end,
      fields, source, created_by_name, updated_by_name)
    select p_import, r.project, r.name, coalesce(r.segment, ''), r.bonus_type, coalesce(r.vip, false), r.date_start, r.date_end,
      coalesce(r.fields, '{}'::jsonb), 'slack', 'Slack ' || coalesce(v_user, ''), 'Slack ' || coalesce(v_user, '')
    from jsonb_to_recordset(p_rows) as r(project text, name text, segment text, bonus_type text, vip boolean,
      date_start date, date_end date, fields jsonb)
    on conflict do nothing
    returning *
  ), logged as (
    insert into public.supportos_bonus_history (bonus_id, action, actor_name, snapshot)
    select a.id, 'create', a.created_by_name, public.supportos_bonus_json(a) from added a
    returning 1
  )
  select count(*) into v_count from logged;
  perform public.supportos_bonus_finish(p_import, 'accepted', v_count);
  return v_count;
end $$;

create or replace function public.supportos_bonus_undo(p_import uuid)
returns integer language plpgsql security invoker set search_path = '' as $$
declare v_self public.supportos_bonus_imports; v public.supportos_bonus_catalog; v_count integer := 0;
begin
  select * into v_self from public.supportos_bonus_imports where id = p_import;
  for v in update public.supportos_bonus_catalog b
    set archived_at = now(), archived_by_import = p_import, updated_at = now(), updated_by_name = 'Slack ' || v_self.slack_user_id
    where b.archived_at is null and b.import_id = (
      select i.id from public.supportos_bonus_imports i
      where i.slack_user_id = v_self.slack_user_id and i.channel_id = v_self.channel_id
        and i.workspace_id = v_self.workspace_id and i.command = 'bonus' and i.outcome = 'accepted'
        and exists (select 1 from public.supportos_bonus_catalog live where live.import_id = i.id and live.archived_at is null)
      order by i.message_ts::numeric desc limit 1)
    returning b.* loop
    perform public.supportos_bonus_log(v, 'archive', null, 'Slack ' || v_self.slack_user_id);
    v_count := v_count + 1;
  end loop;
  perform public.supportos_bonus_finish(p_import, 'accepted', v_count);
  return v_count;
end $$;

revoke all on function
  public.supportos_bonus_direction(text),
  public.supportos_bonus_is_vip(boolean, text, text),
  public.supportos_bonus_is_nodep(text, text),
  public.supportos_bonus_json(public.supportos_bonus_catalog),
  public.supportos_bonus_catalog_read(text, text, text, text, integer, integer, text, text, text),
  public.supportos_bonus_log(public.supportos_bonus_catalog, text, uuid, text),
  public.supportos_bonus_save(uuid, jsonb, uuid, text),
  public.supportos_bonus_set_archived(uuid, boolean, uuid, text),
  public.supportos_bonus_delete(uuid, uuid, text),
  public.supportos_bonus_purge_archive(date, uuid, text),
  public.supportos_bonus_history_read(uuid, text, integer, integer),
  public.supportos_bonus_import(jsonb, text)
from public, anon, authenticated;
grant execute on function
  public.supportos_bonus_direction(text),
  public.supportos_bonus_is_vip(boolean, text, text),
  public.supportos_bonus_is_nodep(text, text),
  public.supportos_bonus_json(public.supportos_bonus_catalog),
  public.supportos_bonus_catalog_read(text, text, text, text, integer, integer, text, text, text),
  public.supportos_bonus_log(public.supportos_bonus_catalog, text, uuid, text),
  public.supportos_bonus_save(uuid, jsonb, uuid, text),
  public.supportos_bonus_set_archived(uuid, boolean, uuid, text),
  public.supportos_bonus_delete(uuid, uuid, text),
  public.supportos_bonus_purge_archive(date, uuid, text),
  public.supportos_bonus_history_read(uuid, text, integer, integer),
  public.supportos_bonus_import(jsonb, text)
to service_role;
