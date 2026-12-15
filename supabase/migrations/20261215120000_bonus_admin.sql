-- Bonus catalogue admin: Slack bot switch, versioned Claude rules and rollback in the change log.

create table if not exists public.supportos_bonus_settings (
  id boolean primary key default true check (id),
  bot_enabled boolean not null default true,
  -- Messages posted before this moment are never processed (set when the bot is switched on).
  bot_enabled_at timestamptz not null default now(),
  updated_by uuid,
  updated_by_name text not null default '',
  updated_at timestamptz not null default now()
);
insert into public.supportos_bonus_settings (id) values (true) on conflict do nothing;
alter table public.supportos_bonus_settings enable row level security;
revoke all on public.supportos_bonus_settings from public, anon, authenticated;
grant select, insert, update on public.supportos_bonus_settings to service_role;

-- Each save is a new version; the newest one is in use.
create table if not exists public.supportos_bonus_rule_versions (
  id bigint generated always as identity primary key,
  rules text not null check (char_length(rules) <= 6000),
  note text not null default '' check (char_length(note) <= 200),
  restored_from bigint references public.supportos_bonus_rule_versions(id) on delete set null,
  actor uuid,
  actor_name text not null default '',
  at timestamptz not null default now()
);
create index if not exists supportos_bonus_rule_versions_at on public.supportos_bonus_rule_versions (id desc);
alter table public.supportos_bonus_rule_versions enable row level security;
revoke all on public.supportos_bonus_rule_versions from public, anon, authenticated;
grant select, insert on public.supportos_bonus_rule_versions to service_role;

alter table public.supportos_bonus_history
  add column if not exists rollback_of bigint references public.supportos_bonus_history(id) on delete set null;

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
      'actor_name', actor_name, 'snapshot', snapshot, 'at', at, 'rollback_of', rollback_of,
      'rolled_back', exists (select 1 from public.supportos_bonus_history r where r.rollback_of = page.id))
      order by at desc, id desc) from page), '[]'::jsonb))
$$;

-- Undoes one change-log entry and logs the undo as a new entry.
-- create/import -> the bonus is deleted; update/archive/restore -> the bonus gets the state it had
-- before the entry; delete -> the bonus comes back as it was. Errors: not_found, gone, no_previous.
create or replace function public.supportos_bonus_rollback(p_entry bigint, p_actor uuid, p_actor_name text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  h public.supportos_bonus_history;
  cur public.supportos_bonus_catalog;
  v public.supportos_bonus_catalog;
  prev jsonb;
  act text;
begin
  select * into h from public.supportos_bonus_history where id = p_entry;
  if h.id is null then return jsonb_build_object('error', 'not_found'); end if;
  select * into cur from public.supportos_bonus_catalog where id = h.bonus_id for update;
  if h.action in ('create', 'import') then
    if cur.id is null then return jsonb_build_object('error', 'gone'); end if;
    delete from public.supportos_bonus_catalog where id = cur.id returning * into v;
    act := 'delete';
  else
    if h.action = 'delete' then
      prev := h.snapshot;
    else
      select snapshot into prev from public.supportos_bonus_history
      where bonus_id = h.bonus_id and id < h.id order by id desc limit 1;
      if prev is null then return jsonb_build_object('error', 'no_previous'); end if;
    end if;
    if cur.id is null then
      insert into public.supportos_bonus_catalog (id, project, name, segment, bonus_type, vip, date_start, date_end,
        fields, details, source, archived_at, created_at, created_by_name, updated_by, updated_by_name)
      values ((prev->>'id')::uuid, prev->>'project', prev->>'name', coalesce(prev->>'segment', ''),
        coalesce(prev->>'bonus_type', ''), coalesce((prev->>'vip')::boolean, false),
        (prev->>'date_start')::date, (prev->>'date_end')::date,
        coalesce(prev->'fields', '{}'::jsonb), coalesce(prev->'details', '{}'::jsonb),
        coalesce(prev->>'source', 'manual'),
        case when coalesce((prev->>'archived')::boolean, false) then now() end,
        coalesce((prev->>'created_at')::timestamptz, now()), coalesce(prev->>'created_by_name', ''),
        p_actor, coalesce(p_actor_name, ''))
      returning * into v;
      act := 'create';
    else
      update public.supportos_bonus_catalog set
        project = prev->>'project', name = prev->>'name', segment = coalesce(prev->>'segment', ''),
        bonus_type = coalesce(prev->>'bonus_type', ''), vip = coalesce((prev->>'vip')::boolean, false),
        date_start = (prev->>'date_start')::date, date_end = (prev->>'date_end')::date,
        fields = coalesce(prev->'fields', '{}'::jsonb), details = coalesce(prev->'details', '{}'::jsonb),
        archived_at = case when coalesce((prev->>'archived')::boolean, false) then coalesce(archived_at, now()) end,
        updated_at = now(), updated_by = p_actor, updated_by_name = coalesce(p_actor_name, '')
      where id = cur.id returning * into v;
      act := case
        when cur.archived_at is null and v.archived_at is not null then 'archive'
        when cur.archived_at is not null and v.archived_at is null then 'restore'
        else 'update' end;
    end if;
  end if;
  insert into public.supportos_bonus_history (bonus_id, action, actor, actor_name, snapshot, rollback_of)
  values (v.id, act, p_actor, coalesce(p_actor_name, ''), public.supportos_bonus_json(v), h.id);
  return jsonb_build_object('action', act, 'bonus', public.supportos_bonus_json(v));
end $$;

revoke all on function public.supportos_bonus_history_read(uuid, text, integer, integer),
  public.supportos_bonus_rollback(bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.supportos_bonus_history_read(uuid, text, integer, integer),
  public.supportos_bonus_rollback(bigint, uuid, text) to service_role;

-- «Проверка бонусов» as in BonusHub: running and upcoming bonuses with missing or doubtful terms.
-- p_projects are the known project codes, p_archived the archived ones.
create or replace function public.supportos_bonus_checks(p_projects text[], p_archived text[], p_old_before date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with live as (
    select b.*, nullif(trim(b.fields->>'wager_bonus'), '') as wager, nullif(trim(b.fields->>'wager_fs'), '') as wager_fs,
      nullif(trim(b.fields->>'free_spins'), '') as fs, nullif(trim(b.fields->>'bonus_pct'), '') as pct,
      nullif(trim(b.fields->>'min_deposit'), '') as min_dep,
      public.supportos_bonus_is_nodep(b.bonus_type, b.fields->>'min_deposit') as nodep,
      public.supportos_bonus_direction(b.bonus_type) as direction
    from public.supportos_bonus_catalog b
    where b.archived_at is null and (b.date_end is null or b.date_end >= (now() at time zone 'UTC')::date)
  ), issues as (
    select l.id, l.project, l.name, l.date_start, l.date_end, x.problem, x.ord
    from live l
    cross join lateral (values
      (case when not (l.project = any(p_projects)) then 'unknown_project'
            when l.project = any(p_archived) then 'archived_project' end, 1),
      (case when l.date_start is null or l.date_end is null then 'no_dates' end, 2),
      (case when l.direction = 'casino' and not l.nodep and l.wager is null then 'no_wager' end, 3),
      (case when l.fs is not null and l.wager_fs is null and l.wager is null then 'fs_no_wager' end, 4),
      (case when l.pct is not null and l.min_dep is null and not l.nodep then 'pct_no_min_deposit' end, 5)
    ) as x(problem, ord)
    where x.problem is not null
  )
  select jsonb_build_object(
    'issues', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'project', project, 'name', name,
      'date_start', date_start::text, 'date_end', date_end::text, 'problem', problem)
      order by project, name, ord) from issues), '[]'::jsonb),
    'old', (select count(*) from public.supportos_bonus_catalog
      where archived_at is null and date_end is not null and date_end < p_old_before))
$$;

-- Deletes bonuses that ended before p_before and were never archived; each delete is logged.
create or replace function public.supportos_bonus_purge_expired(p_before date, p_actor uuid, p_actor_name text)
returns integer language plpgsql security invoker set search_path = '' as $$
declare v public.supportos_bonus_catalog; n integer := 0;
begin
  for v in delete from public.supportos_bonus_catalog
    where archived_at is null and date_end is not null and date_end < p_before
      and date_end < (now() at time zone 'UTC')::date
    returning * loop
    perform public.supportos_bonus_log(v, 'delete', p_actor, p_actor_name);
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.supportos_bonus_checks(text[], text[], date),
  public.supportos_bonus_purge_expired(date, uuid, text) from public, anon, authenticated;
grant execute on function public.supportos_bonus_checks(text[], text[], date),
  public.supportos_bonus_purge_expired(date, uuid, text) to service_role;
