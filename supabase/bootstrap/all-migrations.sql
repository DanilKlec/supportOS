-- ===== 20260908201639_supportos_agent_monitor.sql =====
-- Run once in Supabase SQL editor. Server-only tables; no browser access.
create table if not exists public.monitor_agents (
 id text primary key, name text not null, status text not null default 'unknown',
 observed_at timestamptz, changed_at timestamptz
);
create table if not exists public.monitor_observations (
 id bigint generated always as identity primary key,
 agent_id text not null references public.monitor_agents(id),
 at timestamptz not null, status text not null check(status in ('on','off','offline','unknown')),
 source text not null check(source in ('poll','webhook')), changed boolean not null
);
create index if not exists monitor_observations_time on public.monitor_observations(at, id);
create index if not exists monitor_observations_agent on public.monitor_observations(agent_id, at desc);
create table if not exists public.monitor_assignments (
 day date not null, agent_id text not null references public.monitor_agents(id),
 shift text not null check(shift in ('day','evening','night')), actor text not null,
 updated_at timestamptz not null default now(), primary key(day, agent_id, shift)
);
create table if not exists public.monitor_assignment_audit (
 id bigint generated always as identity primary key, day date not null, agent_id text not null,
 shift text not null, operation text not null, actor text not null, at timestamptz not null default now()
);
create table if not exists public.monitor_control (
 id text primary key, until_at timestamptz, updated_at timestamptz, count integer not null default 0
);

alter table public.monitor_agents enable row level security;
alter table public.monitor_observations enable row level security;
alter table public.monitor_assignments enable row level security;
alter table public.monitor_assignment_audit enable row level security;
alter table public.monitor_control enable row level security;
revoke all on public.monitor_agents, public.monitor_observations, public.monitor_assignments, public.monitor_assignment_audit, public.monitor_control from public, anon, authenticated;

-- Serialize observations per agent; reject a slow poll that predates a webhook.
create or replace function public.monitor_ingest(rows jsonb, observed timestamptz, origin text)
returns void language plpgsql security invoker set search_path = public as $$
declare item jsonb; previous monitor_agents%rowtype; transition boolean;
begin
 if origin not in ('poll','webhook') then raise exception 'Invalid source'; end if;
 for item in select value from jsonb_array_elements(rows) order by value->>'id' loop
  if item->>'status' not in ('on','off','offline','unknown') then raise exception 'Invalid status'; end if;
  insert into monitor_agents(id,name) values(item->>'id',coalesce(item->>'name',item->>'id')) on conflict do nothing;
  select * into previous from monitor_agents where id=item->>'id' for update;
  if previous.observed_at is not null and previous.observed_at >= observed then continue; end if;
  transition := previous.observed_at is null or previous.status <> item->>'status';
  insert into monitor_observations(agent_id,at,status,source,changed) values(item->>'id',observed,item->>'status',origin,transition);
  update monitor_agents set name=coalesce(item->>'name',name), status=item->>'status', observed_at=observed,
    changed_at=case when transition then observed else changed_at end where id=item->>'id';
 end loop;
 if origin = 'webhook' then
  insert into monitor_control(id,updated_at) values('webhook',observed) on conflict(id) do update set updated_at=greatest(monitor_control.updated_at,excluded.updated_at);
 end if;
end $$;

create or replace function public.monitor_lock(lock_id text, seconds integer)
returns boolean language plpgsql security invoker set search_path = public as $$
declare acquired text;
begin
 insert into monitor_control(id,until_at) values(lock_id,now()+make_interval(secs=>seconds))
 on conflict(id) do update set until_at=excluded.until_at where monitor_control.until_at < now()
 returning id into acquired;
 return acquired is not null;
end $$;

create or replace function public.monitor_login_limit(bucket text)
returns boolean language plpgsql security invoker set search_path = public as $$
declare attempts integer;
begin
 delete from monitor_control where id like 'login:%' and until_at < now()-interval '1 day';
 insert into monitor_control(id,count,until_at) values(bucket,1,now()+interval '15 minutes')
 on conflict(id) do update set count=case when monitor_control.until_at < now() then 1 else monitor_control.count+1 end,
 until_at=case when monitor_control.until_at < now() then now()+interval '15 minutes' else monitor_control.until_at end
 returning count into attempts;
 return attempts <= 10;
end $$;

create or replace function public.monitor_assign(work_day date, agent text, shift_id text, enabled boolean, username text)
returns void language plpgsql security invoker set search_path = public as $$
begin
 if shift_id not in ('day','evening','night') then raise exception 'Invalid shift'; end if;
 if enabled then
  insert into monitor_assignments(day,agent_id,shift,actor) values(work_day,agent,shift_id,username) on conflict do nothing;
 else
  delete from monitor_assignments where day=work_day and agent_id=agent and shift=shift_id;
 end if;
 if found then insert into monitor_assignment_audit(day,agent_id,shift,operation,actor)
 values(work_day,agent,shift_id,case when enabled then 'assigned' else 'removed' end,username); end if;
end $$;

revoke execute on function public.monitor_ingest(jsonb,timestamptz,text), public.monitor_lock(text,integer), public.monitor_login_limit(text), public.monitor_assign(date,text,text,boolean,text) from public, anon, authenticated;
grant execute on function public.monitor_ingest(jsonb,timestamptz,text), public.monitor_lock(text,integer), public.monitor_login_limit(text), public.monitor_assign(date,text,text,boolean,text) to service_role;
grant all on public.monitor_agents, public.monitor_observations, public.monitor_assignments, public.monitor_assignment_audit, public.monitor_control to service_role;
grant usage, select on sequence public.monitor_observations_id_seq, public.monitor_assignment_audit_id_seq to service_role;

-- Aggregate on the server: a full day of 30-second samples must not travel to the browser.
create or replace function public.monitor_report(work_day date, cutoff timestamptz)
returns table(agent_id text, shift text, on_ms numeric, off_ms numeric, offline_ms numeric, unknown_ms numeric)
language sql stable security invoker set search_path = public as $$
 with windows as (
  select s.shift, (work_day::timestamp at time zone 'UTC')+s.begin_offset as begins,
   least(cutoff, (work_day::timestamp at time zone 'UTC')+s.end_offset) as ends
  from (values ('day',interval '6 hours',interval '13 hours 30 minutes'),
   ('evening',interval '13 hours',interval '20 hours'),('night',interval '20 hours',interval '30 hours')) as s(shift,begin_offset,end_offset)
 ), samples as (
  select o.*,least(o.at+interval '90 seconds',lead(o.at) over(partition by o.agent_id order by o.at,o.id)) as until_at
  from monitor_observations o
  where o.at >= (work_day::timestamp at time zone 'UTC')+interval '6 hours'-interval '90 seconds'
   and o.at <= least(cutoff,(work_day::timestamp at time zone 'UTC')+interval '30 hours')
 ), durations as (
  select a.id,w.shift,greatest(0,extract(epoch from w.ends-w.begins)*1000) as elapsed,
   coalesce(sum(greatest(0,extract(epoch from least(s.until_at,w.ends)-greatest(s.at,w.begins))*1000)) filter(where s.status='on'),0) as active,
   coalesce(sum(greatest(0,extract(epoch from least(s.until_at,w.ends)-greatest(s.at,w.begins))*1000)) filter(where s.status='off'),0) as inactive,
   coalesce(sum(greatest(0,extract(epoch from least(s.until_at,w.ends)-greatest(s.at,w.begins))*1000)) filter(where s.status='offline'),0) as disconnected
  from monitor_agents a cross join windows w
  left join samples s on s.agent_id=a.id and s.at < w.ends and s.until_at > w.begins
  group by a.id,w.shift,w.ends,w.begins
 ) select id,shift,active,inactive,disconnected,greatest(0,elapsed-active-inactive-disconnected) from durations;
$$;
revoke execute on function public.monitor_report(date,timestamptz) from public, anon, authenticated;
grant execute on function public.monitor_report(date,timestamptz) to service_role;


create index if not exists monitor_assignments_agent on public.monitor_assignments(agent_id);
create index if not exists monitor_assignment_audit_day on public.monitor_assignment_audit(day, at desc, id desc);


-- ===== 20260909184303_monitor_schedule_import.sql =====
-- Atomic monthly replacement for employees explicitly included in the upload.
-- Only the authenticated supervisor API may invoke this through service_role.
create or replace function public.monitor_import_schedule(work_month date, people jsonb, records jsonb, username text)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare r record; added integer := 0; removed integer := 0;
begin
 if work_month is null or work_month <> date_trunc('month',work_month)::date
  or username is null or length(username)=0
  or jsonb_typeof(people) is distinct from 'array' or jsonb_typeof(records) is distinct from 'array'
 then raise exception 'Invalid schedule'; end if;
 if jsonb_array_length(people) not between 1 and 500 or jsonb_array_length(records)>46500
 then raise exception 'Invalid schedule size'; end if;
 if exists(select 1 from jsonb_array_elements(people) p where jsonb_typeof(p) <> 'string')
  or (select count(*) from jsonb_array_elements_text(people)) <> (select count(distinct value) from jsonb_array_elements_text(people))
 then raise exception 'Invalid people'; end if;
 -- Serializes imports with manual assignment changes, including empty months.
 lock table public.monitor_assignments in share row exclusive mode;
 if exists(select 1 from jsonb_array_elements_text(people) p where not exists(select 1 from monitor_agents a where a.id=p.value))
 then raise exception 'Unknown agent'; end if;
 if exists(select 1 from jsonb_to_recordset(records) as x(day date,agent_id text,shift text)
   where x.day is null or x.day<work_month or x.day>=(work_month+interval '1 month')::date
   or x.agent_id is null or not people ? x.agent_id or x.shift is null or x.shift not in ('day','evening','night'))
 then raise exception 'Invalid assignment'; end if;
 if (select count(*) from jsonb_to_recordset(records) as x(day date,agent_id text,shift text)) <>
    (select count(*) from (select distinct * from jsonb_to_recordset(records) as x(day date,agent_id text,shift text)) u)
 then raise exception 'Duplicate assignment'; end if;
 for r in select a.* from monitor_assignments a
  where a.day>=work_month and a.day<(work_month+interval '1 month')::date and people ? a.agent_id
  and not exists(select 1 from jsonb_to_recordset(records) as x(day date,agent_id text,shift text)
    where x.day=a.day and x.agent_id=a.agent_id and x.shift=a.shift)
 loop
  perform monitor_assign(r.day,r.agent_id,r.shift,false,username); removed:=removed+1;
 end loop;
 for r in select x.* from jsonb_to_recordset(records) as x(day date,agent_id text,shift text)
  where not exists(select 1 from monitor_assignments a where a.day=x.day and a.agent_id=x.agent_id and a.shift=x.shift)
 loop
  perform monitor_assign(r.day,r.agent_id,r.shift,true,username); added:=added+1;
 end loop;
 return jsonb_build_object('added',added,'removed',removed);
end $$;
revoke execute on function public.monitor_import_schedule(date,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.monitor_import_schedule(date,jsonb,jsonb,text) to service_role;

-- ===== 20260909195000_personal_accounts_access_control.sql =====
-- Shared content schema with roles sourced only from server-owned Auth metadata.
create table if not exists public.supportos_categories (
  id text primary key,
  owner_id uuid references auth.users(id) on delete cascade,
  name text not null,
  icon text,
  color text,
  order_index integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.supportos_folders (
  id text primary key,
  owner_id uuid references auth.users(id) on delete cascade,
  category_id text not null,
  parent_id text,
  name text not null,
  icon text,
  color text,
  order_index integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.supportos_binds (
  id text primary key,
  owner_id uuid references auth.users(id) on delete cascade,
  source_bind_id text,
  source_hash text,
  import_batch_id text,
  imported boolean not null default false,
  slug text not null,
  category_id text not null,
  folder_id text,
  icon text,
  color text,
  tags jsonb not null default '[]'::jsonb,
  translations jsonb not null default '[]'::jsonb,
  ai_generated boolean,
  ai_translated boolean,
  ai_summary text,
  favorite boolean not null default false,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists supportos_categories_owner_idx on public.supportos_categories(owner_id);
create index if not exists supportos_folders_owner_idx on public.supportos_folders(owner_id);
create index if not exists supportos_binds_owner_idx on public.supportos_binds(owner_id);
create index if not exists supportos_binds_source_idx on public.supportos_binds(source_bind_id);
create index if not exists supportos_binds_import_idx on public.supportos_binds(import_batch_id, source_hash);


-- SECURITY DEFINER is narrowly required to read the current caller's auth.users
-- row without granting browser roles direct access to the Auth schema.
create or replace function public.supportos_access(permission text)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from auth.users u where u.id=auth.uid()
  and coalesce(u.raw_app_meta_data->>'disabled','false') <> 'true'
  and case permission
   when 'read' then lower(coalesce(u.raw_app_meta_data->>'supportos_role',u.raw_app_meta_data->>'role')) in ('support','user','shift','supervisor','qc','admin','creator')
   when 'write' then lower(coalesce(u.raw_app_meta_data->>'supportos_role',u.raw_app_meta_data->>'role')) in ('shift','supervisor','qc','admin','creator')
   else false end);
$$;
revoke all on function public.supportos_access(text) from public,anon;
grant execute on function public.supportos_access(text) to authenticated,service_role;

-- Retire legacy privilege sources if an older installation has them.
do $$ declare table_name text; p record; begin
 foreach table_name in array array['supportos_profiles','supportos_admin_emails'] loop
  if to_regclass('public.'||table_name) is not null then
   execute format('revoke all on public.%I from anon, authenticated',table_name);
  end if;
 end loop;
 foreach table_name in array array['supportos_categories','supportos_folders','supportos_binds'] loop
  execute format('alter table public.%I enable row level security',table_name);
  for p in select policyname from pg_policies where schemaname='public' and tablename=table_name loop
   execute format('drop policy %I on public.%I',p.policyname,table_name);
  end loop;
  execute format('revoke all on public.%I from anon, authenticated',table_name);
  execute format('grant select,insert,update,delete on public.%I to authenticated',table_name);
  execute format('grant all on public.%I to service_role',table_name);
  execute format('create policy content_read on public.%I for select to authenticated using ((select public.supportos_access(''read'')) and (owner_id is null or owner_id=(select auth.uid())))',table_name);
  execute format('create policy content_insert on public.%I for insert to authenticated with check ((select public.supportos_access(''read'')) and ((owner_id is null and (select public.supportos_access(''write''))) or owner_id=(select auth.uid())))',table_name);
  execute format('create policy content_update on public.%I for update to authenticated using ((select public.supportos_access(''read'')) and ((owner_id is null and (select public.supportos_access(''write''))) or owner_id=(select auth.uid()))) with check ((select public.supportos_access(''read'')) and ((owner_id is null and (select public.supportos_access(''write''))) or owner_id=(select auth.uid())))',table_name);
  execute format('create policy content_delete on public.%I for delete to authenticated using ((select public.supportos_access(''read'')) and ((owner_id is null and (select public.supportos_access(''write''))) or owner_id=(select auth.uid())))',table_name);
 end loop;
end $$;

-- ===== 20260909195505_shared_ai_guidance.sql =====
create table if not exists public.supportos_ai_guidance (
 id text primary key check(id='main'), content text not null default '' check(length(content)<=16000),
 updated_at timestamptz not null default now(),updated_by uuid references auth.users(id)
);
alter table public.supportos_ai_guidance enable row level security;
revoke all on public.supportos_ai_guidance from public,anon,authenticated;
grant all on public.supportos_ai_guidance to service_role;
insert into public.supportos_ai_guidance(id) values('main') on conflict do nothing;

-- ===== 20260910055041_database_managed_roles_and_permissions.sql =====
-- Apply after access-control.sql. Existing metadata is imported once, never used
-- as an authorization fallback after this migration. No account is promoted.
create table if not exists public.supportos_users (
 id uuid primary key references auth.users(id) on delete cascade,
 email text not null default '', display_name text not null default '',
 status text not null default 'pending' check(status in ('active','disabled','pending')),
 version integer not null default 1,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.supportos_roles (
 id text primary key check(id ~ '^[a-z][a-z0-9_]{1,39}$'),
 name text not null check(length(name) between 1 and 80), description text not null default '',
 is_system boolean not null default false, version integer not null default 1,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index if not exists supportos_roles_name_unique on public.supportos_roles(lower(name));
create table if not exists public.supportos_permissions (
 id text primary key, name text not null, description text not null default '',
 creator_only boolean not null default false
);
create table if not exists public.supportos_role_permissions (
 role_id text not null references public.supportos_roles(id) on delete cascade,
 permission_id text not null references public.supportos_permissions(id),
 primary key(role_id,permission_id)
);
create index if not exists supportos_role_permissions_permission_idx on public.supportos_role_permissions(permission_id);
create table if not exists public.supportos_user_roles (
 user_id uuid not null references public.supportos_users(id) on delete cascade,
 role_id text not null references public.supportos_roles(id),
 assigned_by uuid references public.supportos_users(id) on delete set null,
 assigned_at timestamptz not null default now(), primary key(user_id,role_id)
);
create index if not exists supportos_user_roles_role_idx on public.supportos_user_roles(role_id);
create index if not exists supportos_user_roles_actor_idx on public.supportos_user_roles(assigned_by);
create table if not exists public.supportos_access_audit (
 id bigint generated always as identity primary key,
 actor_id uuid, actor_label text not null default '', action text not null, target_id text not null,
 before_data jsonb, after_data jsonb, created_at timestamptz not null default now()
);
create index if not exists supportos_access_audit_time_idx on public.supportos_access_audit(created_at desc,id desc);

insert into public.supportos_permissions(id,name,description,creator_only) values
 ('work','Вход и личные настройки','Вход в рабочее пространство',false),
 ('binds.read','Просмотр биндов','Бинды, избранное и недавние записи',false),
 ('projects.read','Почты сайтов','Справочник сайтов и почт',false),
 ('bonuses.read','Просмотр бонусов','Депозитные бонусы и условия',false),
 ('tools','Рабочие инструменты','ИИ-помощник, переводчик, диагностика',false),
 ('monitor.read','Просмотр мониторинга','Статусы и журнал приёма чатов',false),
 ('monitor.write','Изменение графиков','Ручные назначения и импорт Excel',false),
 ('knowledge.write','Общие бинды','Редактирование общих биндов и импорт базы',false),
 ('bonuses.write','Редактирование бонусов','Изменение бонусной информации',false),
 ('ai.train','Правила ИИ','Общие инструкции и примеры ответов',false),
 ('users.manage','Управление пользователями','Создание аккаунтов, роли и отключение',false),
 ('roles.manage','Управление ролями','Создание ролей и настройка разрешений',false),
 ('technical','Технические настройки','Настройки API и интеграций',true)
on conflict(id) do nothing;

-- Only seed permissions for newly created roles: reruns preserve custom changes.
with new_roles as (
 insert into public.supportos_roles(id,name,is_system) values
 ('support','Support',true),('shift','Shift',true),('qc','QC',true),('admin','Admin',true),('creator','Creator',true)
 on conflict(id) do nothing returning id
)
insert into public.supportos_role_permissions(role_id,permission_id)
 select r.id,p.id from new_roles r cross join public.supportos_permissions p
 where r.id='creator' or (r.id='admin' and not p.creator_only)
 or (r.id='support' and p.id in ('work','binds.read','projects.read','bonuses.read'))
 or (r.id='shift' and p.id in ('work','binds.read','projects.read','bonuses.read','tools','monitor.read','monitor.write','knowledge.write','bonuses.write','ai.train'))
 or (r.id='qc' and p.id in ('work','binds.read','projects.read','bonuses.read','tools','monitor.read','knowledge.write','bonuses.write'));

-- The CTE limits role migration to profiles created by this run.
with imported as (
 insert into public.supportos_users(id,email,display_name,status)
 select id,coalesce(email,''),left(coalesce(raw_user_meta_data->>'name',''),120),
 case when raw_app_meta_data->>'disabled'='true' then 'disabled'
 when lower(coalesce(raw_app_meta_data->>'supportos_role',raw_app_meta_data->>'role')) in ('user','supervisor','support','shift','qc','admin','creator') then 'active' else 'pending' end
 from auth.users where coalesce(is_anonymous,false)=false
 on conflict(id) do nothing returning id
)
insert into public.supportos_user_roles(user_id,role_id)
 select i.id,r.id from imported i join auth.users u on u.id=i.id
 join public.supportos_roles r on r.id=case lower(coalesce(u.raw_app_meta_data->>'supportos_role',u.raw_app_meta_data->>'role'))
 when 'user' then 'support' when 'supervisor' then 'shift' else lower(coalesce(u.raw_app_meta_data->>'supportos_role',u.raw_app_meta_data->>'role')) end;

-- New accounts start without access, regardless of metadata supplied at signup.
create or replace function public.supportos_sync_identity()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if coalesce(new.is_anonymous,false) then return new; end if;
 insert into public.supportos_users(id,email) values(new.id,coalesce(new.email,''))
 on conflict(id) do update set email=excluded.email,updated_at=now();
 return new;
end $$;
revoke all on function public.supportos_sync_identity() from public,anon,authenticated;
drop trigger if exists supportos_identity_sync on auth.users;
create trigger supportos_identity_sync after insert or update of email on auth.users
 for each row execute function public.supportos_sync_identity();

do $$ declare t text; begin
 foreach t in array array['supportos_users','supportos_roles','supportos_permissions','supportos_user_roles','supportos_role_permissions','supportos_access_audit'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant all on public.%I to service_role',t);
 end loop;
end $$;
grant usage,select on sequence public.supportos_access_audit_id_seq to service_role;

create or replace function public.supportos_rbac_context(subject uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('status',u.status,'display_name',u.display_name,'email',u.email,'version',u.version,
 'roles',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name) order by r.id)
 from public.supportos_user_roles ur join public.supportos_roles r on r.id=ur.role_id where ur.user_id=u.id),'[]'::jsonb),
 'permissions',case when u.status='active' then coalesce((select jsonb_agg(x.permission_id order by x.permission_id) from
 (select distinct rp.permission_id from public.supportos_user_roles ur join public.supportos_role_permissions rp on rp.role_id=ur.role_id where ur.user_id=u.id) x),'[]'::jsonb) else '[]'::jsonb end)
 from public.supportos_users u where u.id=subject;
$$;
revoke all on function public.supportos_rbac_context(uuid) from public,anon,authenticated;
grant execute on function public.supportos_rbac_context(uuid) to service_role;

create or replace function public.supportos_rbac_list_users(search_text text,page_number integer)
returns jsonb language sql stable security invoker set search_path='' as $$
 with matching as (
  select u.* from public.supportos_users u where u.email ilike '%'||left(coalesce(search_text,''),120)||'%'
   or u.display_name ilike '%'||left(coalesce(search_text,''),120)||'%'
 ), page as (
  select * from matching order by email,id limit 50 offset greatest(0,page_number-1)*50
 ) select jsonb_build_object('total',(select count(*) from matching),'users',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('roles',coalesce((select jsonb_agg(role_id order by role_id) from public.supportos_user_roles where user_id=p.id),'[]'::jsonb)) order by p.email,p.id) from page p),'[]'::jsonb));
$$;
revoke all on function public.supportos_rbac_list_users(text,integer) from public,anon,authenticated;
grant execute on function public.supportos_rbac_list_users(text,integer) to service_role;

-- Existing content policies keep their function name; only the authority changes.
create or replace function public.supportos_access(permission text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.supportos_users u
 join public.supportos_user_roles ur on ur.user_id=u.id
 join public.supportos_role_permissions rp on rp.role_id=ur.role_id
 where u.id=auth.uid() and u.status='active'
 and rp.permission_id=case permission when 'read' then 'binds.read' when 'write' then 'knowledge.write' else permission end);
$$;
revoke all on function public.supportos_access(text) from public,anon;
grant execute on function public.supportos_access(text) to authenticated,service_role;

create or replace function public.supportos_rbac_change(actor uuid, operation text, payload jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; owner boolean; old_data jsonb; new_data jsonb; target uuid; role_key text; selected jsonb;
 target_status text; expected integer;
begin
 -- Serialize access changes and re-check actor after obtaining the lock.
 perform pg_advisory_xact_lock(71532841);
 ctx:=public.supportos_rbac_context(actor);
 if ctx is null or ctx->>'status'<>'active' then raise exception using errcode='42501',message='Нет доступа'; end if;
 select exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator') into owner;
 if operation='user.update' then
  if not (ctx->'permissions') ? 'users.manage' then raise exception using errcode='42501',message='Нет права управления пользователями'; end if;
  target:=(payload->>'id')::uuid; expected:=(payload->>'version')::integer;
  if target=actor then raise exception using errcode='42501',message='Свою роль и статус изменить нельзя'; end if;
  old_data:=public.supportos_rbac_context(target);
  if old_data is null then raise exception 'Пользователь не найден'; end if;
  if expected is null or (old_data->>'version')::integer<>expected then raise exception using errcode='40001',message='Данные изменились. Обновите список'; end if;
  if exists(select 1 from public.supportos_user_roles where user_id=target and role_id='creator') then raise exception using errcode='42501',message='Аккаунт Creator защищён'; end if;
  selected:=payload->'roles'; target_status:=payload->>'status';
  if jsonb_typeof(selected) is distinct from 'array' or target_status is null or target_status not in ('active','disabled','pending') then raise exception 'Некорректные роли или статус'; end if;
  if jsonb_array_length(selected)>30 or (target_status='active' and jsonb_array_length(selected)=0) then raise exception 'Активному аккаунту нужна роль'; end if;
  if exists(select 1 from jsonb_array_elements(selected) x where jsonb_typeof(x)<>'string') or
   exists(select 1 from jsonb_array_elements_text(selected) x where not exists(select 1 from public.supportos_roles r where r.id=x.value)) then raise exception 'Неизвестная роль'; end if;
  if not owner and (selected ? 'creator' or exists(select 1 from public.supportos_role_permissions rp
   where selected ? rp.role_id and not (ctx->'permissions') ? rp.permission_id)) then raise exception using errcode='42501',message='Нельзя выдать права выше собственных'; end if;
  if not owner and exists(select 1 from public.supportos_user_roles ur join public.supportos_role_permissions rp on rp.role_id=ur.role_id
    where ur.user_id=target and not (ctx->'permissions') ? rp.permission_id) then raise exception using errcode='42501',message='Нельзя изменять пользователя с более высокими правами'; end if;
  if jsonb_typeof(payload->'display_name') is distinct from 'string' or length(payload->>'display_name')>120 then raise exception 'Некорректное имя'; end if;
  update public.supportos_users set status=target_status,display_name=payload->>'display_name',version=version+1,updated_at=now() where id=target;
  delete from public.supportos_user_roles where user_id=target and not selected ? role_id;
  insert into public.supportos_user_roles(user_id,role_id,assigned_by) select target,value,actor from jsonb_array_elements_text(selected) on conflict do nothing;
  new_data:=public.supportos_rbac_context(target);
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data) values(actor,(select email from public.supportos_users where id=actor),operation,target::text,old_data,new_data);
  return new_data;
 elsif operation in ('role.save','role.delete') then
  if not (ctx->'permissions') ? 'roles.manage' then raise exception using errcode='42501',message='Нет права управления ролями'; end if;
  role_key:=payload->>'id';
  if role_key is null or role_key !~ '^[a-z][a-z0-9_]{1,39}$' or role_key='creator' then raise exception using errcode='42501',message='Некорректная или защищённая роль'; end if;
  if exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=role_key) then raise exception using errcode='42501',message='Нельзя менять собственную роль'; end if;
  select to_jsonb(r)||jsonb_build_object('permissions',coalesce((select jsonb_agg(permission_id order by permission_id) from public.supportos_role_permissions where role_id=role_key),'[]'::jsonb)) into old_data from public.supportos_roles r where id=role_key;
  expected:=(payload->>'version')::integer;
  if (old_data is not null and (expected is null or expected<>(old_data->>'version')::integer)) or (old_data is null and coalesce(expected,0)<>0) then raise exception using errcode='40001',message='Роль изменена. Обновите список'; end if;
  if not owner and exists(select 1 from public.supportos_role_permissions where role_id=role_key and not (ctx->'permissions') ? permission_id) then raise exception using errcode='42501',message='Роль содержит более высокие права'; end if;
  if operation='role.delete' then
   if old_data is null or (old_data->>'is_system')::boolean or exists(select 1 from public.supportos_user_roles where role_id=role_key) then raise exception 'Удалить можно только неиспользуемую пользовательскую роль'; end if;
   delete from public.supportos_roles where id=role_key; new_data:=null;
  else
   selected:=payload->'permissions';
   if jsonb_typeof(selected) is distinct from 'array' or jsonb_array_length(selected)>50 then raise exception 'Некорректные разрешения'; end if;
   if exists(select 1 from jsonb_array_elements(selected) x where jsonb_typeof(x)<>'string') or exists(select 1 from jsonb_array_elements_text(selected) x where not exists(select 1 from public.supportos_permissions p where p.id=x.value)) then raise exception 'Неизвестное разрешение'; end if;
   if exists(select 1 from public.supportos_permissions where selected ? id and creator_only) then raise exception using errcode='42501',message='Технические права доступны только роли Creator'; end if;
   if not owner and exists(select 1 from jsonb_array_elements_text(selected) x where not (ctx->'permissions') ? x.value) then raise exception using errcode='42501',message='Нельзя выдать права выше собственных'; end if;
   if jsonb_typeof(payload->'name') is distinct from 'string' or length(trim(payload->>'name')) not between 1 and 80 or length(coalesce(payload->>'description',''))>500 then raise exception 'Некорректное название роли'; end if;
   insert into public.supportos_roles(id,name,description) values(role_key,trim(payload->>'name'),coalesce(payload->>'description',''))
   on conflict(id) do update set name=excluded.name,description=excluded.description,version=supportos_roles.version+1,updated_at=now();
   delete from public.supportos_role_permissions where role_id=role_key and not selected ? permission_id;
   insert into public.supportos_role_permissions(role_id,permission_id) select role_key,value from jsonb_array_elements_text(selected) on conflict do nothing;
   select to_jsonb(r)||jsonb_build_object('permissions',selected) into new_data from public.supportos_roles r where id=role_key;
  end if;
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data) values(actor,(select email from public.supportos_users where id=actor),operation,role_key,old_data,new_data);
  return jsonb_build_object('ok',true);
 end if;
 raise exception 'Неизвестная операция';
end $$;
revoke all on function public.supportos_rbac_change(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.supportos_rbac_change(uuid,text,jsonb) to service_role;

-- ===== 20260910111633_personal_bind_versions_and_management.sql =====
-- Personal versions keep their shared source. Managers act through an audited RPC.
with added as (
 insert into public.supportos_permissions(id,name,description,creator_only)
 values('binds.manage','Бинды сотрудников','Просмотр, изменение и сброс личных версий сотрудников',false)
 on conflict(id) do nothing returning id
)
insert into public.supportos_role_permissions(role_id,permission_id)
 select r.id,a.id from public.supportos_roles r cross join added a where r.id in ('admin','creator')
on conflict do nothing;

create unique index if not exists supportos_personal_source_unique
on public.supportos_binds(owner_id,source_bind_id) where owner_id is not null and source_bind_id is not null;

create or replace function public.supportos_personal_bind_change(actor uuid, target uuid, source_id text, operation text, payload jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; base public.supportos_binds; existing public.supportos_binds; saved public.supportos_binds; old_data jsonb; stamp timestamptz:=clock_timestamp();
begin
 perform pg_advisory_xact_lock(71532841);
 ctx:=public.supportos_rbac_context(actor);
 if ctx is null or ctx->>'status'<>'active' or not ((ctx->'permissions') ? 'binds.read') then
  raise exception using errcode='42501',message='Нет доступа к биндам'; end if;
 if actor<>target and not ((ctx->'permissions') ? 'binds.manage') then
  raise exception using errcode='42501',message='Нет права изменять бинды сотрудников'; end if;
 if not exists(select 1 from public.supportos_users where id=target) then
  raise exception using errcode='22023',message='Пользователь не найден'; end if;
 select * into base from public.supportos_binds where id=source_id and owner_id is null and not archived;
 if not found then raise exception using errcode='22023',message='Общий бинд недоступен'; end if;
 select * into existing from public.supportos_binds where owner_id=target and source_bind_id=source_id for update;
 old_data:=case when found then to_jsonb(existing) else null end;
 if (existing.id is null and payload->>'expected' is not null)
 or (existing.id is not null and (payload->>'expected' is null or existing.updated_at<>(payload->>'expected')::timestamptz)) then
  raise exception using errcode='40001',message='Версия уже изменена. Обновите список перед сохранением'; end if;
 if operation='reset' then
  delete from public.supportos_binds where id=existing.id;
 elsif operation='save' then
  if jsonb_typeof(payload->'translations') is distinct from 'array'
   or jsonb_array_length(payload->'translations') not between 1 and 30
   or octet_length(payload::text)>500000 then
   raise exception using errcode='22023',message='Некорректные переводы'; end if;
  if exists(select 1 from jsonb_array_elements(payload->'translations') t
    where jsonb_typeof(t->'title') is distinct from 'string' or length(trim(t->>'title')) not between 1 and 200
     or jsonb_typeof(t->'content') is distinct from 'string' or length(trim(t->>'content')) not between 1 and 30000
     or coalesce(t->>'language','') !~ '^[a-zA-Z-]{2,12}$')
   or (select count(*)<>count(distinct t->>'language') from jsonb_array_elements(payload->'translations') t) then
   raise exception using errcode='22023',message='Заполните название, текст и уникальный язык перевода'; end if;
  if jsonb_typeof(payload->'tags') is distinct from 'array' or jsonb_array_length(payload->'tags')>50
   or exists(select 1 from jsonb_array_elements(payload->'tags') t where jsonb_typeof(t)<>'string' or length(t::text)>202) then
   raise exception using errcode='22023',message='Некорректные теги'; end if;
  insert into public.supportos_binds(id,owner_id,source_bind_id,source_hash,slug,category_id,folder_id,tags,translations,created_at,updated_at)
  values(coalesce(existing.id,'personal-'||gen_random_uuid()::text),target,source_id,base.updated_at::text,
   coalesce(existing.slug,'personal-'||gen_random_uuid()::text),base.category_id,base.folder_id,payload->'tags',payload->'translations',coalesce(existing.created_at,stamp),stamp)
  on conflict(id) do update set translations=excluded.translations,tags=excluded.tags,source_hash=excluded.source_hash,updated_at=excluded.updated_at,archived=false
  returning * into saved;
 else raise exception using errcode='22023',message='Неизвестное действие'; end if;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data)
 values(actor,coalesce(ctx->>'email',''),'bind.'||operation,target::text,old_data,case when operation='save' then to_jsonb(saved) else jsonb_build_object('source_bind_id',source_id) end);
 return case when operation='save' then to_jsonb(saved) else jsonb_build_object('reset',true) end;
end $$;
revoke all on function public.supportos_personal_bind_change(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.supportos_personal_bind_change(uuid,uuid,text,text,jsonb) to service_role;

-- ===== 20260911074631_shared_content_publications.sql =====
-- Shared publications are only writable through the audited server RPC.
with added as (
 insert into public.supportos_permissions(id,name,description,creator_only)
 values('projects.write','Редактирование почт','Публикация общих почт проектов',false)
 on conflict(id) do nothing returning id
)
insert into public.supportos_role_permissions(role_id,permission_id)
 select r.id,a.id from public.supportos_roles r cross join added a where r.id in ('admin','creator') on conflict do nothing;

create table if not exists public.supportos_shared_content (
 id text primary key check(id in ('emails','bonuses')),
 data jsonb not null check(jsonb_typeof(data)='array'),
 version integer not null default 1,
 updated_at timestamptz not null default now(),
 updated_by uuid references public.supportos_users(id)
);
alter table public.supportos_shared_content enable row level security;
revoke all on public.supportos_shared_content from anon,authenticated;
grant all on public.supportos_shared_content to service_role;

create or replace function public.supportos_publish_content(actor uuid, dataset text, expected integer, payload jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; previous public.supportos_shared_content; saved public.supportos_shared_content;
begin
 perform pg_advisory_xact_lock(71532841);
 ctx:=public.supportos_rbac_context(actor);
 if dataset not in ('emails','bonuses') then raise exception using errcode='22023',message='Неизвестный справочник'; end if;
 if ctx is null or ctx->>'status'<>'active' or not ((ctx->'permissions') ? (case when dataset='emails' then 'projects.write' else 'bonuses.write' end)) then
  raise exception using errcode='42501',message='Нет права публикации'; end if;
 if payload is null or jsonb_typeof(payload)<>'array' or length(payload::text)>3000000 then raise exception using errcode='22023',message='Некорректные данные'; end if;
 select * into previous from public.supportos_shared_content where id=dataset for update;
 if coalesce(previous.version,0) is distinct from expected then raise exception using errcode='40001',message='Данные уже изменены. Загрузите общую версию перед публикацией.'; end if;
 insert into public.supportos_shared_content(id,data,version,updated_by) values(dataset,payload,1,actor)
 on conflict(id) do update set data=excluded.data,version=public.supportos_shared_content.version+1,updated_at=clock_timestamp(),updated_by=actor returning * into saved;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data)
 values(actor,(select email from public.supportos_users where id=actor),'content.publish',dataset,jsonb_build_object('version',previous.version),jsonb_build_object('version',saved.version,'records',jsonb_array_length(payload)));
 return to_jsonb(saved);
end; $$;
revoke all on function public.supportos_publish_content(uuid,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.supportos_publish_content(uuid,text,integer,jsonb) to service_role;

create or replace function public.supportos_import_common_binds(actor uuid, payload jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; item jsonb; previous public.supportos_binds; total integer:=0;
begin
 perform pg_advisory_xact_lock(71532841);
 ctx:=public.supportos_rbac_context(actor);
 if ctx is null or ctx->>'status'<>'active' or not ((ctx->'permissions') ? 'knowledge.write') then raise exception using errcode='42501',message='Нет права публикации биндов'; end if;
 if payload is null or jsonb_typeof(payload)<>'array' or jsonb_array_length(payload)>1000 then raise exception using errcode='22023',message='Не более 1000 биндов за импорт'; end if;
 for item in select value from jsonb_array_elements(payload) loop
  select * into previous from public.supportos_binds where id=item->>'id' for update;
  if previous.owner_id is not null then raise exception using errcode='42501',message='Нельзя заменить личный бинд'; end if;
  if previous.updated_at is distinct from (item->>'expected')::timestamptz then raise exception using errcode='40001',message='Общая база изменилась. Повторите предварительный просмотр.'; end if;
  insert into public.supportos_binds(id,slug,category_id,translations,tags,updated_at)
  values(item->>'id',item->>'slug','supportos-shared',item->'translations',item->'tags',clock_timestamp())
  on conflict(id) do update set translations=excluded.translations,tags=excluded.tags,updated_at=excluded.updated_at;
  total:=total+1;
 end loop;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,after_data)
 values(actor,(select email from public.supportos_users where id=actor),'content.binds_import','common',jsonb_build_object('records',total));
 return total;
end; $$;
revoke all on function public.supportos_import_common_binds(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.supportos_import_common_binds(uuid,jsonb) to service_role;

-- ===== 20260911075217_shared_bonus_tools_and_import_conflicts.sql =====
-- Shared publications are only writable through the audited server RPC.
with added as (
 insert into public.supportos_permissions(id,name,description,creator_only)
 values('projects.write','Редактирование почт','Публикация общих почт проектов',false)
 on conflict(id) do nothing returning id
)
insert into public.supportos_role_permissions(role_id,permission_id)
 select r.id,a.id from public.supportos_roles r cross join added a where r.id in ('admin','creator') on conflict do nothing;

create table if not exists public.supportos_shared_content (
 id text primary key check(id in ('emails','bonuses','bonus-tools')),
 data jsonb not null check(jsonb_typeof(data)='array'),
 version integer not null default 1,
 updated_at timestamptz not null default now(),
 updated_by uuid references public.supportos_users(id)
);
alter table public.supportos_shared_content drop constraint if exists supportos_shared_content_id_check;
alter table public.supportos_shared_content add constraint supportos_shared_content_id_check check(id in ('emails','bonuses','bonus-tools'));
alter table public.supportos_shared_content enable row level security;
revoke all on public.supportos_shared_content from anon,authenticated;
grant all on public.supportos_shared_content to service_role;

create or replace function public.supportos_publish_content(actor uuid, dataset text, expected integer, payload jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; previous public.supportos_shared_content; saved public.supportos_shared_content;
begin
 perform pg_advisory_xact_lock(71532841);
 ctx:=public.supportos_rbac_context(actor);
 if dataset not in ('emails','bonuses','bonus-tools') then raise exception using errcode='22023',message='Неизвестный справочник'; end if;
 if ctx is null or ctx->>'status'<>'active' or not ((ctx->'permissions') ? (case when dataset='emails' then 'projects.write' else 'bonuses.write' end)) then
  raise exception using errcode='42501',message='Нет права публикации'; end if;
 if payload is null or jsonb_typeof(payload)<>'array' or length(payload::text)>3000000 then raise exception using errcode='22023',message='Некорректные данные'; end if;
 select * into previous from public.supportos_shared_content where id=dataset for update;
 if coalesce(previous.version,0) is distinct from expected then raise exception using errcode='40001',message='Данные уже изменены. Загрузите общую версию перед публикацией.'; end if;
 insert into public.supportos_shared_content(id,data,version,updated_by) values(dataset,payload,1,actor)
 on conflict(id) do update set data=excluded.data,version=public.supportos_shared_content.version+1,updated_at=clock_timestamp(),updated_by=actor returning * into saved;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data)
 values(actor,(select email from public.supportos_users where id=actor),'content.publish',dataset,jsonb_build_object('version',previous.version),jsonb_build_object('version',saved.version,'records',jsonb_array_length(payload)));
 return to_jsonb(saved);
end; $$;
revoke all on function public.supportos_publish_content(uuid,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.supportos_publish_content(uuid,text,integer,jsonb) to service_role;

create or replace function public.supportos_import_common_binds(actor uuid, payload jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; item jsonb; previous public.supportos_binds; total integer:=0;
begin
 perform pg_advisory_xact_lock(71532841);
 ctx:=public.supportos_rbac_context(actor);
 if ctx is null or ctx->>'status'<>'active' or not ((ctx->'permissions') ? 'knowledge.write') then raise exception using errcode='42501',message='Нет права публикации биндов'; end if;
 if payload is null or jsonb_typeof(payload)<>'array' or jsonb_array_length(payload)>1000 then raise exception using errcode='22023',message='Не более 1000 биндов за импорт'; end if;
 for item in select value from jsonb_array_elements(payload) loop
  select * into previous from public.supportos_binds where id=item->>'id' for update;
  if previous.owner_id is not null then raise exception using errcode='42501',message='Нельзя заменить личный бинд'; end if;
  if exists(select 1 from public.supportos_binds where owner_id is null and slug=item->>'slug' and id<>item->>'id') then raise exception using errcode='40001',message='Бинд с таким slug уже опубликован. Повторите предварительный просмотр.'; end if;
  if previous.updated_at is distinct from (item->>'expected')::timestamptz then raise exception using errcode='40001',message='Общая база изменилась. Повторите предварительный просмотр.'; end if;
  insert into public.supportos_binds(id,slug,category_id,translations,tags,updated_at)
  values(item->>'id',item->>'slug','supportos-shared',item->'translations',item->'tags',clock_timestamp())
  on conflict(id) do update set translations=excluded.translations,tags=excluded.tags,updated_at=excluded.updated_at;
  total:=total+1;
 end loop;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,after_data)
 values(actor,(select email from public.supportos_users where id=actor),'content.binds_import','common',jsonb_build_object('records',total));
 return total;
end; $$;
revoke all on function public.supportos_import_common_binds(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.supportos_import_common_binds(uuid,jsonb) to service_role;

-- ===== 20260911123349_personal_bonus_catalogs.sql =====
-- Personal bonus documents never change a team's published catalog.
create table if not exists public.supportos_personal_content (
 owner_id uuid not null references public.supportos_users(id) on delete cascade,
 id text not null check(id in ('bonuses','bonus-tools')),
 data jsonb not null check(jsonb_typeof(data)='array'),
 version integer not null default 1,
 updated_at timestamptz not null default now(),
 primary key(owner_id,id)
);
alter table public.supportos_personal_content enable row level security;
revoke all on public.supportos_personal_content from anon,authenticated;
grant all on public.supportos_personal_content to service_role;
create or replace function public.supportos_save_personal_content(actor uuid,dataset text,expected integer,payload jsonb,operation text default 'save')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; previous public.supportos_personal_content; saved public.supportos_personal_content;
begin
 perform pg_advisory_xact_lock(71532841);
 ctx:=public.supportos_rbac_context(actor);
 if ctx is null or ctx->>'status'<>'active' or not ((ctx->'permissions') ? 'bonuses.read') then raise exception using errcode='42501',message='Нет доступа к бонусам'; end if;
 if dataset not in ('bonuses','bonus-tools') or operation not in ('save','reset') then raise exception using errcode='22023',message='Некорректный справочник'; end if;
 select * into previous from public.supportos_personal_content where owner_id=actor and id=dataset for update;
 if coalesce(previous.version,0) is distinct from expected then raise exception using errcode='40001',message='Личная версия изменилась в другом окне. Обновите страницу.'; end if;
 if operation='reset' then
  delete from public.supportos_personal_content where owner_id=actor and id=dataset;
  return null;
 end if;
 if payload is null or jsonb_typeof(payload)<>'array' or length(payload::text)>3000000 then raise exception using errcode='22023',message='Некорректные данные'; end if;
 insert into public.supportos_personal_content(owner_id,id,data) values(actor,dataset,payload)
 on conflict(owner_id,id) do update set data=excluded.data,version=public.supportos_personal_content.version+1,updated_at=clock_timestamp() returning * into saved;
 return to_jsonb(saved);
end; $$;
revoke all on function public.supportos_save_personal_content(uuid,text,integer,jsonb,text) from public,anon,authenticated;
grant execute on function public.supportos_save_personal_content(uuid,text,integer,jsonb,text) to service_role;

-- ===== 20260911130101_bind_branches_sharing_history.sql =====
-- Branch selection and explicitly addressed, read-only personal shares.
create table if not exists public.supportos_bind_shares (
 id uuid primary key default gen_random_uuid(),
 bind_id text not null references public.supportos_binds(id) on delete cascade,
 source_id text not null references public.supportos_binds(id) on delete cascade,
 owner_id uuid not null references public.supportos_users(id) on delete cascade,
 recipient_id uuid not null references public.supportos_users(id) on delete cascade,
 created_at timestamptz not null default now(),
 unique(bind_id,recipient_id), check(owner_id<>recipient_id)
);
create index if not exists supportos_bind_shares_recipient on public.supportos_bind_shares(recipient_id);
create table if not exists public.supportos_bind_choices (
 user_id uuid not null references public.supportos_users(id) on delete cascade,
 source_id text not null references public.supportos_binds(id) on delete cascade,
 branch text not null, primary key(user_id,source_id)
);
create table if not exists public.supportos_bind_proposals (
 id uuid primary key default gen_random_uuid(),
 source_id text not null references public.supportos_binds(id) on delete cascade,
 author_id uuid not null references public.supportos_users(id) on delete cascade,
 base_version timestamptz not null,
 translations jsonb not null, tags jsonb not null,
 status text not null default 'pending' check(status in ('pending','accepted','rejected','withdrawn')),
 created_at timestamptz not null default now(), resolved_at timestamptz
);
create unique index if not exists supportos_bind_proposals_pending on public.supportos_bind_proposals(source_id,author_id) where status='pending';
create table if not exists public.supportos_bind_history (
 id bigint generated always as identity primary key,
 bind_id text not null, source_id text not null, owner_id uuid,
 snapshot jsonb not null, operation text not null,
 created_at timestamptz not null default clock_timestamp()
);
create index if not exists supportos_bind_history_source on public.supportos_bind_history(source_id,created_at desc);
alter table public.supportos_bind_shares enable row level security;
alter table public.supportos_bind_choices enable row level security;
alter table public.supportos_bind_proposals enable row level security;
alter table public.supportos_bind_history enable row level security;
revoke all on public.supportos_bind_shares,public.supportos_bind_choices,public.supportos_bind_proposals,public.supportos_bind_history from anon,authenticated;
grant all on public.supportos_bind_shares,public.supportos_bind_choices,public.supportos_bind_proposals,public.supportos_bind_history to service_role;
grant usage,select on sequence public.supportos_bind_history_id_seq to service_role;

-- A private trigger captures all existing write paths, including browser RLS writes.
-- It is not an exposed RPC and cannot be called by API users.
create schema if not exists supportos_private;
revoke all on schema supportos_private from public,anon,authenticated;
create or replace function supportos_private.record_bind_history()
returns trigger language plpgsql security definer set search_path='' as $$
declare row_data public.supportos_binds;
begin
 if tg_op='DELETE' then row_data:=old; else row_data:=new; end if;
 if tg_op='UPDATE' and old.translations=new.translations and old.tags=new.tags then return new; end if;
 insert into public.supportos_bind_history(bind_id,source_id,owner_id,snapshot,operation)
 values(row_data.id,coalesce(row_data.source_bind_id,row_data.id),row_data.owner_id,to_jsonb(row_data),tg_op);
 if tg_op='DELETE' then return old; else return new; end if;
end; $$;
revoke all on function supportos_private.record_bind_history() from public,anon,authenticated;
drop trigger if exists supportos_bind_history_trigger on public.supportos_binds;
create trigger supportos_bind_history_trigger after insert or update or delete on public.supportos_binds
 for each row execute function supportos_private.record_bind_history();
insert into public.supportos_bind_history(bind_id,source_id,owner_id,snapshot,operation)
 select b.id,coalesce(b.source_bind_id,b.id),b.owner_id,to_jsonb(b),'BASELINE' from public.supportos_binds b
 where not exists(select 1 from public.supportos_bind_history h where h.bind_id=b.id);

create or replace function public.supportos_bind_branch_action(actor uuid, operation text, payload jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; base public.supportos_binds; mine public.supportos_binds;
 recipient uuid; share_row public.supportos_bind_shares; proposal public.supportos_bind_proposals;
 source text:=payload->>'sourceId'; choice text:=payload->>'branch'; result jsonb;
begin
 perform pg_advisory_xact_lock(71532841);
 ctx:=public.supportos_rbac_context(actor);
 if ctx is null or ctx->>'status'<>'active' or not ((ctx->'permissions') ? 'binds.read') then raise exception using errcode='42501',message='Нет доступа к биндам'; end if;
 if operation='list' then
  return jsonb_build_object(
   'choices',coalesce((select jsonb_object_agg(source_id,branch) from public.supportos_bind_choices where user_id=actor),'{}'),
   'incoming',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'sourceId',s.source_id,'sender',coalesce(nullif(u.display_name,''),u.email),'row',to_jsonb(b)))
     from public.supportos_bind_shares s join public.supportos_binds b on b.id=s.bind_id and b.owner_id=s.owner_id and b.source_bind_id=s.source_id
     join public.supportos_binds original on original.id=s.source_id and original.owner_id is null and not original.archived
     join public.supportos_users u on u.id=s.owner_id
     where s.recipient_id=actor and not b.archived and (public.supportos_rbac_context(s.owner_id)->>'status')='active'
      and ((public.supportos_rbac_context(s.owner_id)->'permissions') ? 'binds.read')),'[]'),
   'outgoing',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'sourceId',s.source_id,'recipient',coalesce(nullif(u.display_name,''),u.email),'email',u.email)) from public.supportos_bind_shares s join public.supportos_users u on u.id=s.recipient_id where s.owner_id=actor),'[]')
  );
 end if;
 if operation='revoke' then
  select * into share_row from public.supportos_bind_shares where id=(payload->>'shareId')::uuid and owner_id=actor for update;
  if not found then raise exception using errcode='42501',message='Нет доступа к этой отправленной версии'; end if;
  delete from public.supportos_bind_choices where user_id=share_row.recipient_id and source_id=share_row.source_id and branch=share_row.id::text;
  delete from public.supportos_bind_shares where id=share_row.id;
  return jsonb_build_object('ok',true);
 end if;
 if operation in ('accept','reject','withdraw') then
  select * into proposal from public.supportos_bind_proposals where id=(payload->>'proposalId')::uuid for update;
  if not found or proposal.status<>'pending' then raise exception using errcode='40001',message='Предложение уже обработано'; end if;
  if operation='withdraw' then
   if proposal.author_id<>actor then raise exception using errcode='42501',message='Нельзя отозвать чужое предложение'; end if;
   update public.supportos_bind_proposals set status='withdrawn',resolved_at=clock_timestamp() where id=proposal.id;
   return jsonb_build_object('ok',true);
  end if;
  if not ((ctx->'permissions') ? 'knowledge.write') then raise exception using errcode='42501',message='Нет права публикации'; end if;
  if operation='accept' then
   select * into base from public.supportos_binds where id=proposal.source_id and owner_id is null and not archived for update;
   if not found or base.updated_at<>proposal.base_version then raise exception using errcode='40001',message='Основная версия изменилась. Сравните тексты и запросите новое предложение.'; end if;
   update public.supportos_binds set translations=proposal.translations,tags=proposal.tags,updated_at=clock_timestamp() where id=base.id;
  end if;
  update public.supportos_bind_proposals set status=case when operation='accept' then 'accepted' else 'rejected' end,resolved_at=clock_timestamp() where id=proposal.id;
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,after_data) values(actor,(select email from public.supportos_users where id=actor),'bind.proposal.'||operation,proposal.source_id,jsonb_build_object('proposalId',proposal.id));
  return jsonb_build_object('ok',true);
 end if;
 if operation='proposals' then
  return coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('author',coalesce(nullif(u.display_name,''),u.email))) from public.supportos_bind_proposals p join public.supportos_users u on u.id=p.author_id where p.status='pending' and (p.author_id=actor or ((ctx->'permissions') ? 'knowledge.write')) and (source is null or p.source_id=source)),'[]');
 end if;
 select * into base from public.supportos_binds where id=source and owner_id is null and not archived for update;
 if not found then raise exception using errcode='22023',message='Основной бинд недоступен'; end if;
 if operation='history' then
  return coalesce((select jsonb_agg(to_jsonb(h) order by h.created_at desc) from (select * from public.supportos_bind_history where source_id=source and (owner_id is null or owner_id=actor) order by created_at desc limit 50) h),'[]');
 end if;
 select * into mine from public.supportos_binds where source_bind_id=source and owner_id=actor and not archived;
 if operation='choose' then
  if choice is null or (choice not in ('main','mine') and not exists(
   select 1 from public.supportos_bind_shares s join public.supportos_binds b on b.id=s.bind_id and b.owner_id=s.owner_id and not b.archived
   where s.id::text=choice and s.source_id=source and s.recipient_id=actor and (public.supportos_rbac_context(s.owner_id)->>'status')='active'
    and ((public.supportos_rbac_context(s.owner_id)->'permissions') ? 'binds.read')
  )) then raise exception using errcode='42501',message='Ветка недоступна'; end if;
  insert into public.supportos_bind_choices(user_id,source_id,branch) values(actor,source,choice) on conflict(user_id,source_id) do update set branch=excluded.branch;
  return jsonb_build_object('ok',true);
 end if;
 if mine.id is null then raise exception using errcode='22023',message='Сначала сохраните свою версию бинда'; end if;
 if operation='share' then
  select id into recipient from public.supportos_users where lower(email)=lower(trim(payload->>'email')) and status='active';
  if recipient is null or recipient=actor or not ((public.supportos_rbac_context(recipient)->'permissions') ? 'binds.read') then raise exception using errcode='22023',message='Укажите почту другого сотрудника с доступом к биндам'; end if;
  insert into public.supportos_bind_shares(bind_id,source_id,owner_id,recipient_id) values(mine.id,source,actor,recipient)
   on conflict(bind_id,recipient_id) do update set created_at=public.supportos_bind_shares.created_at returning * into share_row;
  return jsonb_build_object('id',share_row.id);
 end if;
 if operation='propose' then
  if exists(select 1 from public.supportos_bind_proposals where source_id=source and author_id=actor and status='pending') then raise exception using errcode='40001',message='Ваше предложение уже ожидает проверки'; end if;
  if base.updated_at is distinct from (payload->>'expected')::timestamptz then raise exception using errcode='40001',message='Основная версия изменилась. Обновите сравнение перед отправкой.'; end if;
  insert into public.supportos_bind_proposals(source_id,author_id,base_version,translations,tags) values(source,actor,base.updated_at,mine.translations,mine.tags) returning * into proposal;
  return to_jsonb(proposal);
 end if;
 raise exception using errcode='22023',message='Неизвестное действие';
end; $$;
revoke all on function public.supportos_bind_branch_action(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.supportos_bind_branch_action(uuid,text,jsonb) to service_role;

-- ===== 20260913013531_bind_branch_recipient_decline.sql =====
create or replace function public.supportos_bind_branch_action(actor uuid, operation text, payload jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; base public.supportos_binds; mine public.supportos_binds;
 recipient uuid; share_row public.supportos_bind_shares; proposal public.supportos_bind_proposals;
 source text:=payload->>'sourceId'; choice text:=payload->>'branch'; result jsonb;
begin
 perform pg_advisory_xact_lock(71532841);
 ctx:=public.supportos_rbac_context(actor);
 if ctx is null or ctx->>'status'<>'active' or not ((ctx->'permissions') ? 'binds.read') then raise exception using errcode='42501',message='Нет доступа к биндам'; end if;
 if operation='list' then
  return jsonb_build_object(
   'choices',coalesce((select jsonb_object_agg(source_id,branch) from public.supportos_bind_choices where user_id=actor),'{}'),
   'incoming',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'sourceId',s.source_id,'sender',coalesce(nullif(u.display_name,''),u.email),'row',to_jsonb(b)))
     from public.supportos_bind_shares s join public.supportos_binds b on b.id=s.bind_id and b.owner_id=s.owner_id and b.source_bind_id=s.source_id
     join public.supportos_binds original on original.id=s.source_id and original.owner_id is null and not original.archived
     join public.supportos_users u on u.id=s.owner_id
     where s.recipient_id=actor and not b.archived and (public.supportos_rbac_context(s.owner_id)->>'status')='active'
      and ((public.supportos_rbac_context(s.owner_id)->'permissions') ? 'binds.read')),'[]'),
   'outgoing',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'sourceId',s.source_id,'recipient',coalesce(nullif(u.display_name,''),u.email),'email',u.email)) from public.supportos_bind_shares s join public.supportos_users u on u.id=s.recipient_id where s.owner_id=actor),'[]')
  );
 end if;
 if operation='decline' then
  select * into share_row from public.supportos_bind_shares where id=(payload->>'shareId')::uuid and recipient_id=actor for update;
  if not found then raise exception using errcode='42501',message='Нет доступа к этой полученной версии'; end if;
  -- Removing just this relation preserves the author and every other recipient.
  delete from public.supportos_bind_choices where user_id=actor and source_id=share_row.source_id and branch=share_row.id::text;
  delete from public.supportos_bind_shares where id=share_row.id and recipient_id=actor;
  return jsonb_build_object('ok',true);
 end if;
 if operation='revoke' then
  select * into share_row from public.supportos_bind_shares where id=(payload->>'shareId')::uuid and owner_id=actor for update;
  if not found then raise exception using errcode='42501',message='Нет доступа к этой отправленной версии'; end if;
  delete from public.supportos_bind_choices where user_id=share_row.recipient_id and source_id=share_row.source_id and branch=share_row.id::text;
  delete from public.supportos_bind_shares where id=share_row.id;
  return jsonb_build_object('ok',true);
 end if;
 if operation in ('accept','reject','withdraw') then
  select * into proposal from public.supportos_bind_proposals where id=(payload->>'proposalId')::uuid for update;
  if not found or proposal.status<>'pending' then raise exception using errcode='40001',message='Предложение уже обработано'; end if;
  if operation='withdraw' then
   if proposal.author_id<>actor then raise exception using errcode='42501',message='Нельзя отозвать чужое предложение'; end if;
   update public.supportos_bind_proposals set status='withdrawn',resolved_at=clock_timestamp() where id=proposal.id;
   return jsonb_build_object('ok',true);
  end if;
  if not ((ctx->'permissions') ? 'knowledge.write') then raise exception using errcode='42501',message='Нет права публикации'; end if;
  if operation='accept' then
   select * into base from public.supportos_binds where id=proposal.source_id and owner_id is null and not archived for update;
   if not found or base.updated_at<>proposal.base_version then raise exception using errcode='40001',message='Основная версия изменилась. Сравните тексты и запросите новое предложение.'; end if;
   update public.supportos_binds set translations=proposal.translations,tags=proposal.tags,updated_at=clock_timestamp() where id=base.id;
  end if;
  update public.supportos_bind_proposals set status=case when operation='accept' then 'accepted' else 'rejected' end,resolved_at=clock_timestamp() where id=proposal.id;
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,after_data) values(actor,(select email from public.supportos_users where id=actor),'bind.proposal.'||operation,proposal.source_id,jsonb_build_object('proposalId',proposal.id));
  return jsonb_build_object('ok',true);
 end if;
 if operation='proposals' then
  return coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('author',coalesce(nullif(u.display_name,''),u.email))) from public.supportos_bind_proposals p join public.supportos_users u on u.id=p.author_id where p.status='pending' and (p.author_id=actor or ((ctx->'permissions') ? 'knowledge.write')) and (source is null or p.source_id=source)),'[]');
 end if;
 select * into base from public.supportos_binds where id=source and owner_id is null and not archived for update;
 if not found then raise exception using errcode='22023',message='Основной бинд недоступен'; end if;
 if operation='history' then
  return coalesce((select jsonb_agg(to_jsonb(h) order by h.created_at desc) from (select * from public.supportos_bind_history where source_id=source and (owner_id is null or owner_id=actor) order by created_at desc limit 50) h),'[]');
 end if;
 select * into mine from public.supportos_binds where source_bind_id=source and owner_id=actor and not archived;
 if operation='choose' then
  if choice is null or (choice not in ('main','mine') and not exists(
   select 1 from public.supportos_bind_shares s join public.supportos_binds b on b.id=s.bind_id and b.owner_id=s.owner_id and not b.archived
   where s.id::text=choice and s.source_id=source and s.recipient_id=actor and (public.supportos_rbac_context(s.owner_id)->>'status')='active'
    and ((public.supportos_rbac_context(s.owner_id)->'permissions') ? 'binds.read')
  )) then raise exception using errcode='42501',message='Ветка недоступна'; end if;
  insert into public.supportos_bind_choices(user_id,source_id,branch) values(actor,source,choice) on conflict(user_id,source_id) do update set branch=excluded.branch;
  return jsonb_build_object('ok',true);
 end if;
 if mine.id is null then raise exception using errcode='22023',message='Сначала сохраните свою версию бинда'; end if;
 if operation='share' then
  select id into recipient from public.supportos_users where lower(email)=lower(trim(payload->>'email')) and status='active';
  if recipient is null or recipient=actor or not ((public.supportos_rbac_context(recipient)->'permissions') ? 'binds.read') then raise exception using errcode='22023',message='Укажите почту другого сотрудника с доступом к биндам'; end if;
  insert into public.supportos_bind_shares(bind_id,source_id,owner_id,recipient_id) values(mine.id,source,actor,recipient)
   on conflict(bind_id,recipient_id) do update set created_at=public.supportos_bind_shares.created_at returning * into share_row;
  return jsonb_build_object('id',share_row.id);
 end if;
 if operation='propose' then
  if exists(select 1 from public.supportos_bind_proposals where source_id=source and author_id=actor and status='pending') then raise exception using errcode='40001',message='Ваше предложение уже ожидает проверки'; end if;
  if base.updated_at is distinct from (payload->>'expected')::timestamptz then raise exception using errcode='40001',message='Основная версия изменилась. Обновите сравнение перед отправкой.'; end if;
  insert into public.supportos_bind_proposals(source_id,author_id,base_version,translations,tags) values(source,actor,base.updated_at,mine.translations,mine.tags) returning * into proposal;
  return to_jsonb(proposal);
 end if;
 raise exception using errcode='22023',message='Неизвестное действие';
end; $$;
revoke all on function public.supportos_bind_branch_action(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.supportos_bind_branch_action(uuid,text,jsonb) to service_role;

-- ===== 20260914072540_knowledge_signals.sql =====
-- Apply after the existing schema.sql. No customer messages are stored.
create table if not exists public.supportos_bind_feedback (
 bind_id text not null references public.supportos_binds(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('helpful','outdated')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key(bind_id,user_id)
);
create index if not exists supportos_feedback_kind on public.supportos_bind_feedback(kind,updated_at desc);
create table if not exists public.supportos_knowledge_gaps (
 id bigint generated always as identity primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 topic text not null check(length(topic) between 3 and 120 and topic !~ '[[:digit:]@/:.+_]' and topic !~* 'password|парол|token|токен|secret|секрет|credential|логин|login|http|www|email|e-mail|почт|телефон|phone|карт|card|account|аккаунт|счёт|счет|паспорт'),
 project_id text check(length(project_id)<=100),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists supportos_gaps_recent on public.supportos_knowledge_gaps(created_at desc);
create index if not exists supportos_gaps_owner on public.supportos_knowledge_gaps(user_id,created_at desc);
alter table public.supportos_bind_feedback enable row level security;
alter table public.supportos_knowledge_gaps enable row level security;
revoke all on public.supportos_bind_feedback,public.supportos_knowledge_gaps from anon,authenticated;
grant select on public.supportos_bind_feedback,public.supportos_knowledge_gaps to authenticated;
grant all on public.supportos_bind_feedback,public.supportos_knowledge_gaps to service_role;
grant usage,select on sequence public.supportos_knowledge_gaps_id_seq to service_role;
drop policy if exists feedback_read on public.supportos_bind_feedback;
create policy feedback_read on public.supportos_bind_feedback for select to authenticated using(public.supportos_access('binds.read') and (user_id=(select auth.uid()) or public.supportos_access('knowledge.write')));
drop policy if exists gaps_read on public.supportos_knowledge_gaps;
create policy gaps_read on public.supportos_knowledge_gaps for select to authenticated using(public.supportos_access('knowledge.write'));

create or replace function public.supportos_knowledge_signal(actor uuid, operation text, payload jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; existing text; topic_value text;
begin
 ctx:=public.supportos_rbac_context(actor);
 if ctx is null or ctx->>'status'<>'active' or not ((ctx->'permissions') ? 'binds.read') then raise exception using errcode='42501',message='Нет доступа'; end if;
 if operation='feedback' then
  if payload->>'kind' not in ('helpful','outdated') or payload->>'kind' is null then raise exception 'Invalid feedback'; end if;
  if not exists(select 1 from public.supportos_binds where id=payload->>'bindId' and owner_id is null and not archived) then raise exception 'Shared bind unavailable'; end if;
  perform pg_advisory_xact_lock(hashtext(actor::text),hashtext(payload->>'bindId'));
  select kind into existing from public.supportos_bind_feedback where bind_id=payload->>'bindId' and user_id=actor;
  if existing=payload->>'kind' then delete from public.supportos_bind_feedback where bind_id=payload->>'bindId' and user_id=actor;
  else insert into public.supportos_bind_feedback(bind_id,user_id,kind) values(payload->>'bindId',actor,payload->>'kind') on conflict(bind_id,user_id) do update set kind=excluded.kind,updated_at=now(); end if;
  return jsonb_build_object('kind',case when existing=payload->>'kind' then null else payload->>'kind' end);
 elsif operation='gap' then
  topic_value:=payload->>'topic';
  if topic_value is null or topic_value !~ '^[[:alpha:] -]+$' or cardinality(string_to_array(topic_value,' '))>8 then raise exception 'Invalid topic'; end if;
  perform pg_advisory_xact_lock(hashtext(actor::text),71532842);
  if (select count(*) from public.supportos_knowledge_gaps where user_id=actor and created_at>now()-interval '1 hour')>=20 then raise exception 'Too many reports'; end if;
  insert into public.supportos_knowledge_gaps(user_id,topic,project_id) values(actor,topic_value,payload->>'projectId');
  return '{"saved":true}'::jsonb;
 end if;
 raise exception 'Invalid operation';
end $$;
revoke all on function public.supportos_knowledge_signal(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.supportos_knowledge_signal(uuid,text,jsonb) to service_role;

-- ===== 20260914072551_admin_ai_runtime.sql =====
-- Extend the existing private runtime document; no second knowledge/project store.
with added as (
 insert into public.supportos_permissions(id,name,description,creator_only) values
 ('translator.use','Использование переводчика','Перевод текста',false),
 ('composer.use','Использование Composer','Подготовка ответов в рабочем пространстве',false),
 ('ai.rules','Управление AI Rules','Создание и редактирование черновиков правил',false),
 ('ai.playground','AI Playground','Проверка Production и Draft Preview',false),
 ('ai.tests','AI Tests','Управление и запуск тестов',false),
 ('ai.publish','Публикация AI','Публикация и архивирование AI-материалов',false)
 on conflict(id) do nothing returning id
)
insert into public.supportos_role_permissions(role_id,permission_id)
select r.id,p.id from public.supportos_roles r cross join added p
where r.id='creator'
 or (p.id in ('translator.use','composer.use') and exists(select 1 from public.supportos_role_permissions old where old.role_id=r.id and old.permission_id='tools'))
 or (p.id in ('ai.rules','ai.playground','ai.tests') and exists(select 1 from public.supportos_role_permissions old where old.role_id=r.id and old.permission_id='ai.train'))
 or (p.id='ai.publish' and exists(select 1 from public.supportos_role_permissions old where old.role_id=r.id and old.permission_id='ai.train') and exists(select 1 from public.supportos_role_permissions old where old.role_id=r.id and old.permission_id='knowledge.write'))
on conflict do nothing;
alter table public.supportos_ai_guidance add column if not exists document jsonb not null default '{"entries":[],"feedback":[]}';
alter table public.supportos_ai_guidance add column if not exists version integer not null default 1;
-- Bring legacy global instructions into the same Draft/Publish lifecycle.
update public.supportos_ai_guidance set document=jsonb_build_object('global','','feedback',coalesce(document->'feedback','[]'),'entries',coalesce(document->'entries','[]') || jsonb_build_array(jsonb_build_object(
 'id','global-instructions','kind','projects','title','Global AI Instructions','content',content,'project','','category','','language','','intent','general','priority',100,'enabled',true,'status','published','required','[]'::jsonb,'forbidden','[]'::jsonb,'related','[]'::jsonb,'reference','','author',updated_by,'updatedAt',updated_at,
 'published',jsonb_build_object('kind','projects','title','Global AI Instructions','content',content,'project','','language','','intent','general','priority',100,'enabled',true))))
where not (document ? 'global') and content<>'';
create or replace function public.supportos_save_ai_runtime(actor uuid, expected integer, operation text, value jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; current public.supportos_ai_guidance; next_document jsonb;
begin
 ctx:=public.supportos_rbac_context(actor);
 if ctx is null or ctx->>'status'<>'active' then raise exception using errcode='42501',message='Нет доступа'; end if;
 if operation='feedback' then
  if not ((ctx->'permissions') ? 'composer.use') then raise exception using errcode='42501',message='Нет доступа'; end if;
 else
  if not ((ctx->'permissions') ?| array['ai.train','ai.rules','ai.tests','ai.publish']) then raise exception using errcode='42501',message='Нет права обучения AI'; end if;
  if operation in ('publish','archive','instructions') and not ((ctx->'permissions') ? 'ai.publish') then raise exception using errcode='42501',message='Нет права публикации'; end if;
  if operation not in ('save','delete','publish','archive','instructions') then raise exception 'Invalid operation'; end if;
 end if;
 select * into current from public.supportos_ai_guidance where id='main' for update;
 if operation='feedback' then
  if coalesce(value->>'rating','') not in ('positive','negative') or length(value::text)>1000 then raise exception 'Invalid feedback'; end if;
  next_document:=jsonb_set(current.document,'{feedback}',coalesce(current.document->'feedback','[]') || jsonb_build_array(value || jsonb_build_object('author',actor,'createdAt',clock_timestamp())));
  next_document:=jsonb_set(next_document,'{feedback}',coalesce((select jsonb_agg(item order by n) from (select item,n from jsonb_array_elements(next_document->'feedback') with ordinality x(item,n) order by n desc limit 100) recent),'[]'));
 else
  if expected is distinct from current.version then raise exception using errcode='40001',message='AI-документ изменён. Обновите перед сохранением'; end if;
  next_document:=value-'_change';
  if jsonb_typeof(next_document->'entries') is distinct from 'array' or length(next_document::text)>250000 then raise exception 'Invalid AI document'; end if;
  next_document:=jsonb_set(next_document,'{feedback}',coalesce(current.document->'feedback','[]'));
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data)
  values(actor,(select email from public.supportos_users where id=actor),'ai.'||operation,coalesce(value->'_change'->>'id','main'),jsonb_build_object('version',current.version),jsonb_build_object('version',current.version+1,'kind',value->'_change'->>'kind'));
 end if;
 update public.supportos_ai_guidance set document=next_document,
 version=version+case when operation='feedback' then 0 else 1 end,
 updated_by=case when operation='feedback' then updated_by else actor end,
 updated_at=case when operation='feedback' then updated_at else clock_timestamp() end where id='main';
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.supportos_save_ai_runtime(uuid,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.supportos_save_ai_runtime(uuid,integer,text,jsonb) to service_role;

-- Filter before pagination while preserving the existing two-argument caller contract.
create or replace function public.supportos_rbac_list_users(search_text text,page_number integer,status_filter text,role_filter text)
returns jsonb language sql stable security invoker set search_path='' as $$
 with matching as (
  select u.* from public.supportos_users u where
   (u.email ilike '%'||left(coalesce(search_text,''),120)||'%' or u.display_name ilike '%'||left(coalesce(search_text,''),120)||'%')
   and (coalesce(status_filter,'')='' or u.status=status_filter)
   and (coalesce(role_filter,'')='' or exists(select 1 from public.supportos_user_roles ur where ur.user_id=u.id and ur.role_id=role_filter))
 ), page as (
  select * from matching order by email,id limit 50 offset greatest(0,page_number-1)*50
 ) select jsonb_build_object('total',(select count(*) from matching),'users',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('roles',coalesce((select jsonb_agg(role_id order by role_id) from public.supportos_user_roles where user_id=p.id),'[]'::jsonb)) order by p.email,p.id) from page p),'[]'::jsonb));
$$;
revoke all on function public.supportos_rbac_list_users(text,integer,text,text) from public,anon,authenticated;
grant execute on function public.supportos_rbac_list_users(text,integer,text,text) to service_role;

-- ===== 20260923081810_telegram_registration.sql =====
-- Server-only challenges. Telegram tokens and passwords are never persisted here.
create table if not exists public.supportos_telegram_registration (
 id uuid primary key,
 login text not null check (login ~ '^[a-z][a-z0-9_]{3,31}$'),
 browser_hash text not null unique check (browser_hash ~ '^[a-f0-9]{64}$'),
 start_hash text not null unique check (start_hash ~ '^[a-f0-9]{64}$'),
 ip_hash text not null,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now() + interval '20 minutes',
 telegram_id bigint,
 telegram_username text,
 verified_at timestamptz,
 claimed_at timestamptz,
 completed_at timestamptz,
 check (verified_at is null or telegram_id is not null),
 check (claimed_at is null or verified_at is not null),
 check (completed_at is null or claimed_at is not null)
);
create index if not exists supportos_tg_rate_idx on public.supportos_telegram_registration(ip_hash,created_at);
create index if not exists supportos_tg_expiry_idx on public.supportos_telegram_registration(expires_at) where claimed_at is null;
create unique index if not exists supportos_tg_login_claim on public.supportos_telegram_registration(login) where claimed_at is not null;
create unique index if not exists supportos_tg_identity_claim on public.supportos_telegram_registration(telegram_id) where claimed_at is not null;
alter table public.supportos_telegram_registration enable row level security;
revoke all on public.supportos_telegram_registration from public,anon,authenticated;
grant select,insert,update,delete on public.supportos_telegram_registration to service_role;

create or replace function public.supportos_tg_begin(request_id uuid, login_name text, browser_digest text, start_digest text, ip_digest text)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('tg-rate:' || ip_digest,0));
 delete from public.supportos_telegram_registration where expires_at < now() - interval '1 day' and claimed_at is null;
 if (select count(*) from public.supportos_telegram_registration where ip_hash=ip_digest and created_at>now()-interval '1 hour')>=10 then
  return jsonb_build_object('error','rate_limit');
 end if;
 if exists(select 1 from public.supportos_telegram_registration where login=login_name and claimed_at is not null) then
  return jsonb_build_object('error','login_taken');
 end if;
 insert into public.supportos_telegram_registration(id,login,browser_hash,start_hash,ip_hash)
 values(request_id,login_name,browser_digest,start_digest,ip_digest);
 return jsonb_build_object('expiresAt',now()+interval '20 minutes');
end $$;

create or replace function public.supportos_tg_confirm(start_digest text, tg_id bigint, tg_username text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare item public.supportos_telegram_registration;
begin
 select * into item from public.supportos_telegram_registration where start_hash=start_digest for update;
 if not found or item.expires_at<=now() or item.completed_at is not null or tg_id<=0 then return jsonb_build_object('error','expired'); end if;
 if item.telegram_id is not null and item.telegram_id<>tg_id then return jsonb_build_object('error','already_linked'); end if;
 if exists(select 1 from public.supportos_telegram_registration where telegram_id=tg_id and claimed_at is not null and id<>item.id) then return jsonb_build_object('error','already_registered'); end if;
 update public.supportos_telegram_registration set telegram_id=tg_id,telegram_username=left(tg_username,64),verified_at=coalesce(verified_at,now()) where id=item.id;
 return jsonb_build_object('ok',true,'login',item.login);
end $$;

create or replace function public.supportos_tg_claim(browser_digest text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare item public.supportos_telegram_registration;
begin
 select * into item from public.supportos_telegram_registration where browser_hash=browser_digest for update;
 if not found or item.expires_at<=now() then return jsonb_build_object('error','expired'); end if;
 if item.verified_at is null then return jsonb_build_object('error','not_verified'); end if;
 begin
  update public.supportos_telegram_registration set claimed_at=coalesce(claimed_at,now()) where id=item.id;
 exception when unique_violation then return jsonb_build_object('error','already_registered'); end;
 return jsonb_build_object('id',item.id,'login',item.login,'telegram_id',item.telegram_id,'telegram_username',item.telegram_username,'completed',item.completed_at is not null);
end $$;

create or replace function public.supportos_tg_finish(request_id uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare item public.supportos_telegram_registration;
begin
 select * into item from public.supportos_telegram_registration where id=request_id and claimed_at is not null for update;
 if not found then return false; end if;
 -- Caller is the trusted server, after verifying/creating this exact Auth UUID.
 if not exists(select 1 from public.supportos_users where id=item.id) then return false; end if;
 if item.completed_at is null then
  update public.supportos_users set display_name=item.login where id=item.id and status='pending' and display_name='';
  update public.supportos_telegram_registration set completed_at=now() where id=item.id;
 end if;
 return true;
end $$;

revoke all on function public.supportos_tg_begin(uuid,text,text,text,text) from public,anon,authenticated;
revoke all on function public.supportos_tg_confirm(text,bigint,text) from public,anon,authenticated;
revoke all on function public.supportos_tg_claim(text) from public,anon,authenticated;
revoke all on function public.supportos_tg_finish(uuid) from public,anon,authenticated;
grant execute on function public.supportos_tg_begin(uuid,text,text,text,text) to service_role;
grant execute on function public.supportos_tg_confirm(text,bigint,text) to service_role;
grant execute on function public.supportos_tg_claim(text) to service_role;
grant execute on function public.supportos_tg_finish(uuid) to service_role;

-- ===== 20260923192252_telegram_login_2fa.sql =====
-- Apply only alongside the 2FA-aware application. This changes access for the whole DB.
create schema if not exists supportos_private;
revoke all on schema supportos_private from public,anon;
grant usage on schema supportos_private to authenticated,service_role;

create table public.supportos_telegram_links (
 user_id uuid primary key references auth.users(id) on delete cascade,
 telegram_id bigint not null unique check(telegram_id>0),
 telegram_username text,
 verified_at timestamptz not null default now(),
 approved_by uuid,
 source text not null check(source in ('registration','admin'))
);
insert into public.supportos_telegram_links(user_id,telegram_id,telegram_username,verified_at,source)
 select id,telegram_id,telegram_username,verified_at,'registration'
 from public.supportos_telegram_registration where completed_at is not null;

create table public.supportos_telegram_login_challenges (
 id uuid primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 session_id uuid not null,
 telegram_id bigint not null,
 challenge_hash text not null unique check(challenge_hash ~ '^[a-f0-9]{64}$'),
 status text not null default 'pending' check(status in ('pending','approved','rejected','expired')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '5 minutes',
 approved_at timestamptz,
 rejected_at timestamptz,
 user_agent text,
 ip_hash text
);
create index on public.supportos_telegram_login_challenges(user_id,session_id,created_at desc);
create index on public.supportos_telegram_login_challenges(user_id,created_at desc);
create unique index on public.supportos_telegram_login_challenges(user_id,session_id) where status in ('pending','approved');

create table public.supportos_telegram_link_requests (
 id uuid primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 session_id uuid not null,
 challenge_hash text not null unique check(challenge_hash ~ '^[a-f0-9]{64}$'),
 status text not null default 'pending' check(status in ('pending','verified','approved','rejected','expired')),
 telegram_id bigint,
 telegram_username text,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '20 minutes',
 verified_at timestamptz,
 reviewed_at timestamptz,
 reviewed_by uuid
);
create index on public.supportos_telegram_link_requests(user_id,created_at desc);
create unique index on public.supportos_telegram_link_requests(user_id) where status in ('pending','verified');

alter table public.supportos_telegram_links enable row level security;
alter table public.supportos_telegram_login_challenges enable row level security;
alter table public.supportos_telegram_link_requests enable row level security;
revoke all on public.supportos_telegram_links,public.supportos_telegram_login_challenges,public.supportos_telegram_link_requests from public,anon,authenticated;
grant select,insert,update,delete on public.supportos_telegram_links,public.supportos_telegram_login_challenges,public.supportos_telegram_link_requests to service_role;

-- Narrow helpers are outside the exposed schema; session existence is authoritative.
create function supportos_private.session_live(subject uuid, sid uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.sessions where id=sid and user_id=subject and (not_after is null or not_after>now()));
$$;
revoke all on function supportos_private.session_live(uuid,uuid) from public,anon,authenticated;
grant execute on function supportos_private.session_live(uuid,uuid) to service_role;

create function public.supportos_tg_login_state(subject uuid,sid uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_login_challenges; l public.supportos_telegram_links; r public.supportos_telegram_link_requests;
begin
 if not supportos_private.session_live(subject,sid) then return jsonb_build_object('status','invalid_session'); end if;
 -- Import registrations completed after this migration without changing the registration flow.
 insert into public.supportos_telegram_links(user_id,telegram_id,telegram_username,verified_at,source)
 select id,telegram_id,telegram_username,verified_at,'registration' from public.supportos_telegram_registration where id=subject and completed_at is not null on conflict do nothing;
 select * into l from public.supportos_telegram_links where user_id=subject;
 if not found then
  update public.supportos_telegram_link_requests set status='expired' where user_id=subject and status in ('pending','verified') and expires_at<=now();
  select * into r from public.supportos_telegram_link_requests where user_id=subject and status in ('pending','verified') order by created_at desc limit 1;
  return jsonb_build_object('status',case when r.status='verified' then 'link_review' else 'link_required' end,'linkId',r.id);
 end if;
 update public.supportos_telegram_login_challenges set status='expired' where user_id=subject and session_id=sid and status='pending' and expires_at<=now();
 select * into c from public.supportos_telegram_login_challenges where user_id=subject and session_id=sid order by created_at desc limit 1;
 if not found then return jsonb_build_object('status','required'); end if;
 if c.telegram_id<>l.telegram_id then return jsonb_build_object('status','required'); end if;
 return jsonb_build_object('status',c.status,'id',c.id,'expiresAt',c.expires_at,'resendAt',c.created_at+interval '1 minute');
end $$;

create function public.supportos_tg_login_begin(subject uuid,sid uuid,request_id uuid,digest text,agent text,ip_digest text,resend boolean default false) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare state jsonb; tg bigint;
begin
 perform pg_advisory_xact_lock(hashtextextended('tg-login:'||subject,0));
 state=public.supportos_tg_login_state(subject,sid);
 if state->>'status' in ('invalid_session','link_required','link_review','approved','rejected','expired') then return state; end if;
 if state->>'status'='pending' and not resend then return state; end if;
 if exists(select 1 from public.supportos_telegram_login_challenges where user_id=subject and created_at>now()-interval '1 minute') or
 (select count(*) from public.supportos_telegram_login_challenges where user_id=subject and created_at>now()-interval '1 hour')>=10 then return jsonb_build_object('error','rate_limit'); end if;
 select telegram_id into tg from public.supportos_telegram_links where user_id=subject;
 update public.supportos_telegram_login_challenges set status='expired' where user_id=subject and session_id=sid and status='pending';
 insert into public.supportos_telegram_login_challenges(id,user_id,session_id,telegram_id,challenge_hash,user_agent,ip_hash)
 values(request_id,subject,sid,tg,digest,left(agent,300),ip_digest);
 return public.supportos_tg_login_state(subject,sid)||jsonb_build_object('send',true,'telegramId',tg);
end $$;

create function public.supportos_tg_login_decide(digest text,tg bigint,decision text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_login_challenges;
begin
 select * into c from public.supportos_telegram_login_challenges where challenge_hash=digest for update;
 if not found or c.telegram_id<>tg or decision not in ('approved','rejected') then return jsonb_build_object('error','invalid'); end if;
 if c.status='expired' or (c.status='pending' and (c.expires_at<=now() or not supportos_private.session_live(c.user_id,c.session_id))) then
  update public.supportos_telegram_login_challenges set status='expired' where id=c.id;
  return jsonb_build_object('error','expired');
 end if;
 if c.status<>'pending' then return jsonb_build_object('error','processed'); end if;
 update public.supportos_telegram_login_challenges set status=decision,approved_at=case when decision='approved' then now() end,rejected_at=case when decision='rejected' then now() end where id=c.id;
 return jsonb_build_object('status',decision);
end $$;

create function public.supportos_tg_login_cancel(subject uuid,sid uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('tg-login:'||subject,0));
 update public.supportos_telegram_login_challenges set status='rejected',rejected_at=now() where user_id=subject and session_id=sid and status in ('pending','approved');
 update public.supportos_telegram_link_requests set status='rejected',reviewed_at=now() where user_id=subject and session_id=sid and status in ('pending','verified');
 return true;
end $$;

create function public.supportos_tg_link_begin(subject uuid,sid uuid,request_id uuid,digest text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare state jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('tg-login:'||subject,0));
 state=public.supportos_tg_login_state(subject,sid);
 if state->>'status'<>'link_required' then return state; end if;
 if exists(select 1 from public.supportos_telegram_link_requests where user_id=subject and created_at>now()-interval '1 minute') or
 (select count(*) from public.supportos_telegram_link_requests where user_id=subject and created_at>now()-interval '1 hour')>=5 then return jsonb_build_object('error','rate_limit'); end if;
 update public.supportos_telegram_link_requests set status='expired' where user_id=subject and status='pending';
 insert into public.supportos_telegram_link_requests(id,user_id,session_id,challenge_hash) values(request_id,subject,sid,digest);
 return jsonb_build_object('status','link_required','linkId',request_id,'send',true);
end $$;

create function public.supportos_tg_link_verify(digest text,tg bigint,username text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare r public.supportos_telegram_link_requests;
begin
 select * into r from public.supportos_telegram_link_requests where challenge_hash=digest for update;
 if not found or tg<=0 then return jsonb_build_object('error','invalid'); end if;
 if r.status<>'pending' then return jsonb_build_object('error','processed'); end if;
 if r.expires_at<=now() or not supportos_private.session_live(r.user_id,r.session_id) then return jsonb_build_object('error','expired'); end if;
 if exists(select 1 from public.supportos_telegram_links where telegram_id=tg) then return jsonb_build_object('error','linked'); end if;
 update public.supportos_telegram_link_requests set telegram_id=tg,telegram_username=left(username,64),verified_at=now(),status='verified',expires_at=now()+interval '7 days' where id=r.id;
 return jsonb_build_object('status','verified');
end $$;

create function public.supportos_tg_link_review(actor uuid,actor_session uuid,request_id uuid,approve boolean) returns boolean
language plpgsql security invoker set search_path='' as $$
declare r public.supportos_telegram_link_requests;
begin
 if public.supportos_tg_login_state(actor,actor_session)->>'status'<>'approved' or not (public.supportos_rbac_context(actor)->'permissions' ? 'users.manage') then raise insufficient_privilege; end if;
 select * into r from public.supportos_telegram_link_requests where id=request_id for update;
 if not found or r.status<>'verified' or r.expires_at<=now() or r.user_id=actor then raise exception 'Invalid link request'; end if;
 if approve then
  insert into public.supportos_telegram_links(user_id,telegram_id,telegram_username,verified_at,approved_by,source) values(r.user_id,r.telegram_id,r.telegram_username,r.verified_at,actor,'admin');
 end if;
 update public.supportos_telegram_link_requests set status=case when approve then 'approved' else 'rejected' end,reviewed_by=actor,reviewed_at=now() where id=r.id;
 return true;
end $$;

-- RLS also enforces 2FA for direct PostgREST requests; app UI/API gates are insufficient.
create function supportos_private.telegram_session_approved() returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(
 select 1 from public.supportos_telegram_login_challenges c
 join auth.sessions s on s.id=c.session_id and s.user_id=c.user_id
 join public.supportos_telegram_links l on l.user_id=c.user_id and l.telegram_id=c.telegram_id
 where c.user_id=auth.uid() and c.session_id::text=auth.jwt()->>'session_id' and c.status='approved'
 and (s.not_after is null or s.not_after>now()));
$$;
revoke all on function supportos_private.telegram_session_approved() from public,anon;
grant execute on function supportos_private.telegram_session_approved() to authenticated,service_role;
do $$ declare t record; begin
 for t in select distinct tablename from pg_policies where schemaname='public' and 'authenticated'=any(roles) loop
  execute format('create policy telegram_2fa_gate on public.%I as restrictive for all to authenticated using ((select supportos_private.telegram_session_approved())) with check ((select supportos_private.telegram_session_approved()))',t.tablename);
 end loop;
end $$;
revoke all on function public.supportos_tg_login_state(uuid,uuid), public.supportos_tg_login_begin(uuid,uuid,uuid,text,text,text,boolean),public.supportos_tg_login_decide(text,bigint,text),public.supportos_tg_login_cancel(uuid,uuid),public.supportos_tg_link_begin(uuid,uuid,uuid,text),public.supportos_tg_link_verify(text,bigint,text),public.supportos_tg_link_review(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.supportos_tg_login_state(uuid,uuid), public.supportos_tg_login_begin(uuid,uuid,uuid,text,text,text,boolean),public.supportos_tg_login_decide(text,bigint,text),public.supportos_tg_login_cancel(uuid,uuid),public.supportos_tg_link_begin(uuid,uuid,uuid,text),public.supportos_tg_link_verify(text,bigint,text),public.supportos_tg_link_review(uuid,uuid,uuid,boolean) to service_role;

-- ===== 20260923194400_telegram_password_confirmation.sql =====
-- Auth owns password hashing and validation. A deferred guard checks the one-use
-- server permit after Auth has updated app_metadata in the same transaction.
create table public.supportos_password_requests (
 id uuid primary key, user_id uuid references auth.users(id) on delete cascade,
 session_id uuid, telegram_id bigint, mode text not null check(mode in ('change','recovery')),
 browser_hash text not null unique, challenge_hash text not null unique,
 ip_hash text not null, identity_hash text not null,
 status text not null default 'pending' check(status in ('pending','approved','rejected','processing','completed')),
 permit_hash text, created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '5 minutes', completed_at timestamptz
);
create index on public.supportos_password_requests(ip_hash,created_at);
create index on public.supportos_password_requests(identity_hash,created_at);
create index on public.supportos_password_requests(user_id,created_at);
alter table public.supportos_password_requests enable row level security;
revoke all on public.supportos_password_requests from public,anon,authenticated;
grant select,insert,update,delete on public.supportos_password_requests to service_role;

create function public.supportos_password_begin(request_id uuid, subject uuid, sid uuid, identity_email text, identity_digest text, ip_digest text, browser_digest text, challenge_digest text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare target uuid; tg bigint;
begin
 perform pg_advisory_xact_lock(hashtextextended('password-ip:'||ip_digest,0));
 perform pg_advisory_xact_lock(hashtextextended('password-identity:'||identity_digest,0));
 if (select count(*) from public.supportos_password_requests where ip_hash=ip_digest and created_at>now()-interval '1 hour')>=10
 or (select count(*) from public.supportos_password_requests where identity_hash=identity_digest and created_at>now()-interval '1 hour')>=5
 or exists(select 1 from public.supportos_password_requests where identity_hash=identity_digest and created_at>now()-interval '1 minute') then
  return jsonb_build_object('error','rate_limit');
 end if;
 if subject is not null then
  if (public.supportos_tg_login_state(subject,sid)->>'status') is distinct from 'approved' then raise exception 'Telegram login required'; end if;
  target:=subject;
 else
  select id into target from public.supportos_users where lower(email)=lower(identity_email) limit 1;
 end if;
 insert into public.supportos_telegram_links(user_id,telegram_id,telegram_username,verified_at,source)
 select id,telegram_id,telegram_username,verified_at,'registration' from public.supportos_telegram_registration where id=target and completed_at is not null on conflict do nothing;
 select telegram_id into tg from public.supportos_telegram_links where user_id=target;
 insert into public.supportos_password_requests(id,user_id,session_id,telegram_id,mode,browser_hash,challenge_hash,ip_hash,identity_hash)
 values(request_id,target,sid,tg,case when subject is null then 'recovery' else 'change' end,browser_digest,challenge_digest,ip_digest,identity_digest);
 return jsonb_build_object('status','pending','expiresAt',now()+interval '5 minutes');
end $$;

create function public.supportos_password_decide(challenge_digest text,tg bigint,approve boolean)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r public.supportos_password_requests;
begin
 select * into r from public.supportos_password_requests where challenge_hash=challenge_digest for update;
 if not found or r.status<>'pending' or r.expires_at<=now() or r.telegram_id is distinct from tg
 or not exists(select 1 from public.supportos_telegram_links where user_id=r.user_id and telegram_id=tg) then return false; end if;
 update public.supportos_password_requests set status=case when approve then 'approved' else 'rejected' end where id=r.id;
 return true;
end $$;

create function public.supportos_password_claim(browser_digest text,permit_digest text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r public.supportos_password_requests;
begin
 select * into r from public.supportos_password_requests where browser_hash=browser_digest for update;
 if not found or r.status<>'approved' or r.expires_at<=now()
 or not exists(select 1 from public.supportos_telegram_links where user_id=r.user_id and telegram_id=r.telegram_id)
 or (r.mode='change' and (public.supportos_tg_login_state(r.user_id,r.session_id)->>'status') is distinct from 'approved') then return jsonb_build_object('error','invalid'); end if;
 update public.supportos_password_requests set status='processing',permit_hash=permit_digest where id=r.id;
 return jsonb_build_object('userId',r.user_id);
end $$;

create function supportos_private.guard_password_change()
returns trigger language plpgsql security definer set search_path='' as $$
declare proof text; r public.supportos_password_requests;
begin
 -- auth.users is not exposed; only the trusted Auth service can write app metadata.
 select raw_app_meta_data->>'supportos_password_permit' into proof from auth.users where id=new.id;
 select * into r from public.supportos_password_requests
 where user_id=new.id and status='processing' and expires_at>now()
 and permit_hash=encode(sha256(convert_to(proof,'UTF8')),'hex') for update;
 if not found or not exists(select 1 from public.supportos_telegram_links where user_id=new.id and telegram_id=r.telegram_id) then
  raise exception 'Password change requires Telegram confirmation' using errcode='42501';
 end if;
 update public.supportos_password_requests set status='completed',completed_at=now(),permit_hash=null where id=r.id;
 update public.supportos_password_requests set status='rejected',permit_hash=null where user_id=new.id and id<>r.id and status in ('pending','approved','processing');
 update auth.users set raw_app_meta_data=raw_app_meta_data-'supportos_password_permit' where id=new.id;
 delete from auth.sessions where user_id=new.id;
 return null;
end $$;
revoke all on function supportos_private.guard_password_change() from public,anon,authenticated,service_role;
create constraint trigger supportos_password_telegram_guard after update of encrypted_password on auth.users
 deferrable initially deferred for each row when (old.encrypted_password is distinct from new.encrypted_password)
 execute function supportos_private.guard_password_change();

revoke all on function public.supportos_password_begin(uuid,uuid,uuid,text,text,text,text,text), public.supportos_password_decide(text,bigint,boolean), public.supportos_password_claim(text,text) from public,anon,authenticated;
grant execute on function public.supportos_password_begin(uuid,uuid,uuid,text,text,text,text,text), public.supportos_password_decide(text,bigint,boolean), public.supportos_password_claim(text,text) to service_role;

-- ===== 20260929070633_server_only_supportos_grants.sql =====
-- SupportOS business content is accessed through authenticated server APIs.
-- The server validates the caller's RBAC permissions before using service_role.
-- Revoke direct Data API privileges from anon/authenticated on the explicitly
-- listed content tables. Preserve RLS and existing policies as defense in depth.
-- Do not add blanket policies. Account, RBAC, Telegram, and monitor tables are
-- outside this allowlist; inspection found no direct anon/authenticated grants.
-- Future business table migrations must explicitly revoke anon/authenticated.
--
-- Exception: authenticated EXECUTE on supportos_access(text) is retained only
-- because existing row-scoped RLS policies call it. Browser code must use /api;
-- the helper evaluates the caller's own app-metadata permissions.

do $$
declare
 table_name text;
 table_oid regclass;
begin
 foreach table_name in array array[
  'supportos_categories',
  'supportos_folders',
  'supportos_binds',
  'supportos_bind_history',
  'supportos_bind_shares',
  'supportos_bind_proposals',
  'supportos_bind_choices',
  'supportos_bind_feedback',
  'supportos_knowledge_gaps',
  'supportos_ai_guidance',
  'supportos_shared_content',
  'supportos_personal_content',
  'supportos_projects',
  'supportos_project_emails',
  'supportos_welcome_bonuses',
  'supportos_welcome_bonus_translations',
  'supportos_bonus_rules',
  'supportos_currency_tables',
  'supportos_currency_rows',
  'supportos_currency_values',
  'supportos_content_revisions',
  'supportos_legacy_bind_mapping_report',
  'supportos_bundled_legacy_migration_report'
 ] loop
  table_oid := to_regclass(format('public.%I', table_name));
  if table_oid is not null then
   if (select relkind from pg_class where oid = table_oid) in ('r', 'p') then
    execute format('alter table public.%I enable row level security', table_name);
   end if;
   execute format(
    'revoke all privileges on table public.%I from public, anon, authenticated',
    table_name
   );
  end if;
 end loop;

 foreach table_name in array array[
  'supportos_knowledge_gaps_id_seq',
  'supportos_currency_tables_id_seq',
  'supportos_currency_rows_id_seq'
 ] loop
  if to_regclass(format('public.%I', table_name)) is not null then
   execute format(
    'revoke all privileges on sequence public.%I from public, anon, authenticated',
    table_name
   );
  end if;
 end loop;
end;
$$;

comment on function public.supportos_access(text) is
 'Authenticated EXECUTE is retained for existing row-scoped RLS policies only. SupportOS browser data access uses authenticated /api routes with server-side RBAC; this helper evaluates the caller''s own app-metadata permissions.';

-- ===== 20261007184859_active_user_sessions.sql =====
-- Auth has no public list-sessions API. Keep the narrow auth.sessions reader
-- outside the exposed schema, callable only with server-verified identity.
-- Do not grant table access or modify Supabase-managed auth objects.
-- Version matches the migration applied to the linked Supabase project.
create schema if not exists supportos_private;
grant usage on schema supportos_private to service_role;

create function supportos_private.list_own_sessions(subject uuid, sid uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if (auth.uid() is not null and auth.uid() <> subject) or not exists (
    select 1 from auth.sessions s
    where s.id = sid and s.user_id = subject
      and (s.not_after is null or s.not_after > now())
  ) then
    return jsonb_build_object('error', 'invalid_session');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'created_at', s.created_at,
    'updated_at', s.updated_at,
    -- GoTrue stores this timestamp without a timezone, explicitly in UTC.
    'refreshed_at', s.refreshed_at at time zone 'UTC',
    'user_agent', nullif(left(s.user_agent, 512), ''),
    'is_current', s.id = sid
  ) order by (s.id = sid) desc,
    greatest(s.updated_at, s.refreshed_at at time zone 'UTC', s.created_at) desc nulls last,
    s.id), '[]'::jsonb) into result
  from auth.sessions s
  where s.user_id = subject and (s.not_after is null or s.not_after > now());

  return jsonb_build_object('sessions', result);
end;
$$;
revoke all on function supportos_private.list_own_sessions(uuid, uuid) from public, anon, authenticated;
grant execute on function supportos_private.list_own_sessions(uuid, uuid) to service_role;

create function public.supportos_list_own_sessions(subject uuid, sid uuid)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select supportos_private.list_own_sessions(subject, sid);
$$;
revoke all on function public.supportos_list_own_sessions(uuid, uuid) from public, anon, authenticated;
grant execute on function public.supportos_list_own_sessions(uuid, uuid) to service_role;

comment on function public.supportos_list_own_sessions(uuid, uuid) is
  'Server-only own-session metadata; subject and sid must come from verified Auth claims. No tokens, IPs or cross-user listing.';

-- ===== 20261007191041_login_security_history.sql =====
-- Append-only security history. No Auth objects are created or altered.
-- Version matches the applied migration in the linked Supabase project.
-- UUIDs deliberately have no cascading FK: history survives session/user removal.
create table public.supportos_login_events (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  session_id uuid,
  event_type text not null check (event_type in ('login_approved','login_rejected','password_changed','sessions_revoked')),
  created_at timestamptz not null default clock_timestamp(),
  ip_hash text check (ip_hash is null or ip_hash ~ '^[a-f0-9]{64}$'),
  browser text check (browser is null or browser in ('Edge','Opera','Firefox','Chrome','Safari')),
  os text check (os is null or os in ('Android','iOS','Windows','macOS','Linux')),
  telegram_result text check (telegram_result is null or telegram_result in ('approved','rejected','not_confirmed')),
  event_ref text not null check (length(event_ref) between 1 and 128),
  unique (event_ref,event_type)
);
create index supportos_login_events_user_cursor_idx on public.supportos_login_events(user_id,id desc);
alter table public.supportos_login_events enable row level security;
revoke all on public.supportos_login_events from public,anon,authenticated,service_role;
grant select,insert on public.supportos_login_events to service_role;
revoke all on sequence public.supportos_login_events_id_seq from public,anon,authenticated,service_role;
grant usage,select on sequence public.supportos_login_events_id_seq to service_role;

create function supportos_private.prevent_login_event_mutation() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  raise exception 'Security history is append-only' using errcode='42501';
end $$;
revoke all on function supportos_private.prevent_login_event_mutation() from public,anon,authenticated,service_role;
create trigger supportos_login_events_no_mutation before update or delete on public.supportos_login_events
for each row execute function supportos_private.prevent_login_event_mutation();
create trigger supportos_login_events_no_truncate before truncate on public.supportos_login_events
for each statement execute function supportos_private.prevent_login_event_mutation();

-- Parse into a fixed vocabulary; never copy raw UA into the journal.
create function supportos_private.security_device(agent text) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select jsonb_build_object('browser',case
    when agent ~ 'Edg(/|A/|iOS/)' then 'Edge' when agent ~ 'OPR/' then 'Opera'
    when agent ~ '(Firefox|FxiOS)/' then 'Firefox' when agent ~ '(Chrome|CriOS)/' then 'Chrome'
    when agent ~ 'Safari/' then 'Safari' end,
    'os',case when agent ~ 'Android' then 'Android' when agent ~ '(iPhone|iPad|iPod)' then 'iOS'
    when agent ~ 'Windows' then 'Windows' when agent ~ '(Macintosh|Mac OS X)' then 'macOS'
    when agent ~ 'Linux' then 'Linux' end);
$$;
revoke all on function supportos_private.security_device(text) from public,anon,authenticated;
grant execute on function supportos_private.security_device(text) to service_role;

alter table public.supportos_telegram_login_challenges add column telegram_result text
check (telegram_result is null or telegram_result in ('approved','rejected','not_confirmed'));
alter table public.supportos_password_requests add column security_browser text;
alter table public.supportos_password_requests add column security_os text;

-- Preserve the old RPC signature/guards; distinguish a real Telegram decision
-- from cancellation/delivery failure, which must not claim Telegram rejected it.
create or replace function public.supportos_tg_login_decide(digest text,tg bigint,decision text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_login_challenges;
begin
  select * into c from public.supportos_telegram_login_challenges where challenge_hash=digest for update;
  if not found or c.telegram_id<>tg or decision not in ('approved','rejected') then return jsonb_build_object('error','invalid'); end if;
  if c.status='expired' or (c.status='pending' and (c.expires_at<=now() or not supportos_private.session_live(c.user_id,c.session_id))) then
    update public.supportos_telegram_login_challenges set status='expired' where id=c.id;
    return jsonb_build_object('error','expired');
  end if;
  if c.status<>'pending' then return jsonb_build_object('error','processed'); end if;
  update public.supportos_telegram_login_challenges set status=decision,telegram_result=decision,
    approved_at=case when decision='approved' then now() end,rejected_at=case when decision='rejected' then now() end where id=c.id;
  return jsonb_build_object('status',decision);
end $$;

create function supportos_private.record_login_decision() returns trigger
language plpgsql security invoker set search_path='' as $$
declare device jsonb;
begin
  if old.status='pending' and new.status in ('approved','rejected') then
    device:=supportos_private.security_device(new.user_agent);
    insert into public.supportos_login_events(user_id,session_id,event_type,ip_hash,browser,os,telegram_result,event_ref)
    values(new.user_id,new.session_id,case when new.status='approved' then 'login_approved' else 'login_rejected' end,
      case when new.ip_hash ~ '^[a-f0-9]{64}$' then new.ip_hash end,device->>'browser',device->>'os',
      coalesce(new.telegram_result,'not_confirmed'),'login:'||new.id)
    on conflict(event_ref,event_type) do nothing;
  end if;
  return null;
end $$;
revoke all on function supportos_private.record_login_decision() from public,anon,authenticated,service_role;
create trigger supportos_login_decision_history after update of status on public.supportos_telegram_login_challenges
for each row when (old.status is distinct from new.status) execute function supportos_private.record_login_decision();

-- An additive overload retains compatibility for existing 8-argument callers.
-- The raw agent is parsed here and not persisted on password requests.
create function public.supportos_password_begin(request_id uuid,subject uuid,sid uuid,identity_email text,
  identity_digest text,ip_digest text,browser_digest text,challenge_digest text,agent text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb; device jsonb;
begin
  -- Unknown IPs share a rate-limit bucket; the placeholder is not journaled.
  result:=public.supportos_password_begin(request_id,subject,sid,identity_email,identity_digest,coalesce(ip_digest,repeat('0',64)),browser_digest,challenge_digest);
  if result ? 'error' then return result; end if;
  device:=supportos_private.security_device(left(agent,512));
  update public.supportos_password_requests set security_browser=device->>'browser',security_os=device->>'os' where id=request_id;
  return result;
end $$;
revoke all on function public.supportos_password_begin(uuid,uuid,uuid,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.supportos_password_begin(uuid,uuid,uuid,text,text,text,text,text,text) to service_role;

-- Completion is made by the existing deferred password guard in the SAME
-- transaction as the Auth password change and deletion of the user's sessions.
-- If that transaction fails, both history events roll back too.
create function supportos_private.record_password_completion() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if old.status='processing' and new.status='completed' and new.user_id is not null then
    insert into public.supportos_login_events(user_id,session_id,event_type,created_at,ip_hash,browser,os,telegram_result,event_ref)
    select new.user_id,new.session_id,event,new.completed_at,
      case when new.ip_hash ~ '^[a-f0-9]{64}$' and new.ip_hash<>repeat('0',64) then new.ip_hash end,new.security_browser,new.security_os,'approved','password:'||new.id
    from unnest(array['password_changed','sessions_revoked']) as events(event)
    on conflict(event_ref,event_type) do nothing;
  end if;
  return null;
end $$;
revoke all on function supportos_private.record_password_completion() from public,anon,authenticated,service_role;
create trigger supportos_password_completion_history after update of status on public.supportos_password_requests
for each row when (old.status is distinct from new.status) execute function supportos_private.record_password_completion();

-- The server calls this only after Auth signOut succeeds, with a verified JWT
-- subject/session. Check actual absence/expiry too; never accept a browser claim.
create function public.supportos_record_session_revoked(subject uuid,sid uuid,ip_digest text,agent text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare device jsonb;
begin
  if subject is null or sid is null or supportos_private.session_live(subject,sid) then
    return jsonb_build_object('error','not_revoked');
  end if;
  device:=supportos_private.security_device(left(agent,512));
  insert into public.supportos_login_events(user_id,session_id,event_type,ip_hash,browser,os,event_ref)
  values(subject,sid,'sessions_revoked',ip_digest,device->>'browser',device->>'os','logout:'||sid)
  on conflict(event_ref,event_type) do nothing;
  perform public.supportos_tg_login_cancel(subject,sid);
  return jsonb_build_object('ok',true);
end $$;
revoke all on function public.supportos_record_session_revoked(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.supportos_record_session_revoked(uuid,uuid,text,text) to service_role;

create function public.supportos_login_history(actor uuid,actor_session uuid,target uuid default null,before_id bigint default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare subject uuid:=coalesce(target,actor); ctx jsonb; result jsonb; cursor text;
begin
  if (public.supportos_tg_login_state(actor,actor_session)->>'status') is distinct from 'approved' then
    return jsonb_build_object('error','invalid_session');
  end if;
  ctx:=public.supportos_rbac_context(actor);
  if (ctx->>'status') is distinct from 'active' or not (
    (subject=actor and coalesce(ctx->'permissions' ? 'work',false)) or coalesce(ctx->'permissions' ? 'users.manage',false)
  ) then return jsonb_build_object('error','forbidden'); end if;
  if before_id is not null and before_id<=0 then return jsonb_build_object('error','invalid_cursor'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id::text,'user_id',e.user_id,'session_id',e.session_id,
    'event_type',e.event_type,'created_at',e.created_at,'ip_hash',e.ip_hash,'browser',e.browser,'os',e.os,
    'telegram_result',e.telegram_result) order by e.id desc),'[]'::jsonb) into result
  from (select * from public.supportos_login_events where user_id=subject and (before_id is null or id<before_id) order by id desc limit 50) e;
  if jsonb_array_length(result)=50 and exists(select 1 from public.supportos_login_events
    where user_id=subject and id<(result->49->>'id')::bigint) then cursor:=result->49->>'id'; end if;
  return jsonb_build_object('events',result,'nextCursor',cursor);
end $$;
revoke all on function public.supportos_login_history(uuid,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.supportos_login_history(uuid,uuid,uuid,bigint) to service_role;

comment on table public.supportos_login_events is 'Append-only SupportOS security events from committed workflows; no raw IP/UA, passwords or tokens. Not an audit of out-of-band Supabase Dashboard actions.';

-- ===== 20261007194247_telegram_critical_confirmation.sql =====
-- Extension of the existing Telegram challenge architecture: same linked identity,
-- bot/webhook and login proof. Login/password challenge functions stay unchanged.
create table public.supportos_telegram_critical_requests (
 id uuid primary key,
 actor_id uuid not null references auth.users(id) on delete cascade,
 session_id uuid not null,
 action text not null check(action in ('sessions.revoke_others','telegram.unlink','telegram.change','user.update','role.save','role.delete','user.create')),
 target text not null check(length(target) between 1 and 320),
 payload_hash text not null check(payload_hash ~ '^[a-f0-9]{64}$'),
 telegram_id bigint not null check(telegram_id>0),
 challenge_hash text not null unique check(challenge_hash ~ '^[a-f0-9]{64}$'),
 permit_hash text not null unique check(permit_hash ~ '^[a-f0-9]{64}$'),
 status text not null default 'pending' check(status in ('pending','approved','rejected','expired','consumed','completed')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '5 minutes',
 decided_at timestamptz,
 consumed_at timestamptz,
 ip_hash text check(ip_hash is null or ip_hash ~ '^[a-f0-9]{64}$'),
 browser text,
 os text
);
create index supportos_critical_actor_created on public.supportos_telegram_critical_requests(actor_id,created_at desc);
create unique index supportos_critical_one_pending on public.supportos_telegram_critical_requests(actor_id,session_id)
 where status in ('pending','approved');
alter table public.supportos_telegram_critical_requests enable row level security;
revoke all on public.supportos_telegram_critical_requests from public,anon,authenticated;
grant select,insert,update on public.supportos_telegram_critical_requests to service_role;

create function supportos_private.critical_target(actor uuid,operation text,payload jsonb) returns text
language sql immutable security invoker set search_path='' as $$
 select case
 when operation in ('sessions.revoke_others','telegram.unlink','telegram.change') then actor::text
 when operation='user.create' then lower(trim(payload->>'email'))
 when operation in ('user.update','role.save','role.delete') then payload->>'id'
 end;
$$;
create function supportos_private.critical_allowed(actor uuid,sid uuid,operation text,target text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare ctx jsonb;
begin
 if (public.supportos_tg_login_state(actor,sid)->>'status') is distinct from 'approved' then return false; end if;
 ctx:=public.supportos_rbac_context(actor);
 if ctx->>'status' is distinct from 'active' then return false; end if;
 if operation in ('sessions.revoke_others','telegram.unlink','telegram.change') then
  return target=actor::text and (ctx->'permissions') ? 'work';
 elsif operation='user.update' then
  return (ctx->'permissions') ? 'users.manage' and target<>actor::text
   and exists(select 1 from public.supportos_users where id::text=target)
   and not exists(select 1 from public.supportos_user_roles where user_id::text=target and role_id='creator');
 elsif operation='user.create' then return (ctx->'permissions') ? 'users.manage';
 elsif operation in ('role.save','role.delete') then
  return (ctx->'permissions') ? 'roles.manage' and target ~ '^[a-z][a-z0-9_]{1,39}$' and target<>'creator'
   and not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=target);
 end if;
 return false;
end $$;
revoke all on function supportos_private.critical_target(uuid,text,jsonb), supportos_private.critical_allowed(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function supportos_private.critical_target(uuid,text,jsonb), supportos_private.critical_allowed(uuid,uuid,text,text) to service_role;

create function public.supportos_critical_begin(actor uuid,sid uuid,operation text,payload jsonb,request_id uuid,
 callback_digest text,permit_digest text,ip_digest text,agent text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare target_id text; linked bigint; device jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('tg-critical:'||actor,0));
 target_id:=supportos_private.critical_target(actor,operation,payload);
 if target_id is null or not coalesce(supportos_private.critical_allowed(actor,sid,operation,target_id),false) then
  return jsonb_build_object('error','forbidden'); end if;
 if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>8192 then return jsonb_build_object('error','invalid'); end if;
 if exists(select 1 from public.supportos_telegram_critical_requests where actor_id=actor and created_at>now()-interval '10 seconds')
 or (select count(*) from public.supportos_telegram_critical_requests where actor_id=actor and created_at>now()-interval '1 hour')>=10
 then return jsonb_build_object('error','rate_limit'); end if;
 select telegram_id into linked from public.supportos_telegram_links where user_id=actor;
 device:=supportos_private.security_device(agent);
 update public.supportos_telegram_critical_requests set status='expired' where actor_id=actor and session_id=sid and status in ('pending','approved');
 insert into public.supportos_telegram_critical_requests(id,actor_id,session_id,action,target,payload_hash,telegram_id,challenge_hash,permit_hash,ip_hash,browser,os)
 values(request_id,actor,sid,operation,target_id,encode(sha256(convert_to(payload::text,'UTF8')),'hex'),linked,callback_digest,permit_digest,ip_digest,device->>'browser',device->>'os');
 return jsonb_build_object('id',request_id,'status','pending','expiresAt',now()+interval '5 minutes','telegramId',linked,'target',target_id);
end $$;

create function public.supportos_critical_state(actor uuid,sid uuid,request_id uuid,cancel boolean default false) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_critical_requests;
begin
 select * into c from public.supportos_telegram_critical_requests where id=request_id and actor_id=actor and session_id=sid for update;
 if not found then return jsonb_build_object('error','invalid'); end if;
 if cancel and c.status in ('pending','approved') then
  update public.supportos_telegram_critical_requests set status='rejected',decided_at=now() where id=c.id; c.status:='rejected';
 elsif c.status in ('pending','approved') and (c.expires_at<=now()
  or not coalesce(supportos_private.critical_allowed(actor,sid,c.action,c.target),false)
  or not exists(select 1 from public.supportos_telegram_links where user_id=actor and telegram_id=c.telegram_id)) then
  update public.supportos_telegram_critical_requests set status='expired' where id=c.id; c.status:='expired';
 end if;
 return jsonb_build_object('id',c.id,'status',c.status,'expiresAt',c.expires_at);
end $$;

create function public.supportos_critical_decide(digest text,tg bigint,decision text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_critical_requests; state jsonb;
begin
 select * into c from public.supportos_telegram_critical_requests where challenge_hash=digest for update;
 if not found or c.telegram_id<>tg or decision not in ('approved','rejected') then return jsonb_build_object('error','invalid'); end if;
 state:=public.supportos_critical_state(c.actor_id,c.session_id,c.id);
 if state->>'status'='expired' then return jsonb_build_object('error','expired'); end if;
 if state->>'status'<>'pending' then return jsonb_build_object('error','processed'); end if;
 update public.supportos_telegram_critical_requests set status=decision,decided_at=now() where id=c.id;
 return jsonb_build_object('status',decision);
end $$;

-- Remember an explicit unlink, without erasing the legacy registration archive.
alter table public.supportos_telegram_registration add column telegram_unlinked_at timestamptz;
create function supportos_private.prevent_legacy_relink() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if new.source='registration' and exists(select 1 from public.supportos_telegram_registration where id=new.user_id and telegram_unlinked_at is not null) then return null; end if;
 return new;
end $$;
revoke all on function supportos_private.prevent_legacy_relink() from public,anon,authenticated;
create trigger supportos_no_legacy_relink before insert on public.supportos_telegram_links
 for each row execute function supportos_private.prevent_legacy_relink();

create function public.supportos_critical_execute(actor uuid,sid uuid,operation text,payload jsonb,request_id uuid,permit_digest text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_critical_requests; result jsonb;
begin
 -- Same lock as RBAC: privileges are rechecked and consumption + mutation commit together.
 perform pg_advisory_xact_lock(71532841);
 select * into c from public.supportos_telegram_critical_requests where id=request_id for update;
 if not found or c.actor_id<>actor or c.session_id<>sid or c.action<>operation
  or c.target is distinct from supportos_private.critical_target(actor,operation,payload)
  or c.payload_hash<>encode(sha256(convert_to(payload::text,'UTF8')),'hex') or c.permit_hash is distinct from permit_digest
 then return jsonb_build_object('error','invalid'); end if;
 if c.status in ('consumed','completed') then return jsonb_build_object('error','processed'); end if;
 if c.status<>'approved' then return jsonb_build_object('error','not_approved'); end if;
 if c.expires_at<=now() or not coalesce(supportos_private.critical_allowed(actor,sid,operation,c.target),false)
 or not exists(select 1 from public.supportos_telegram_links where user_id=actor and telegram_id=c.telegram_id)
 then update public.supportos_telegram_critical_requests set status='expired' where id=c.id; return jsonb_build_object('error','expired'); end if;
 update public.supportos_telegram_critical_requests set status='consumed',consumed_at=now() where id=c.id;
 if operation in ('user.update','role.save','role.delete') then
  result:=public.supportos_rbac_change(actor,operation,payload);
  update public.supportos_telegram_critical_requests set status='completed' where id=c.id;
  return result;
 elsif operation in ('telegram.unlink','telegram.change') then
  perform pg_advisory_xact_lock(hashtextextended('tg-login:'||actor,0));
  update public.supportos_telegram_registration set telegram_unlinked_at=now() where id=actor;
  delete from public.supportos_telegram_links where user_id=actor and telegram_id=c.telegram_id;
  update public.supportos_telegram_login_challenges set status='rejected',rejected_at=now() where user_id=actor and status in ('pending','approved');
  update public.supportos_telegram_link_requests set status='rejected',reviewed_at=now() where user_id=actor and status in ('pending','verified');
  update public.supportos_telegram_critical_requests set status='expired' where actor_id=actor and status in ('pending','approved');
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id)
   values(actor,(select email from public.supportos_users where id=actor),operation,actor::text);
  update public.supportos_telegram_critical_requests set status='completed' where id=c.id;
 end if;
 -- External Auth API operations use a consumed permit: failures cannot replay it.
 return jsonb_build_object('ok',true);
end $$;

-- Narrow private reader, no new direct service/browser grants on auth.sessions.
create function supportos_private.other_sessions_exist(subject uuid,sid uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.sessions where user_id=subject and id<>sid and (not_after is null or not_after>now()));
$$;
revoke all on function supportos_private.other_sessions_exist(uuid,uuid) from public,anon,authenticated;
grant execute on function supportos_private.other_sessions_exist(uuid,uuid) to service_role;
create function public.supportos_critical_sessions_completed(actor uuid,sid uuid,request_id uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_critical_requests;
begin
 select * into c from public.supportos_telegram_critical_requests where id=request_id and actor_id=actor and session_id=sid for update;
 if not found or c.action<>'sessions.revoke_others' or c.status<>'consumed'
 or not supportos_private.session_live(actor,sid) or supportos_private.other_sessions_exist(actor,sid)
 then return jsonb_build_object('error','not_completed'); end if;
 insert into public.supportos_login_events(user_id,session_id,event_type,event_ref,ip_hash,browser,os,telegram_result)
 values(actor,sid,'sessions_revoked','critical:'||c.id,c.ip_hash,c.browser,c.os,'approved') on conflict do nothing;
 update public.supportos_telegram_critical_requests set status='completed' where id=c.id;
 return jsonb_build_object('ok',true);
end $$;

revoke all on function public.supportos_critical_begin(uuid,uuid,text,jsonb,uuid,text,text,text,text),
 public.supportos_critical_state(uuid,uuid,uuid,boolean),public.supportos_critical_decide(text,bigint,text),
 public.supportos_critical_execute(uuid,uuid,text,jsonb,uuid,text),public.supportos_critical_sessions_completed(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.supportos_critical_begin(uuid,uuid,text,jsonb,uuid,text,text,text,text),
 public.supportos_critical_state(uuid,uuid,uuid,boolean),public.supportos_critical_decide(text,bigint,text),
 public.supportos_critical_execute(uuid,uuid,text,jsonb,uuid,text),public.supportos_critical_sessions_completed(uuid,uuid,uuid) to service_role;
comment on table public.supportos_telegram_critical_requests is 'Critical confirmations using the existing SupportOS Telegram bot/webhook. Payload and callback/browser credentials are stored only as hashes.';

-- ===== 20261007203642_critical_security_access_audit.sql =====
-- Reuse the access journal. No new audit table, no managed auth DDL or backfill.
alter table public.supportos_access_audit add column event_ref text;
create unique index supportos_access_audit_event_ref_idx on public.supportos_access_audit(event_ref) where event_ref is not null;
create index supportos_access_audit_target_idx on public.supportos_access_audit(target_id,id desc);
alter table public.supportos_telegram_critical_requests add column audit_other_session_count bigint check(audit_other_session_count>=0);
alter table public.supportos_password_requests add column audit_session_count bigint check(audit_session_count>=0);

-- Counts only: neither Auth session rows nor credentials leave this private reader.
create function supportos_private.audit_session_count(subject uuid,except_sid uuid default null) returns bigint
language sql stable security definer set search_path='' as $$
 select count(*) from auth.sessions where user_id=subject and (except_sid is null or id<>except_sid) and (not_after is null or not_after>now());
$$;
revoke all on function supportos_private.audit_session_count(uuid,uuid) from public,anon,authenticated;
grant execute on function supportos_private.audit_session_count(uuid,uuid) to service_role;

create function supportos_private.capture_security_audit_count() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if tg_table_name='supportos_telegram_critical_requests' then
  if old.status='approved' and new.status='consumed' and new.action='sessions.revoke_others' then
   new.audit_other_session_count:=supportos_private.audit_session_count(new.actor_id,new.session_id);
   -- Persist intent before crossing the external Auth API boundary. This is
   -- NOT a success event; completion below verifies the actual DB state.
   insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data,event_ref)
   values(new.actor_id,(select email from public.supportos_users where id=new.actor_id),'sessions.revoke_others.requested',new.actor_id::text,
    jsonb_build_object('other_sessions',new.audit_other_session_count,'current_session_id',new.session_id),
    jsonb_build_object('phase','auth_pending'),'critical-request:'||new.id);
  end if;
 elsif old.status='processing' and new.status='completed' then
  -- The existing deferred password guard deletes these sessions in this same transaction.
  new.audit_session_count:=supportos_private.audit_session_count(new.user_id);
 end if;
 return new;
end $$;
revoke all on function supportos_private.capture_security_audit_count() from public,anon,authenticated,service_role;
create trigger supportos_critical_audit_count before update of status on public.supportos_telegram_critical_requests
 for each row execute function supportos_private.capture_security_audit_count();
create trigger supportos_password_audit_count before update of status on public.supportos_password_requests
 for each row execute function supportos_private.capture_security_audit_count();

create function public.supportos_request_logout_audit(subject uuid,sid uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
begin
 if subject is null or sid is null then return jsonb_build_object('error','invalid_session'); end if;
 if supportos_private.session_live(subject,sid) then
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data,event_ref)
  values(subject,(select email from public.supportos_users where id=subject),'session.logout.requested',subject::text,
   jsonb_build_object('session_id',sid,'active',true),jsonb_build_object('phase','auth_pending'),'logout-request:'||sid)
  on conflict do nothing;
 end if;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.supportos_request_logout_audit(uuid,uuid) from public,anon,authenticated;
grant execute on function public.supportos_request_logout_audit(uuid,uuid) to service_role;

-- An allowlist, not a blacklist. Free-form names/descriptions and raw Auth objects
-- must not become a way to persist a pasted password, token or secret in RBAC audit.
create function supportos_private.access_snapshot(value jsonb) returns jsonb
language plpgsql immutable security invoker set search_path='' as $$
declare result jsonb;
begin
 if value is null or value='null'::jsonb then return null; end if;
 select coalesce(jsonb_object_agg(key,item),'{}'::jsonb) into result from jsonb_each(value) e(key,item)
 where (key in ('version') and jsonb_typeof(item)='number')
 or (key='status' and item #>> '{}' in ('active','pending','disabled'))
 or (key='is_system' and jsonb_typeof(item)='boolean')
 or (key='id' and item #>> '{}' ~ '^[a-z][a-z0-9_]{1,39}$');
 if jsonb_typeof(value->'roles')='array' then
  result:=result||jsonb_build_object('roles',coalesce((select jsonb_agg(id order by id) from
   (select distinct coalesce(item->>'id',item #>> '{}') id from jsonb_array_elements(value->'roles') e(item)) r
   where id ~ '^[a-z][a-z0-9_]{1,39}$'),'[]'::jsonb));
 end if;
 if jsonb_typeof(value->'permissions')='array' then
  result:=result||jsonb_build_object('permissions',coalesce((select jsonb_agg(id order by id) from
   (select distinct item #>> '{}' id from jsonb_array_elements(value->'permissions') e(item)) p
   where id ~ '^[a-z][a-z0-9_.]{0,79}$'),'[]'::jsonb));
 end if;
 return result;
end $$;
revoke all on function supportos_private.access_snapshot(jsonb) from public,anon,authenticated;
grant execute on function supportos_private.access_snapshot(jsonb) to service_role;

create function supportos_private.safe_access_audit() returns trigger
language plpgsql security invoker set search_path='' as $$
declare before_value jsonb:=new.before_data; after_value jsonb:=new.after_data; request_id uuid;
begin
 if new.action in ('user.update','role.save','role.delete') then
  new.before_data:=supportos_private.access_snapshot(before_value);
  new.after_data:=supportos_private.access_snapshot(after_value);
  if new.action='user.update' then
   new.after_data:=new.after_data||jsonb_build_object('display_name_changed',before_value->'display_name' is distinct from after_value->'display_name');
  elsif new.action='role.save' then
   new.after_data:=new.after_data||jsonb_build_object('name_changed',before_value->'name' is distinct from after_value->'name',
    'description_changed',before_value->'description' is distinct from after_value->'description');
  end if;
 elsif new.action in ('telegram.unlink','telegram.change') then
  select id into request_id from public.supportos_telegram_critical_requests
   where actor_id=new.actor_id and target=new.target_id and action=new.action and status='consumed' order by consumed_at desc limit 1;
  if request_id is null then raise exception 'Missing critical confirmation audit context'; end if;
  new.event_ref:='critical:'||request_id;
  new.before_data:=jsonb_build_object('linked',true);
  new.after_data:=jsonb_build_object('linked',false);
 end if;
 return new;
end $$;
revoke all on function supportos_private.safe_access_audit() from public,anon,authenticated,service_role;
create trigger supportos_safe_access_audit before insert on public.supportos_access_audit
 for each row execute function supportos_private.safe_access_audit();

-- Existing durable security completions are the source. INSERT ... ON CONFLICT
-- in their original RPCs fires this trigger once; failed/replayed permits do not.
create function supportos_private.audit_security_completion() returns trigger
language plpgsql security invoker set search_path='' as $$
declare operation text; before_value jsonb; after_value jsonb;
 c public.supportos_telegram_critical_requests; p public.supportos_password_requests;
begin
 if new.event_ref like 'password:%' and new.event_type in ('password_changed','sessions_revoked') then
  select * into p from public.supportos_password_requests where 'password:'||id=new.event_ref and user_id=new.user_id and status='completed';
  if not found then raise exception 'Missing password completion audit context'; end if;
  if new.event_type='password_changed' then
   operation:='password.'||p.mode;
   before_value:=jsonb_build_object('confirmation_status','processing');
   after_value:=jsonb_build_object('confirmation_status','completed');
  else
   operation:='sessions.revoke_all';
   before_value:=jsonb_build_object('active_sessions',p.audit_session_count);
   after_value:=jsonb_build_object('active_sessions',0);
  end if;
 elsif new.event_ref like 'critical:%' and new.event_type='sessions_revoked' then
  select * into c from public.supportos_telegram_critical_requests where 'critical:'||id=new.event_ref and actor_id=new.user_id and session_id=new.session_id and status='consumed' and action='sessions.revoke_others';
  if not found then raise exception 'Missing session completion audit context'; end if;
  operation:=c.action;
  before_value:=jsonb_build_object('other_sessions',c.audit_other_session_count,'current_session_id',c.session_id);
  after_value:=jsonb_build_object('other_sessions',supportos_private.audit_session_count(c.actor_id,c.session_id),
   'current_session_id',c.session_id,'current_session_preserved',supportos_private.session_live(c.actor_id,c.session_id));
 elsif new.event_type='sessions_revoked' and new.event_ref='logout:'||new.session_id then
  operation:='session.logout';
  -- A retry may arrive after logout: the old active state is not known here.
  before_value:=jsonb_build_object('session_id',new.session_id);
  after_value:=jsonb_build_object('session_id',new.session_id,'active',false);
 else return null;
 end if;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data,created_at,event_ref)
 values(new.user_id,(select email from public.supportos_users where id=new.user_id),operation,new.user_id::text,
  before_value,after_value,new.created_at,'security-event:'||new.id);
 return null;
end $$;
revoke all on function supportos_private.audit_security_completion() from public,anon,authenticated,service_role;
create trigger supportos_security_completion_audit after insert on public.supportos_login_events
 for each row execute function supportos_private.audit_security_completion();

create function supportos_private.audit_telegram_link_review() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if old.status='verified' and new.status in ('approved','rejected') and new.reviewed_by is not null then
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data,created_at,event_ref)
  values(new.reviewed_by,(select email from public.supportos_users where id=new.reviewed_by),
   case when new.status='approved' then 'telegram.link.approve' else 'telegram.link.reject' end,new.user_id::text,
   jsonb_build_object('request_status',old.status,'linked',case when new.status='approved' then false else exists(select 1 from public.supportos_telegram_links where user_id=new.user_id) end),
   jsonb_build_object('request_status',new.status,'linked',exists(select 1 from public.supportos_telegram_links where user_id=new.user_id)),
   new.reviewed_at,'telegram-review:'||new.id);
 end if;
 return null;
end $$;
revoke all on function supportos_private.audit_telegram_link_review() from public,anon,authenticated,service_role;
create trigger supportos_telegram_link_review_audit after update of status on public.supportos_telegram_link_requests
 for each row execute function supportos_private.audit_telegram_link_review();

-- The existing Auth identity-sync trigger inserts this public profile. Audit
-- creation in that SAME Auth transaction, even if subsequent role assignment
-- fails. App metadata is server-controlled; never trust raw_user_meta_data.
create function supportos_private.audit_account_creation() returns trigger
language plpgsql security definer set search_path='' as $$
declare marker text; registration text; c public.supportos_telegram_critical_requests; actor uuid; reference text;
begin
 select raw_app_meta_data->>'supportos_creation_request',raw_app_meta_data->>'telegram_registration'
  into marker,registration from auth.users where id=new.id;
 if marker is not null then
  select * into c from public.supportos_telegram_critical_requests
   where id::text=marker and action='user.create' and target=lower(trim(new.email)) and status='consumed' and expires_at>now() for update;
  if not found or not coalesce(supportos_private.critical_allowed(c.actor_id,c.session_id,c.action,c.target),false) then
   raise exception 'Missing account creation audit context' using errcode='42501';
  end if;
  actor:=c.actor_id; reference:='critical:'||c.id;
  update public.supportos_telegram_critical_requests set status='completed' where id=c.id;
 elsif registration=new.id::text and exists(select 1 from public.supportos_telegram_registration where id=new.id and verified_at is not null and completed_at is null and expires_at>now()) then
  actor:=new.id; reference:='registration:'||new.id;
 else
  -- Auth Dashboard/third-party administration has no verified SupportOS actor.
  -- It remains in Supabase Auth audit logs; never invent an actor here.
  return null;
 end if;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data,event_ref)
 values(actor,(select email from public.supportos_users where id=actor),'user.create',new.id::text,null,
  jsonb_build_object('id',new.id,'status',new.status,'version',new.version),reference);
 return null;
end $$;
revoke all on function supportos_private.audit_account_creation() from public,anon,authenticated,service_role;
create trigger supportos_account_creation_audit after insert on public.supportos_users
 for each row execute function supportos_private.audit_account_creation();

create function supportos_private.reject_access_audit_mutation() returns trigger
language plpgsql security invoker set search_path='' as $$
begin raise exception 'Access audit is append-only' using errcode='42501'; end $$;
revoke all on function supportos_private.reject_access_audit_mutation() from public,anon,authenticated,service_role;
create trigger supportos_access_audit_immutable before update or delete on public.supportos_access_audit
 for each row execute function supportos_private.reject_access_audit_mutation();
create trigger supportos_access_audit_no_truncate before truncate on public.supportos_access_audit
 for each statement execute function supportos_private.reject_access_audit_mutation();
revoke all on public.supportos_access_audit from public,anon,authenticated,service_role;
grant select,insert on public.supportos_access_audit to service_role;
comment on table public.supportos_access_audit is 'Append-only SupportOS access/Admin/security audit. Safe snapshots only; no credentials. Read via authorized Accounts API.';

-- ===== 20261007204222_audit_registration_claim_completion.sql =====
-- A registration claim already checked expiry. Auth can finish after that
-- deadline; audit the actual committed creation, not an invented fresh login.
-- Keep the already applied audit migration and the registration flow intact.
create or replace function supportos_private.audit_account_creation() returns trigger
language plpgsql security definer set search_path='' as $$
declare marker text; registration text; c public.supportos_telegram_critical_requests; actor uuid; reference text;
begin
 select raw_app_meta_data->>'supportos_creation_request',raw_app_meta_data->>'telegram_registration'
  into marker,registration from auth.users where id=new.id;
 if marker is not null then
  select * into c from public.supportos_telegram_critical_requests
   where id::text=marker and action='user.create' and target=lower(trim(new.email)) and status='consumed' and expires_at>now() for update;
  if not found or not coalesce(supportos_private.critical_allowed(c.actor_id,c.session_id,c.action,c.target),false) then
   raise exception 'Missing account creation audit context' using errcode='42501';
  end if;
  actor:=c.actor_id; reference:='critical:'||c.id;
  update public.supportos_telegram_critical_requests set status='completed' where id=c.id;
 elsif registration=new.id::text then
  if not exists(select 1 from public.supportos_telegram_registration where id=new.id and verified_at is not null and claimed_at is not null and completed_at is null) then
   raise exception 'Missing registration creation audit context' using errcode='42501';
  end if;
  actor:=new.id; reference:='registration:'||new.id;
 else
  -- No verified SupportOS actor for external Auth administration.
  return null;
 end if;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data,event_ref)
 values(actor,(select email from public.supportos_users where id=actor),'user.create',new.id::text,null,
  jsonb_build_object('id',new.id,'status',new.status,'version',new.version),reference);
 return null;
end $$;
revoke all on function supportos_private.audit_account_creation() from public,anon,authenticated,service_role;

-- ===== 20261007205438_restrict_access_helper_execute.sql =====
-- No browser/server runtime RPC caller. Only legacy authenticated RLS policies
-- reference this helper, on business tables already closed to browser roles.
-- Keep the helper body, policies, RBAC assignments and server API unchanged.
-- Abort on grant drift rather than silently breaking an actual RLS caller.
do $$
declare caller record;
begin
 for caller in
  select distinct p.polrelid from pg_depend d join pg_policy p on p.oid=d.objid
  where d.classid='pg_policy'::regclass and d.refclassid='pg_proc'::regclass
   and d.refobjid='public.supportos_access(text)'::regprocedure
 loop
  if exists(select 1 from (values('anon'),('authenticated')) roles(name)
   where has_table_privilege(roles.name,caller.polrelid,'SELECT,INSERT,UPDATE,DELETE')
    or has_any_column_privilege(roles.name,caller.polrelid,'SELECT,INSERT,UPDATE')) then
   raise exception 'supportos_access dependent table % has browser grants; review its RLS callers before revoking EXECUTE',caller.polrelid::regclass
    using errcode='42501';
  end if;
 end loop;
end $$;

revoke execute on function public.supportos_access(text) from public,anon,authenticated;
grant execute on function public.supportos_access(text) to service_role;
comment on function public.supportos_access(text) is
 'Legacy service-only compatibility helper using current database RBAC for auth.uid(), not JWT metadata. No direct browser RPC. Legacy RLS callers remain on server-only tables; browser EXECUTE is intentionally revoked.';

-- ===== 20261007210927_harden_all_supportos_relation_grants.sql =====
-- React -> authenticated /api -> server RBAC -> Supabase. No browser table exceptions.
-- Extend the former fixed allowlist to every existing public.supportos_* relation,
-- its public partitions/inheritance children and owned sequences (regardless of name).
-- Keep server ACLs, existing policies, function bodies and all business data unchanged.
-- New table migrations must still explicitly REVOKE: default privileges cannot
-- be scoped to a name prefix, so this migration does not change unrelated defaults.
do $$
declare
 business_relations oid[];
 relation record;
 columns_sql text;
 table_privileges text := 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER';
begin
 if current_setting('server_version_num')::integer>=170000 then
  table_privileges := table_privileges||',MAINTAIN';
 end if;
 with recursive business(oid) as (
  select c.oid from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and starts_with(c.relname,'supportos_')
   and c.relkind in ('r','p','v','m','f')
  union
  select child.oid from business parent join pg_inherits i on i.inhparent=parent.oid
   join pg_class child on child.oid=i.inhrelid
   join pg_namespace n on n.oid=child.relnamespace where n.nspname='public'
 ) select coalesce(array_agg(oid),'{}'::oid[]) into business_relations from business;

 for relation in
  select c.oid,c.relkind,n.nspname,c.relname from pg_class c
   join pg_namespace n on n.oid=c.relnamespace
  where c.oid=any(business_relations) order by c.oid
 loop
  if relation.relkind in ('r','p') then
   execute format('alter table %I.%I enable row level security',relation.nspname,relation.relname);
  end if;
  execute format('revoke all privileges on table %I.%I from public,anon,authenticated',relation.nspname,relation.relname);
  -- Table REVOKE does not remove independent column-level grants.
  select string_agg(quote_ident(a.attname),',' order by a.attnum) into columns_sql
   from pg_attribute a where a.attrelid=relation.oid and a.attnum>0 and not a.attisdropped;
  if columns_sql is not null then
   execute format('revoke all privileges (%s) on table %I.%I from public,anon,authenticated',columns_sql,relation.nspname,relation.relname);
  end if;
  -- Fail closed on inherited grants/ownership instead of silently leaving access.
  if has_table_privilege('anon',relation.oid,table_privileges)
   or has_table_privilege('authenticated',relation.oid,table_privileges)
   or has_any_column_privilege('anon',relation.oid,'SELECT,INSERT,UPDATE,REFERENCES')
   or has_any_column_privilege('authenticated',relation.oid,'SELECT,INSERT,UPDATE,REFERENCES') then
   raise exception 'Browser grants remain on %.%; review role inheritance/ownership',relation.nspname,relation.relname using errcode='42501';
  end if;
 end loop;

 for relation in
  select c.oid,n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where c.relkind='S' and (
   (n.nspname='public' and starts_with(c.relname,'supportos_')) or exists (
    select 1 from pg_depend d where d.classid='pg_class'::regclass and d.objid=c.oid
     and d.refclassid='pg_class'::regclass and d.refobjid=any(business_relations)
     and d.deptype in ('a','i')
   )
  ) order by c.oid
 loop
  execute format('revoke all privileges on sequence %I.%I from public,anon,authenticated',relation.nspname,relation.relname);
  if has_sequence_privilege('anon',relation.oid,'USAGE,SELECT,UPDATE')
   or has_sequence_privilege('authenticated',relation.oid,'USAGE,SELECT,UPDATE') then
   raise exception 'Browser grants remain on sequence %.%; review role inheritance/ownership',relation.nspname,relation.relname using errcode='42501';
  end if;
 end loop;
end $$;

-- ===== 20261008070104_useful_business_fk_indexes.sql =====
-- Workload audit: docs/foreign-key-index-audit.md.
-- Add only missing leading-key indexes with a real branch/signal query or
-- cascading FK use. No index drops, data mutations, grants or policy changes.
-- The two updated_by FKs intentionally remain unindexed: singleton AI guidance
-- and three read-only legacy documents are looked up exclusively by their PKs.
-- Apply transactionally; fail promptly instead of waiting behind busy writers.
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- PK(user_id, source_id) serves user choices, not a source-only FK cascade.
create index if not exists supportos_bind_choices_source_idx
 on public.supportos_bind_choices using btree (source_id);

-- /api/binds?action=my-feedback filters user_id; PK(bind_id,user_id) cannot
-- supply a leading user key. Also covers auth.users ON DELETE CASCADE.
create index if not exists supportos_bind_feedback_user_idx
 on public.supportos_bind_feedback using btree (user_id);

-- /api/binds?action=proposal-results: author equality + resolved_at DESC LIMIT 50.
-- A full index covers the author FK across ALL statuses, unlike the existing
-- source-first partial unique index for pending proposals (which is retained).
create index if not exists supportos_bind_proposals_author_resolved_idx
 on public.supportos_bind_proposals using btree (author_id, resolved_at desc);

-- Branch RPC outgoing shares: WHERE owner_id=actor, JOIN recipient user.
create index if not exists supportos_bind_shares_owner_idx
 on public.supportos_bind_shares using btree (owner_id);

-- Branch RPC joins the original bind via source_id; parent bind deletion must
-- find source shares across all owners/recipients. Existing keys lead elsewhere.
create index if not exists supportos_bind_shares_source_idx
 on public.supportos_bind_shares using btree (source_id);

-- ===== 20261008105546_normalized_support_content.sql =====
-- Normalized SupportOS reference data. Data migration is intentionally separate.
create table public.supportos_projects (
 id text primary key check (length(trim(id)) > 0),
 name text not null check (length(trim(name)) > 0),
 slug text not null check (length(trim(slug)) > 0),
 sheet_id text,
 source_url text,
 source_hash text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);

create unique index supportos_projects_slug_unique
on public.supportos_projects (lower(slug));

create table public.supportos_project_emails (
 id text primary key check (length(trim(id)) > 0),
 project_id text not null references public.supportos_projects(id) on delete cascade,
 type text not null check (length(trim(type)) > 0),
 email text not null check (length(trim(email)) > 0),
 note text,
 sort_order integer not null default 0 check (sort_order >= 0),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);

create index supportos_project_emails_project_idx
on public.supportos_project_emails (project_id, sort_order, id);

create table public.supportos_welcome_bonuses (
 id text primary key check (length(trim(id)) > 0),
 project_id text not null references public.supportos_projects(id) on delete cascade,
 name text not null check (length(trim(name)) > 0),
 min_deposit_amount numeric check (min_deposit_amount >= 0),
 min_deposit_currency text,
 sort_order integer not null default 0 check (sort_order >= 0),
 valid_until date,
 review_due date,
 checked_at timestamptz,
 responsible text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);

create index supportos_welcome_bonuses_project_idx
on public.supportos_welcome_bonuses (project_id, sort_order, id);

create index supportos_welcome_bonuses_review_idx
on public.supportos_welcome_bonuses (review_due)
where review_due is not null;

create table public.supportos_welcome_bonus_translations (
 welcome_bonus_id text not null references public.supportos_welcome_bonuses(id) on delete cascade,
 language text not null check (length(trim(language)) between 2 and 16),
 content text not null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key (welcome_bonus_id, language)
);

create table public.supportos_currency_tables (
 id bigint generated always as identity primary key,
 name text not null check (length(trim(name)) > 0),
 sort_order integer not null default 0 check (sort_order >= 0),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);

create unique index supportos_currency_tables_name_unique
on public.supportos_currency_tables (lower(name));

create table public.supportos_bonus_rules (
 id text primary key check (length(trim(id)) > 0),
 project_id text not null references public.supportos_projects(id) on delete cascade,
 currency_table_id bigint references public.supportos_currency_tables(id) on delete set null,
 group_name text not null default '',
 welcome_wager text not null default '',
 welcome_max_win text not null default '',
 no_deposit text not null default '',
 retention_wager text not null default '',
 retention_max_win text not null default '',
 events text not null default '',
 map text not null default '',
 note text not null default '',
 sort_order integer not null default 0 check (sort_order >= 0),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);

create index supportos_bonus_rules_project_idx
on public.supportos_bonus_rules (project_id, sort_order, id);

create index supportos_bonus_rules_currency_table_idx
on public.supportos_bonus_rules (currency_table_id)
where currency_table_id is not null;

create table public.supportos_currency_rows (
 id bigint generated always as identity primary key,
 currency_table_id bigint not null references public.supportos_currency_tables(id) on delete cascade,
 base text not null check (length(trim(base)) > 0),
 base_amount numeric check (base_amount >= 0),
 sort_order integer not null default 0 check (sort_order >= 0),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);

create index supportos_currency_rows_table_idx
on public.supportos_currency_rows (currency_table_id, sort_order, id);

create table public.supportos_currency_values (
 currency_row_id bigint not null references public.supportos_currency_rows(id) on delete cascade,
 currency_code text not null check (length(trim(currency_code)) between 3 and 16),
 value_text text not null check (length(trim(value_text)) > 0),
 amount numeric check (amount >= 0),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key (currency_row_id, currency_code)
);

create index supportos_currency_values_code_idx
on public.supportos_currency_values (currency_code, currency_row_id);

alter table public.supportos_projects enable row level security;
alter table public.supportos_project_emails enable row level security;
alter table public.supportos_welcome_bonuses enable row level security;
alter table public.supportos_welcome_bonus_translations enable row level security;
alter table public.supportos_bonus_rules enable row level security;
alter table public.supportos_currency_tables enable row level security;
alter table public.supportos_currency_rows enable row level security;
alter table public.supportos_currency_values enable row level security;

revoke all on table
 public.supportos_projects,
 public.supportos_project_emails,
 public.supportos_welcome_bonuses,
 public.supportos_welcome_bonus_translations,
 public.supportos_bonus_rules,
 public.supportos_currency_tables,
 public.supportos_currency_rows,
 public.supportos_currency_values
from public, anon, authenticated;

grant select, insert, update, delete on table
 public.supportos_projects,
 public.supportos_project_emails,
 public.supportos_welcome_bonuses,
 public.supportos_welcome_bonus_translations,
 public.supportos_bonus_rules,
 public.supportos_currency_tables,
 public.supportos_currency_rows,
 public.supportos_currency_values
to service_role;

revoke all on sequence
 public.supportos_currency_tables_id_seq,
 public.supportos_currency_rows_id_seq
from public, anon, authenticated;

grant usage, select on sequence
 public.supportos_currency_tables_id_seq,
 public.supportos_currency_rows_id_seq
to service_role;

-- ===== 20261008105550_backfill_normalized_support_content.sql =====
-- Backfill normalized reference tables from the published shared-content rows.
-- The legacy supportos_shared_content documents remain unchanged.
do $$
declare
 before_counts jsonb;
 source_counts jsonb;
 after_counts jsonb;
begin
 select jsonb_build_object(
  'projects', (select count(*) from public.supportos_projects),
  'project_emails', (select count(*) from public.supportos_project_emails),
  'welcome_bonuses', (select count(*) from public.supportos_welcome_bonuses),
  'welcome_bonus_translations', (select count(*) from public.supportos_welcome_bonus_translations),
  'bonus_rules', (select count(*) from public.supportos_bonus_rules),
  'currency_tables', (select count(*) from public.supportos_currency_tables),
  'currency_rows', (select count(*) from public.supportos_currency_rows),
  'currency_values', (select count(*) from public.supportos_currency_values)
 ) into before_counts;

 with
 email_documents as (
  select item
  from public.supportos_shared_content source
  cross join lateral jsonb_array_elements(source.data) item
  where source.id = 'emails'
 ),
 email_addresses as (
  select address
  from email_documents document
  cross join lateral jsonb_array_elements(
   case
    when jsonb_typeof(document.item->'emails') = 'array' then document.item->'emails'
    else jsonb_build_array(
     jsonb_build_object('type', 'Support', 'email', document.item->>'supportEmail'),
     jsonb_build_object('type', 'KYC', 'email', document.item->>'kycEmail'),
     jsonb_build_object('type', 'VIP', 'email', document.item->>'vipEmail')
    )
   end
  ) address
  where nullif(trim(address->>'email'), '') is not null
 ),
 bonus_projects as (
  select project
  from public.supportos_shared_content source
  cross join lateral jsonb_array_elements(source.data) project
  where source.id = 'bonuses'
 ),
 bonuses as (
  select bonus
  from bonus_projects project
  cross join lateral jsonb_array_elements(coalesce(project.project->'bonuses', '[]'::jsonb)) bonus
 ),
 translations as (
  select translation
  from bonuses bonus
  cross join lateral jsonb_array_elements(
   case
    when jsonb_typeof(bonus.bonus->'translations') = 'array' then bonus.bonus->'translations'
    else '[]'::jsonb
   end
  ) translation
  where length(trim(translation->>'language')) between 2 and 16
  union all
  select jsonb_build_object('language', 'ru', 'content', bonus.bonus->>'content')
  from bonuses bonus
  where nullif(bonus.bonus->>'content', '') is not null
   and not exists (
    select 1
    from jsonb_array_elements(
     case
      when jsonb_typeof(bonus.bonus->'translations') = 'array' then bonus.bonus->'translations'
      else '[]'::jsonb
     end
    ) translation
    where length(trim(translation->>'language')) between 2 and 16
   )
 ),
 bonus_tool_documents as (
  select document
  from public.supportos_shared_content source
  cross join lateral jsonb_array_elements(source.data) document
  where source.id = 'bonus-tools'
 ),
 rules as (
  select rule
  from bonus_tool_documents document
  cross join lateral jsonb_array_elements(coalesce(document.document->'rules', '[]'::jsonb)) rule
 ),
 currency_tables as (
  select currency_table
  from bonus_tool_documents document
  cross join lateral jsonb_array_elements(coalesce(document.document->'currencyTables', '[]'::jsonb)) currency_table
 ),
 currency_rows as (
  select currency_row
  from currency_tables currency_table
  cross join lateral jsonb_array_elements(coalesce(currency_table.currency_table->'rows', '[]'::jsonb)) currency_row
 ),
 currency_values as (
  select value
  from currency_rows currency_row
  cross join lateral jsonb_each_text(coalesce(currency_row.currency_row->'values', '{}'::jsonb)) value
 )
 select jsonb_build_object(
  'email_projects', (select count(*) from email_documents),
  'project_emails', (select count(*) from email_addresses),
  'bonus_projects', (select count(*) from bonus_projects),
  'welcome_bonuses', (select count(*) from bonuses),
  'welcome_bonus_translations', (select count(*) from translations),
  'bonus_rules', (select count(*) from rules),
  'currency_tables', (select count(*) from currency_tables),
  'currency_rows', (select count(*) from currency_rows),
  'currency_values', (select count(*) from currency_values)
 ) into source_counts;

 with raw_candidates as (
  select
   item->>'id' as id,
   trim(item->>'projectName') as name,
   coalesce(
    nullif(trim(item->>'slug'), ''),
    nullif(trim(both '-' from regexp_replace(lower(trim(item->>'projectName')), '[^a-z0-9]+', '-', 'g')), ''),
    'project-' || md5(lower(trim(item->>'projectName')))
   ) as slug,
   item->>'sourceHash' as source_hash,
   coalesce(nullif(item->>'updatedAt', '')::timestamptz, source.updated_at) as updated_at,
   position
  from public.supportos_shared_content source
  cross join lateral jsonb_array_elements(source.data) with ordinality records(item, position)
  where source.id = 'emails'
   and nullif(trim(item->>'id'), '') is not null
   and nullif(trim(item->>'projectName'), '') is not null
 ),
 candidates as (
  select distinct on (lower(slug)) *
  from raw_candidates
  order by lower(slug), position
 )
 insert into public.supportos_projects (id, name, slug, source_hash, created_at, updated_at)
 select id, name, slug, source_hash, updated_at, updated_at
 from candidates
 on conflict (lower(slug)) do update set
  name = excluded.name,
  source_hash = coalesce(excluded.source_hash, public.supportos_projects.source_hash),
  updated_at = excluded.updated_at;

 with raw_candidates as (
  select
   project->>'id' as id,
   trim(project->>'name') as name,
   coalesce(
    nullif(trim(project->>'slug'), ''),
    nullif(trim(both '-' from regexp_replace(lower(trim(project->>'name')), '[^a-z0-9]+', '-', 'g')), ''),
    'project-' || md5(lower(trim(project->>'name')))
   ) as slug,
   project->>'sheetId' as sheet_id,
   project->>'sourceUrl' as source_url,
   project->>'sourceHash' as source_hash,
   coalesce(nullif(project->>'updatedAt', '')::timestamptz, source.updated_at) as updated_at,
   position
  from public.supportos_shared_content source
  cross join lateral jsonb_array_elements(source.data) with ordinality projects(project, position)
  where source.id = 'bonuses'
   and nullif(trim(project->>'id'), '') is not null
   and nullif(trim(project->>'name'), '') is not null
 ),
 candidates as (
  select distinct on (lower(slug)) *
  from raw_candidates
  order by lower(slug), position
 )
 insert into public.supportos_projects (id, name, slug, sheet_id, source_url, source_hash, created_at, updated_at)
 select id, name, slug, sheet_id, source_url, source_hash, updated_at, updated_at
 from candidates
 on conflict (lower(slug)) do update set
  name = excluded.name,
  sheet_id = coalesce(excluded.sheet_id, public.supportos_projects.sheet_id),
  source_url = coalesce(excluded.source_url, public.supportos_projects.source_url),
  source_hash = coalesce(excluded.source_hash, public.supportos_projects.source_hash),
  updated_at = excluded.updated_at;

 with raw_candidates as (
  select
   'bonus-rule-project-' || md5(lower(trim(rule->>'site'))) as id,
   trim(rule->>'site') as name,
   coalesce(
    nullif(trim(both '-' from regexp_replace(lower(trim(rule->>'site')), '[^a-z0-9]+', '-', 'g')), ''),
    'project-' || md5(lower(trim(rule->>'site')))
   ) as slug,
   document->>'sourceUrl' as source_url,
   source.updated_at,
   position
  from public.supportos_shared_content source
  cross join lateral jsonb_array_elements(source.data) documents(document)
  cross join lateral jsonb_array_elements(coalesce(document->'rules', '[]'::jsonb)) with ordinality rules(rule, position)
  where source.id = 'bonus-tools'
   and nullif(trim(rule->>'site'), '') is not null
 ),
 candidates as (
  select distinct on (lower(slug)) *
  from raw_candidates
  order by lower(slug), position
 )
 insert into public.supportos_projects (id, name, slug, source_url, created_at, updated_at)
 select id, name, slug, source_url, updated_at, updated_at
 from candidates
 on conflict (lower(slug)) do update set
  source_url = coalesce(public.supportos_projects.source_url, excluded.source_url),
  updated_at = greatest(public.supportos_projects.updated_at, excluded.updated_at);

 with email_documents as (
  select item, source.updated_at as source_updated_at
  from public.supportos_shared_content source
  cross join lateral jsonb_array_elements(source.data) item
  where source.id = 'emails'
 ),
 expanded as (
  select
   document.item,
   document.source_updated_at,
   address,
   position,
   coalesce(
    nullif(trim(document.item->>'slug'), ''),
    nullif(trim(both '-' from regexp_replace(lower(trim(document.item->>'projectName')), '[^a-z0-9]+', '-', 'g')), ''),
    'project-' || md5(lower(trim(document.item->>'projectName')))
   ) as project_slug
  from email_documents document
  cross join lateral jsonb_array_elements(
   case
    when jsonb_typeof(document.item->'emails') = 'array' then document.item->'emails'
    else jsonb_build_array(
     jsonb_build_object('type', 'Support', 'email', document.item->>'supportEmail'),
     jsonb_build_object('type', 'KYC', 'email', document.item->>'kycEmail'),
     jsonb_build_object('type', 'VIP', 'email', document.item->>'vipEmail')
    )
   end
  ) with ordinality addresses(address, position)
  where nullif(trim(address->>'email'), '') is not null
 ),
 candidates as (
  select distinct on (id)
   coalesce(
    nullif(expanded.address->>'id', ''),
    expanded.item->>'id' || ':' || expanded.position::text
   ) as id,
   project.id as project_id,
   trim(expanded.address->>'type') as type,
   lower(trim(expanded.address->>'email')) as email,
   nullif(expanded.address->>'note', '') as note,
   expanded.position::integer - 1 as sort_order,
   coalesce(nullif(expanded.item->>'updatedAt', '')::timestamptz, expanded.source_updated_at) as updated_at
  from expanded
  join public.supportos_projects project on lower(project.slug) = lower(expanded.project_slug)
  where nullif(trim(expanded.address->>'type'), '') is not null
  order by id, expanded.position
 )
 insert into public.supportos_project_emails (id, project_id, type, email, note, sort_order, created_at, updated_at)
 select id, project_id, type, email, note, sort_order, updated_at, updated_at
 from candidates
 on conflict (id) do update set
  project_id = excluded.project_id,
  type = excluded.type,
  email = excluded.email,
  note = excluded.note,
  sort_order = excluded.sort_order,
  updated_at = excluded.updated_at;

 with expanded as (
  select
   project,
   bonus,
   bonus_position,
   source.updated_at as source_updated_at,
   coalesce(
    nullif(trim(project->>'slug'), ''),
    nullif(trim(both '-' from regexp_replace(lower(trim(project->>'name')), '[^a-z0-9]+', '-', 'g')), ''),
    'project-' || md5(lower(trim(project->>'name')))
   ) as project_slug
  from public.supportos_shared_content source
  cross join lateral jsonb_array_elements(source.data) projects(project)
  cross join lateral jsonb_array_elements(coalesce(project->'bonuses', '[]'::jsonb)) with ordinality bonuses(bonus, bonus_position)
  where source.id = 'bonuses'
 ),
 candidates as (
  select distinct on (bonus->>'id')
   bonus->>'id' as id,
   normalized_project.id as project_id,
   trim(bonus->>'name') as name,
   nullif(bonus->>'minDepositAmount', '')::numeric as min_deposit_amount,
   nullif(trim(bonus->>'minDepositCurrency'), '') as min_deposit_currency,
   greatest(0, coalesce(nullif(bonus->>'order', '')::integer, bonus_position::integer - 1)) as sort_order,
   nullif(bonus->>'validUntil', '')::date as valid_until,
   nullif(bonus->>'reviewDue', '')::date as review_due,
   nullif(bonus->>'checkedAt', '')::timestamptz as checked_at,
   nullif(trim(bonus->>'responsible'), '') as responsible,
   coalesce(nullif(project->>'updatedAt', '')::timestamptz, source_updated_at) as updated_at
  from expanded
  join public.supportos_projects normalized_project on lower(normalized_project.slug) = lower(expanded.project_slug)
  where nullif(trim(bonus->>'id'), '') is not null
   and nullif(trim(bonus->>'name'), '') is not null
  order by bonus->>'id', bonus_position
 )
 insert into public.supportos_welcome_bonuses (
  id, project_id, name, min_deposit_amount, min_deposit_currency, sort_order,
  valid_until, review_due, checked_at, responsible, created_at, updated_at
 )
 select
  id, project_id, name, min_deposit_amount, min_deposit_currency, sort_order,
  valid_until, review_due, checked_at, responsible, updated_at, updated_at
 from candidates
 on conflict (id) do update set
  project_id = excluded.project_id,
  name = excluded.name,
  min_deposit_amount = excluded.min_deposit_amount,
  min_deposit_currency = excluded.min_deposit_currency,
  sort_order = excluded.sort_order,
  valid_until = excluded.valid_until,
  review_due = excluded.review_due,
  checked_at = excluded.checked_at,
  responsible = excluded.responsible,
  updated_at = excluded.updated_at;

 with bonuses as (
  select bonus, source.updated_at as source_updated_at
  from public.supportos_shared_content source
  cross join lateral jsonb_array_elements(source.data) project
  cross join lateral jsonb_array_elements(coalesce(project->'bonuses', '[]'::jsonb)) bonus
  where source.id = 'bonuses'
 ),
 explicit_translations as (
  select
   bonus->>'id' as welcome_bonus_id,
   lower(trim(translation->>'language')) as language,
   translation->>'content' as content,
   coalesce(nullif(translation->>'updatedAt', '')::timestamptz, source_updated_at) as updated_at,
   position
  from bonuses
  cross join lateral jsonb_array_elements(
   case
    when jsonb_typeof(bonus->'translations') = 'array' then bonus->'translations'
    else '[]'::jsonb
   end
  ) with ordinality translations(translation, position)
  where length(trim(translation->>'language')) between 2 and 16
 ),
 fallback_translations as (
  select
   bonus->>'id' as welcome_bonus_id,
   'ru' as language,
   bonus->>'content' as content,
   source_updated_at as updated_at,
   1::bigint as position
  from bonuses
  where nullif(bonus->>'content', '') is not null
   and not exists (
    select 1
    from jsonb_array_elements(
     case
      when jsonb_typeof(bonus->'translations') = 'array' then bonus->'translations'
      else '[]'::jsonb
     end
    ) translation
    where length(trim(translation->>'language')) between 2 and 16
   )
 ),
 candidates as (
  select distinct on (welcome_bonus_id, language)
   welcome_bonus_id, language, content, updated_at
  from (
   select * from explicit_translations
   union all
   select * from fallback_translations
  ) combined
  where exists (
   select 1 from public.supportos_welcome_bonuses bonus where bonus.id = combined.welcome_bonus_id
  )
  order by welcome_bonus_id, language, position
 )
 insert into public.supportos_welcome_bonus_translations (
  welcome_bonus_id, language, content, created_at, updated_at
 )
 select welcome_bonus_id, language, content, updated_at, updated_at
 from candidates
 on conflict (welcome_bonus_id, language) do update set
  content = excluded.content,
  updated_at = excluded.updated_at;

 with candidates as (
  select distinct on (lower(trim(currency_table->>'name')))
   trim(currency_table->>'name') as name,
   position::integer - 1 as sort_order,
   source.updated_at
  from public.supportos_shared_content source
  cross join lateral jsonb_array_elements(source.data) documents(document)
  cross join lateral jsonb_array_elements(coalesce(document->'currencyTables', '[]'::jsonb)) with ordinality tables(currency_table, position)
  where source.id = 'bonus-tools'
   and nullif(trim(currency_table->>'name'), '') is not null
  order by lower(trim(currency_table->>'name')), position
 )
 insert into public.supportos_currency_tables (name, sort_order, created_at, updated_at)
 select name, sort_order, updated_at, updated_at
 from candidates
 on conflict (lower(name)) do update set
  sort_order = excluded.sort_order,
  updated_at = excluded.updated_at;

 with candidates as (
  select
   normalized_table.id as currency_table_id,
   currency_row->>'base' as base,
   nullif(currency_row->>'baseAmount', '')::numeric as base_amount,
   row_position::integer - 1 as sort_order,
   source.updated_at
  from public.supportos_shared_content source
  cross join lateral jsonb_array_elements(source.data) documents(document)
  cross join lateral jsonb_array_elements(coalesce(document->'currencyTables', '[]'::jsonb)) tables(currency_table)
  cross join lateral jsonb_array_elements(coalesce(currency_table->'rows', '[]'::jsonb)) with ordinality rows(currency_row, row_position)
  join public.supportos_currency_tables normalized_table on lower(normalized_table.name) = lower(trim(currency_table->>'name'))
  where source.id = 'bonus-tools'
   and nullif(trim(currency_row->>'base'), '') is not null
 )
 insert into public.supportos_currency_rows (
  currency_table_id, base, base_amount, sort_order, created_at, updated_at
 )
 select currency_table_id, base, base_amount, sort_order, updated_at, updated_at
 from candidates candidate
 where not exists (
  select 1
  from public.supportos_currency_rows existing
  where existing.currency_table_id = candidate.currency_table_id
   and existing.sort_order = candidate.sort_order
 );

 with source_values as (
  select
   normalized_table.id as currency_table_id,
   row_position::integer - 1 as row_position,
   upper(trim(value.key)) as currency_code,
   trim(value.value) as value_text,
   source.updated_at
  from public.supportos_shared_content source
  cross join lateral jsonb_array_elements(source.data) documents(document)
  cross join lateral jsonb_array_elements(coalesce(document->'currencyTables', '[]'::jsonb)) tables(currency_table)
  cross join lateral jsonb_array_elements(coalesce(currency_table->'rows', '[]'::jsonb)) with ordinality rows(currency_row, row_position)
  cross join lateral jsonb_each_text(coalesce(currency_row->'values', '{}'::jsonb)) value
  join public.supportos_currency_tables normalized_table on lower(normalized_table.name) = lower(trim(currency_table->>'name'))
  where source.id = 'bonus-tools'
   and length(trim(value.key)) between 3 and 16
   and nullif(trim(value.value), '') is not null
 ),
 candidates as (
  select distinct on (normalized_row.id, source_value.currency_code)
   normalized_row.id as currency_row_id,
   source_value.currency_code,
   source_value.value_text,
   nullif(replace(substring(source_value.value_text from '[0-9]+[.,]?[0-9]*'), ',', '.'), '')::numeric as amount,
   source_value.updated_at
  from source_values source_value
  cross join lateral (
   select row.id
   from public.supportos_currency_rows row
   where row.currency_table_id = source_value.currency_table_id
    and row.sort_order = source_value.row_position
   order by row.id
   limit 1
  ) normalized_row
  order by normalized_row.id, source_value.currency_code
 )
 insert into public.supportos_currency_values (
  currency_row_id, currency_code, value_text, amount, created_at, updated_at
 )
 select currency_row_id, currency_code, value_text, amount, updated_at, updated_at
 from candidates
 on conflict (currency_row_id, currency_code) do update set
  value_text = excluded.value_text,
  amount = excluded.amount,
  updated_at = excluded.updated_at;

 with rules as (
  select rule, position, source.updated_at
  from public.supportos_shared_content source
  cross join lateral jsonb_array_elements(source.data) documents(document)
  cross join lateral jsonb_array_elements(coalesce(document->'rules', '[]'::jsonb)) with ordinality rules(rule, position)
  where source.id = 'bonus-tools'
 ),
 candidates as (
  select distinct on (rule->>'id')
   rule->>'id' as id,
   normalized_project.id as project_id,
   coalesce(rule->>'group', '') as group_name,
   coalesce(rule->>'welcomeWager', '') as welcome_wager,
   coalesce(rule->>'welcomeMaxWin', '') as welcome_max_win,
   coalesce(rule->>'noDeposit', '') as no_deposit,
   coalesce(rule->>'retentionWager', '') as retention_wager,
   coalesce(rule->>'retentionMaxWin', '') as retention_max_win,
   coalesce(rule->>'events', '') as events,
   coalesce(rule->>'map', '') as map,
   coalesce(rule->>'note', '') as note,
   position::integer - 1 as sort_order,
   rules.updated_at
  from rules
  cross join lateral (
   select project.id
   from public.supportos_projects project
   where lower(trim(project.name)) = lower(trim(rule->>'site'))
    or lower(project.slug) = coalesce(
     nullif(trim(both '-' from regexp_replace(lower(trim(rule->>'site')), '[^a-z0-9]+', '-', 'g')), ''),
     'project-' || md5(lower(trim(rule->>'site')))
    )
   order by case when lower(trim(project.name)) = lower(trim(rule->>'site')) then 0 else 1 end, project.id
   limit 1
  ) normalized_project
  where nullif(trim(rule->>'id'), '') is not null
  order by rule->>'id', position
 )
 insert into public.supportos_bonus_rules (
  id, project_id, group_name, welcome_wager, welcome_max_win, no_deposit,
  retention_wager, retention_max_win, events, map, note, sort_order,
  created_at, updated_at
 )
 select
  id, project_id, group_name, welcome_wager, welcome_max_win, no_deposit,
  retention_wager, retention_max_win, events, map, note, sort_order,
  updated_at, updated_at
 from candidates
 on conflict (id) do update set
  project_id = excluded.project_id,
  group_name = excluded.group_name,
  welcome_wager = excluded.welcome_wager,
  welcome_max_win = excluded.welcome_max_win,
  no_deposit = excluded.no_deposit,
  retention_wager = excluded.retention_wager,
  retention_max_win = excluded.retention_max_win,
  events = excluded.events,
  map = excluded.map,
  note = excluded.note,
  sort_order = excluded.sort_order,
  updated_at = excluded.updated_at;

 select jsonb_build_object(
  'projects', (select count(*) from public.supportos_projects),
  'project_emails', (select count(*) from public.supportos_project_emails),
  'welcome_bonuses', (select count(*) from public.supportos_welcome_bonuses),
  'welcome_bonus_translations', (select count(*) from public.supportos_welcome_bonus_translations),
  'bonus_rules', (select count(*) from public.supportos_bonus_rules),
  'currency_tables', (select count(*) from public.supportos_currency_tables),
  'currency_rows', (select count(*) from public.supportos_currency_rows),
  'currency_values', (select count(*) from public.supportos_currency_values)
 ) into after_counts;

 raise notice 'supportos normalized backfill counts: before=%, source=%, after=%',
  before_counts, source_counts, after_counts;
end $$;

-- ===== 20261008105611_map_legacy_knowledge_structure.sql =====
-- Map the legacy knowledge structure onto existing shared database binds.
-- The embedded payload contains structure plus one-way normalized identifiers only.
-- It never inserts legacy binds or removes database-only binds.
create table if not exists public.supportos_legacy_bind_mapping_report (
 report_key text primary key,
 run_id text not null,
 side text not null check (side in ('legacy', 'database')),
 legacy_bind_id text,
 database_bind_id text,
 status text not null check (status in ('matched', 'ambiguous', 'unmatched', 'db_only')),
 candidate_count integer not null default 0 check (candidate_count >= 0),
 candidate_ids jsonb not null default '[]'::jsonb,
 best_score bigint,
 target_category_id text,
 target_folder_id text,
 changed boolean not null default false,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);

create index if not exists supportos_legacy_bind_mapping_report_run_status_idx
on public.supportos_legacy_bind_mapping_report (run_id, status, side);

alter table public.supportos_legacy_bind_mapping_report enable row level security;

revoke all on table public.supportos_legacy_bind_mapping_report
from public, anon, authenticated;

grant select, insert, update on table public.supportos_legacy_bind_mapping_report
to service_role;

create or replace function pg_temp.supportos_normalize_legacy_text(value text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $function$
 select lower(regexp_replace(trim(coalesce(value, '')), '[[:space:]]+', ' ', 'g'));
$function$;

do $migration$
declare
 legacy_data constant jsonb := $supportos_legacy_knowledge${"c":[{"i":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","n":"Приветствие","k":null,"x":"#10B981","o":2},{"i":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","n":"Бонусы","k":null,"x":"#3B82F6","o":3},{"i":"category-3778f950-5c85-466e-9cbc-d3d49ca6f950","n":"Выводы","k":null,"x":"#F59E0B","o":4},{"i":"category-76f93b88-296a-43d9-ba14-3dc762416b0c","n":"Закрытие","k":null,"x":"#EF4444","o":9},{"i":"category-89c7873b-667d-4312-af47-22fd41cb3782","n":"AutoKYC","k":null,"x":"#FFFF00","o":5},{"i":"category-36b7f946-5326-43f2-a62b-eba98409c329","n":"Депозит","k":null,"x":"#EC4899","o":7},{"i":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","n":"Полезное","k":null,"x":"#8B5CF6","o":6},{"i":"category-8ea2eb93-d97b-487b-8e3d-8484212ecd34","n":"Sport","k":null,"x":"#1ab1dd","o":8},{"i":"category-07464f26-55ef-40f2-ba35-43a87cdc14db","n":"Деш бинд","k":null,"x":"#FFFFFF","o":1}],"f":[{"i":"folder-0d7a2ca1-7d81-4c6e-98c7-5ccd8f45705f","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","p":null,"n":"Скриншот бездеп","k":null,"x":"#3B82F6","o":1},{"i":"folder-89b3b041-92a3-4816-be40-d604c8ccecd6","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","p":null,"n":"Регистрация","k":null,"x":"#3B82F6","o":2},{"i":"folder-be432ee6-1cbb-4153-9b16-dca7264aaace","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","p":null,"n":"Бонус зачислен","k":null,"x":"#3B82F6","o":3},{"i":"folder-887fe7d2-1089-408f-8c75-dd9db9f16595","c":null,"p":null,"n":"Вывод","k":null,"x":null,"o":1},{"i":"folder-f8b3e56a-cb90-4f26-bd93-cdce9d008b3b","c":null,"p":null,"n":"к","k":null,"x":null,"o":2},{"i":"folder-e2a70069-9395-4531-8819-56317a9f0bf6","c":null,"p":null,"n":"3","k":null,"x":null,"o":3},{"i":"folder-a8ddb304-4397-4487-b537-0cd65330a25e","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","p":null,"n":"Бездеп не сформирован","k":null,"x":"#3B82F6","o":4},{"i":"folder-0355c749-6dc0-4804-a699-b2a9fa047f2d","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","p":null,"n":"Дубль","k":null,"x":"#8B5CF6","o":1},{"i":"folder-1d588708-adfd-4a0a-b0ce-8fa5a12f81c9","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","p":null,"n":"Бонус = пройти вериф","k":null,"x":"#3B82F6","o":5},{"i":"folder-b115f7eb-9930-4f54-a5bf-21d07a8fa188","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","p":null,"n":"Все еще проверяю","k":null,"x":"#10B981","o":1},{"i":"folder-dfa899db-a6eb-445f-90eb-d6f6766ede48","c":"category-3778f950-5c85-466e-9cbc-d3d49ca6f950","p":null,"n":"Документы KYC","k":null,"x":"#F59E0B","o":1},{"i":"folder-0b79001a-490b-4374-8fca-696664887ab5","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","p":null,"n":"Cashback","k":null,"x":"#8B5CF6","o":2},{"i":"folder-26e04506-18ba-43ac-96d7-f8152d9fba5d","c":"category-07464f26-55ef-40f2-ba35-43a87cdc14db","p":null,"n":"Бонусы","k":null,"x":"#FFFFFF","o":1},{"i":"folder-f096d86f-12b2-421e-a9c8-d6f9c0d27d97","c":"category-07464f26-55ef-40f2-ba35-43a87cdc14db","p":null,"n":"ВИП","k":null,"x":"#FFFFFF","o":2},{"i":"folder-c57ec306-3997-44bd-9b36-78f647d6dffb","c":"category-07464f26-55ef-40f2-ba35-43a87cdc14db","p":null,"n":"Почты","k":null,"x":"#FFFFFF","o":3},{"i":"folder-5cb6d499-2f1d-44f6-80ea-4a2fedce1353","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","p":null,"n":"Проверяю","k":null,"x":"#10B981","o":2},{"i":"folder-154b5a75-b5c7-4b0c-9014-fd0ab6944396","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","p":null,"n":"Есть вопросы?","k":null,"x":"#10B981","o":3},{"i":"folder-c1c4699a-676d-438f-b797-b434534e6cfd","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","p":null,"n":"Общее","k":null,"x":"#8B5CF6","o":3},{"i":"folder-0b5cca6e-3314-4355-b662-66f032b4ffdd","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","p":null,"n":"ВИП","k":null,"x":"#3B82F6","o":6}],"b":[{"i":"bind-d0539abd-2d9f-459e-8d51-bd280d5e0795","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","f":null,"x":[["p","cbcee4f4a4e9d1e2e2df2e046aad98a0"],["c","fc4d9a1bc101f25435e13243aa5a0fce"],["t","a0d5118d820391fed3143981ef9883bc"],["p","2d451ddd681666741522dc3427262e21"],["c","916d4bfd96e1410d22897e2b6013c97c"],["t","ec42d6441c935ab0ef6fdfff185d7f74"],["p","9cef0364473bcea161de5445d1fcb334"],["c","b02a4898a01d7be246ca2a35a25ba9d4"],["t","c4d898f6e0734cc2c6fa5c540d04e6c7"],["p","0db8601ee68306a339416e11e6ba80ec"],["c","3c87614582a6ea15d2b92de3f9edeb44"],["t","eb629efb5ae7d7e0f030f6170e09bbe7"],["p","514d072c3f9a4bbdc2b6641d47b8af0e"],["c","9a2dc6f0aaca06254f4c714dfd853628"],["t","582288d784bfd1b83986ece8df04d016"]]},{"i":"bind-a1368aeb-5ff4-4d4c-9bd5-d0e229eb3c7e","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","f":null,"x":[["p","dbf4c596ed9ab3069da411e5e475429a"],["c","7e43c9749c6504dc40c408bbe04bd7f7"],["t","dd7e664bf864153b927e71cace20ca3e"],["p","c951b82937ba45c7256fd0cbaedd4a7e"],["c","454ae878d986ccb3d1f112162e31e9d8"],["t","1a7c0a8b8ba166ab87160528e55c67a0"],["p","536f315f13214d555fd2d9dbc289532c"],["c","4f22d858e535cac6b0e245aa5e56dd7d"],["t","486eae32e99bb4a180baf4a2748d297d"],["p","f689487c20a38dc98d0fe7eb18a09c3a"],["c","71a115de865ebcdfd910b49053945f93"],["t","c1f59c585e38876ece0010776eb7e62f"],["p","46733327a52ece1584c6298095d6f6cd"],["c","bbafa90e386ec8b854620f962aa6ee58"],["t","26902f8d08c99c396e450411c80e93e9"]]},{"i":"bind-ef99d2d4-5cde-4ed0-8fd6-e4e40c3c9d0f","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","f":"folder-5cb6d499-2f1d-44f6-80ea-4a2fedce1353","x":[["p","cf3b5457bdc23b6d266975adc3062259"],["c","a7f65b62163d03df5947388a871ef3f6"],["t","8814fabc9e9d7c309422736bc146924d"],["p","3648c79cf91fc47e7c07bdc2482acd2f"],["c","1dcc221a2dd0d3eec73a9ecaca1ed7e0"],["t","b91ccb82fdd91f38d646167fb2456b4f"],["p","2da0d8a73a0318bc771f94a680d83167"],["c","582ec28661a06af0e45004ac9e326081"],["t","495340b12017b23ad50f5643aba8f7b8"],["p","98bf392cec0094d6568c94cce74c1651"],["c","a810d3933cac0d94a3ac89852df2b722"],["t","c8587197ace8b13644e0daf87864e836"],["p","a857859b1c2d13dc49cff633c5350a57"],["c","27215df04d2adf2241a082d544318b38"],["t","dd78ea0ff14977c8bdc52f41efbcb51b"]]},{"i":"bind-d53795e7-1d3c-43ad-addf-3b5f7a8b9a83","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","f":"folder-154b5a75-b5c7-4b0c-9014-fd0ab6944396","x":[["p","28a28b81cbee7ba9e5f85f7212031a01"],["c","fa560afd5a4403a0b14b30e745fddf42"],["t","a3524ebdf10708c9d01528b7ff1daf54"],["p","6ef2b91d0e3ca54bbdde110de6b6060f"],["c","a6a8b7682d50d9fea159067350bff29d"],["t","c3d8752c4bcc78887ca1c50e3524364c"],["p","372112b10b3d0a5e3eef60f37fb593a3"],["c","e153e860f30cd090dfa309a2b82a0b43"],["t","2b7564de8c36e3f74bca6dc58d78fc24"],["p","d8af0491665ad369e083c7e7c097a707"],["c","00c21b2eaec9c91b39380e33c6f23684"],["t","28017051ae19146c84e369b542778df8"],["p","94acfc79057f19a1d1826c665115ffa5"],["c","0be70923b1730fc9ea5c3c8f1550a26c"],["t","2469efa7e29e15ab3a758f47c13da739"]]},{"i":"bind-57b6d931-0790-46b8-bd1a-9428e64c805d","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","f":"folder-154b5a75-b5c7-4b0c-9014-fd0ab6944396","x":[["p","54bded0d113635a985e94cb9476decbe"],["c","11a3e13ce35327b6c59a1a7f16d4ef20"],["t","3b041a17193fbae5355872fcb0a91572"],["p","aa3588abc08d0b0a7ea67afde77ed42d"],["c","e1f3b9370b77f6915a5d743410bf6614"],["t","ace7375476e7eabb80ec1eef649de4d8"],["p","57a218bb539d857a17795c2423a5c0a6"],["c","b8a42edc60fd2d5c12c2848f8b7ac898"],["t","fcb4912fb227160c459dedd0182fe83c"],["p","be49ee2c7bec8868b5772acf923fedcd"],["c","c9092e7bdc5a35738e53c0260d400460"],["t","afae500aa65b849fcc076fc2f71e01d8"],["p","72f160b93abea3178e2661ba5ca7f1cd"],["c","2b1b576d84ae8b481082b578eb51bb91"],["t","7f0664df23b8ca804f5cdbfdd1509dfe"]]},{"i":"bind-074b25c3-9196-457e-9a5d-0c0115880fb6","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","f":null,"x":[["p","fdc965b1af72c164ef30903e7434d5e6"],["c","e2c3c54a48813e2c3868edade9ba5eab"],["t","ccb813779cd60003886f5d342a4169d3"],["p","b646338114cbcadbdddd9fc7bebef036"],["c","627d479f135f96f54d59cc7c0893dae2"],["t","533b38b3953a6f284b5ba70d6157efa4"],["p","24ba21c46f136f5ba138d8bd5e9b83aa"],["c","aa5223ead39324ef5c8ca57e00fe6d75"],["t","4785d892bc39c998bc568c7a7a5225f0"],["p","f179473473204e9c9d571890756f7985"],["c","50ddf04e5c5bda8ae787a0d9922d8b7d"],["t","a33f05d81f78b3c596f58a503900aff3"],["p","98e751489d792869742eaffb08b78e80"],["c","976b7ecdaa49bbc7404ca2576a40ff29"],["t","b0951ce1189ba617805b614e91c40422"]]},{"i":"bind-6f3418c8-b10b-4d52-8d80-af1b2c8b20cf","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-0d7a2ca1-7d81-4c6e-98c7-5ccd8f45705f","x":[["p","fa1c094806e556f731a3645c7cd5b69c"],["c","c30a7a2454b76030de0c8bd836cfa317"],["t","8ba1ffcc9e07d10acff7736f5b02c010"],["p","5952939abfcff7df1a7fbe341d40b1c1"],["c","397e5bfea2d92b37368081cadfa1acba"],["t","5a9ce9f5800433961ec3da00b8242b62"],["p","3c550e68359a5112925feb670eb69bdf"],["c","69cc34873d84a5797dad95c77a72ca86"],["t","93e465f87774db3d87a673661e8d1636"],["p","10cbdd789fcec1e31edbc0b98210d656"],["c","3b74cc59cde0b8e0efe67e5fe74a770f"],["t","138aed6a31eb7fa34436e90539cc1963"],["p","c393146028f2db5a033c690bbee7c9e6"],["c","90a5a66ea310a4df9f0453ea774849bb"],["t","0fc4aca7d7ae18c2ba59dcd670850e2c"]]},{"i":"bind-0753f492-2075-4352-a59f-c5d400c23b52","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-0d7a2ca1-7d81-4c6e-98c7-5ccd8f45705f","x":[["p","4de91d5cf948083f05c914c3c4d97a54"],["c","d13830614367821899ae5e67715d3884"],["t","c271d89e37f0607d255742e917938335"],["p","dc9ce2b8d68b23cd41e9621caf3670e7"],["c","297076483f86b73a299e6a7fc8dbbe2f"],["t","4fd4160fdfe58562490c4d4a4a2742d9"],["p","93aa6a2599dae792cbebceb376afac2f"],["c","071ec2991cd199d18751eefa92493840"],["t","ca525b7067bfaeb8e927cb1d8d6500cc"],["p","276728e9b549be334c5c5915c50064a4"],["c","8963d8ff3a749a22324a9e3d60668889"],["t","f68bac85d475eca061b1f9aeb9efb529"],["p","e33dccef10ae99c4614d866fd1b84b9d"],["c","6cb6957649d3a4e8b5936eaf0ad5ff1c"],["t","06aa18c8d0df96fc0230a36ddb91a479"]]},{"i":"bind-55cd06d1-6e14-4088-8835-86aa4fff78b8","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-89b3b041-92a3-4816-be40-d604c8ccecd6","x":[["p","9f0261780518a1d9b27cb5261721a16a"],["c","d0147fbe1303dd5769027e1b0f36b8be"],["t","c5ad4ed5ef120e225e9903586faf9f61"],["p","6d8a6a0038df5e64ddc7c51b162079c9"],["c","75d8cf78dbc6e2a03eee651e9fadd304"],["t","f0cedd2d4ae0a5b4659131d723554442"],["p","5a9456c3d41026aa227ce1a7ecda6a36"],["c","27347fc5522ca6a87533975f0d80ad28"],["t","3021fb1ccfe03c9ef1e1929135e53db0"],["p","5f61244ed9c283693960553d41865e93"],["c","96f4c6f41395fd9be80ba92eb13dcdf4"],["t","7265f4e12afd689e03fa3fca73fbffd7"],["p","b63c423276c1506465c9260514a3b53a"],["c","d90d4e498eb7d88524554362abdc1bc6"],["t","467df9edf49b897c828ed8a32a6de158"]]},{"i":"bind-0e100165-b8ae-4082-bd4b-c8696b43b30e","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-89b3b041-92a3-4816-be40-d604c8ccecd6","x":[["p","4fd8ade8ff93444b2f7e2937e2b541cf"],["c","b23935d1d3d67e7a9081f29f0b202d98"],["t","7863708fad5c35e1edb200a769c41053"],["p","7337c53e2d9a8a181178a18dcc0375b3"],["c","dea207e220e8f185f4075bba689ea8dc"],["t","c2ce39cd6e13572135ad3fb9f0938298"],["p","d73696360998215214e32aee1ed2a344"],["c","dc9f96729ff756056720893c17b86a5f"],["t","c6945dee4ff30c8508c7d7c67501c98d"],["p","9d8b58af7b04ac9d9d9eff3af248c02b"],["c","db9d372679fb28850025f4fa66149821"],["t","d2c4604b22dda0d641d025feb243418e"],["p","cdc7f4fccc5bef2d96dd16098d7047ce"],["c","0780ecd8f35d94deb029bf620a27b1ff"],["t","a21300792726fe98717b3abb2ab44981"]]},{"i":"bind-50622a2b-5cd6-42f5-bbaf-a06aefa47cfd","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-89b3b041-92a3-4816-be40-d604c8ccecd6","x":[["p","76acb91b96fe227250d3f079d753827a"],["c","5651aabd2f446a0b49375d69264e2596"],["t","23e2ccdfb33a6da11d594bb02b97b91f"],["p","aabffcc75b02c3b4448022fd0ae9899d"],["c","7cc7fc6d0b2304d8f0f43a6aa3640f08"],["t","d8041f0c0a5c12b9a40fcf2292126053"],["p","c0a8fecbf8acbbbf341dafc6836f77db"],["c","96a2968fbae7e4817fdff99f2cf8ad6a"],["t","2826c1eb532fd4a00b3065faa528d10e"],["p","60b18e70ba7fc71ca5ff133615279dd3"],["c","4c4650c6217aafd6087111a49e8fdd4b"],["t","c2f3d8d3c869214496c895b0b60ddbad"],["p","bbc4beedd826922b490acca792248383"],["c","bae87094df3fcd1036fa185b9f0b2c9d"],["t","9a158603d68a99098fbefed9116715dc"]]},{"i":"bind-e0de452e-073b-4c05-8294-9be2c78702b0","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-89b3b041-92a3-4816-be40-d604c8ccecd6","x":[["p","dd668bfeb6e9fa3a2c667f762a2e4b94"],["c","40fb201f64bb14962c2889f24901408a"],["t","43f37b275dcb704a8ae87ddbc9cb9711"],["p","6b606ed026386f343315cf8bccb41cb4"],["c","f446557d4970933f468fcbb46ad28ab4"],["t","bc62411c6bff2864ba6e7f040842548a"],["p","a0b0c0163cb5d487ce5711e74cf8dfd5"],["c","421a018409b886a45afda4a6b473817d"],["t","dda63069d8ac0490adb5603eec8c43d3"],["p","4dc5ba3e656034eb23853060439081d7"],["c","517832125132fcfe7bb162517b147b81"],["t","a20e4bbce84711501d82db74475ce458"],["p","208c5d4df0f588dad0ab648dfe980efe"],["c","6bd4902ed4f078d89862b4575578b10c"],["t","1c5069cc5fab4e98841435b0707a5f15"]]},{"i":"bind-7336b803-d325-4047-b055-218ca1c3d5f9","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-89b3b041-92a3-4816-be40-d604c8ccecd6","x":[["p","674e06aefec5cd01a7e1d8e8db06ad45"],["c","9949a0945fe7cb18f0b88cf1612fb9be"],["t","186701cc573403dea0a274cc63d61de7"],["p","a4d9c18a657f8111ff78b577508256c8"],["c","f35a28434e5bfab69b1db010f2125a8b"],["t","9ae26794935f4fca7c7ad4d975b78b99"],["p","a4466e1f29a8dde63026f036ea3f4b7b"],["c","49b291e2e06c6110e02deb6494b2a559"],["t","7f5f1f39391a73a059a48c61241440d2"],["p","7496734c8de1e18784a6df93e5d1300e"],["c","3d0d38194644407cd5c43a3b53c25189"],["t","2185c927bd0b2df95d3ccb3c2e63001f"],["p","3267a581baccfa046324613f248901c8"],["c","e7c7a07cf9e0b71fa3588058f3be45c7"],["t","e91bfb867e6185bd35e6863a41a36853"]]},{"i":"bind-80d82294-f4e5-4d8a-9e2a-eccb19b7ddf7","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-89b3b041-92a3-4816-be40-d604c8ccecd6","x":[["p","06ca6d7a95b62de3aee343872a327720"],["c","e573d4e9c55c08ac88aa11b82b507e03"],["t","5106a4c6cb9427b449dfdbdc1c3e2d15"],["p","8c4f273fdf3c0755fc99f4663211bed3"],["c","a08eac751da697aad7cbaa35d0a77d48"],["t","f565bb7af810c0ae1b61c8880df80683"],["p","ba15873a4dd928d71e514e529e600933"],["c","d26e02c5275528c91fcb639355947086"],["t","7162af4d1c06428ac7cc4ace1c568fd7"],["p","d3dcd6f86bc049e35fda77655b00d684"],["c","c6785c5d3c567fcb3d84ff9a8e08510f"],["t","ebe147f47f0969249f6456f73e2eb959"]]},{"i":"bind-1642aec5-ae7c-4512-8305-e2ab5803dd73","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-89b3b041-92a3-4816-be40-d604c8ccecd6","x":[["p","26ab2c5b643a88e50c845ff08c0a215b"],["c","e82494a512f61c8e805b0a7af323a342"],["t","39393e17107e795030ec6c6af4bbeb6d"],["p","2feb76550582a2363a0aec3c153ac040"],["c","f7f1ba310547b993fef9a406215e8626"],["t","002219de3a71fe156ee1304076eebe17"],["p","dd8967843c362285e7c8df3fb26b0aaa"],["c","981b875655ce533dbc0d91369dcdcf5c"],["t","b93fdbdda8a9d1f0294f2e3a2a8b3a97"],["p","b605c01921818e20e7ae17658518fa37"],["c","92d9278f9e486e29dcf009b27b443e2a"],["t","d29290a3474d8fdbaa716e9743bf99a9"],["p","1072a7d45f12ea5230b991f7cab79e00"],["c","865632841060d9b1b3282d6da8409f22"],["t","a63a634ca7f4a53fa6a672d673401e2c"]]},{"i":"bind-da4e3ce7-aa6b-43ca-946b-df2016ade69d","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-be432ee6-1cbb-4153-9b16-dca7264aaace","x":[["p","f46e532f932ae8732a7664851ee7323d"],["c","2203a0632a1a14901cda061c4ee08d18"],["t","9985793c59f90fcda2c31d0992706295"],["p","a72a9689736546070ab02eb29c788a14"],["c","cf99bb191dd1ddf110584c7b77a4c3e7"],["t","b53e026e1d2bc37b08347a71a4f2071a"],["p","d3cadd2843e21ead473d8258cf279b42"],["c","1725e6b09ac497e83eecad3a9c051583"],["t","ef8dc1b6f4283ab2354f620f4c78d249"],["p","bab98e677e0943137a41fbfbe3f62041"],["c","272267ecefb3a3cca0afdf06f4a84776"],["t","b916d5fc825e633dd111d527ed38bc2a"],["p","2e22c3fb2ab8ab771cef6f24fc06822b"],["c","c7ea033afa995f21b120b858a5e7c971"],["t","cd92777cb209776d6c286ae5b04bdb87"]]},{"i":"bind-57f08996-761e-4571-a1b0-6aa93b35b9e4","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-be432ee6-1cbb-4153-9b16-dca7264aaace","x":[["p","6afcfd52ae93f04777038cade5161b7e"],["c","be946bf9025f385c6182c45556c70140"],["t","a6221d7a51b7708ad40a0fc3345e5b7e"],["p","51ee12acb2f26a95946e12608c870c9f"],["c","ee206de367f1f417653adebea89595cc"],["t","f3e759265560428b28f10ee5ed21a306"],["p","3dd805bae3e98dd81ea63e9fb6bc3667"],["c","fc7f9e4b1362c072b3167cd44e215212"],["t","f7b7068ce65cddc8d8b58010fac2370e"],["p","b2a5ba36fc094ba3970d99f9f22bfa6f"],["c","44a55482b8463f6af9b0ddcaa5e34947"],["t","c30c6d4dcf7a765b3dcfd5e5c703ab78"],["p","5ad6a632f9e02589d140ac0a582ba2c2"],["c","0cc3f1e32ce8c82bd1a18e7388a6c946"],["t","b7c340b12392a7de4ccbebedddf827b4"]]},{"i":"bind-95ae2fdc-645c-49cd-a145-90372d395d9e","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-be432ee6-1cbb-4153-9b16-dca7264aaace","x":[["p","6ef1e782d251188ecb416c8d10f3d26e"],["c","f55d55b3f8e3d22d84d35691701087e1"],["t","cfb8c8cc579cfbcb4d3401210b101a23"],["p","2bb84a14cb41104af52348b2e2c266fb"],["c","8f72ce309b40bef3fd966e333b136ac8"],["t","aa8cb071e8eb4526552309944d1aaca0"],["p","96696b0dd3ae5d5db638a12ab63df663"],["c","40dc1493d168c89a3845d130030001ae"],["t","97909ef9d17982f95808e10493484f83"],["p","81ed386fcf04488a5be1ce712e6de169"],["c","e76f6ae55a82c0d6127490a0d0f34f90"],["t","bfeb83c4c831078374fc893a902d2fa4"],["p","c13c47c92fd513acd7520314ee38f097"],["c","ff2c7162be353106289ceaf0ac3b7f2a"],["t","de05b1f7e0d17d61d358ce57d4fda9a2"]]},{"i":"bind-c7929f72-e47e-4f8f-89cb-5441bd08b19b","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-be432ee6-1cbb-4153-9b16-dca7264aaace","x":[["p","90bb693bb5d2e3d8d24ac5a213b4d4f8"],["c","db956b528693e4a788cfa20dbd2dda92"],["t","6217c50dabf3fb7385d3a0113fda1916"],["p","41297796914c4128e7a1152794694678"],["c","d96a2ffd1a0953aeb1509f015945b134"],["t","f2b2303e619b9b7a4330a1a9b6b90712"],["p","ec532dcd63697058490ce087bc0f6f97"],["c","50f77137a9ead7756fe34e712cd3c1bc"],["t","fc42ea01ca5aa27fd9d7d2a6c1a1962a"],["p","13890e054cab83588f650c196f8f0366"],["c","f1a387ba9c43eafcf4bc9a2f2739ef07"],["t","25fa9a29b28f7fd8cc8acfa5905e933b"],["p","3f38b97f5542e83c6a7fcd25b250ee44"],["c","a33c86611a4062f726e9cea6741d819b"],["t","ec6f4eb6bb0655569b78f6fb1d6a38eb"]]},{"i":"bind-d49688d3-d025-41eb-9cfb-9bb56a4b05a9","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-0d7a2ca1-7d81-4c6e-98c7-5ccd8f45705f","x":[["p","937d3276feab35abc4d8f4c0ae967c5b"],["c","90dbfc518435e6897ca239769bdc6109"],["t","e64a09b9b914a927e047576e30b1eb3d"],["p","e4e49f257d48baa7a03badba378bd8fb"],["c","4fdf676e17461e77fd68446dbfb6d19e"],["t","5c592d761a38b5588b4aad0f0376154a"],["p","1c22f38f8012f2358416633fdc10a64e"],["c","dd403d9c2883462b05afe9a8f21f7c27"],["t","9eccb9e016e644b75d1f384644c77c73"],["p","3e67c5317dd7f933be1a38bbdf025aa9"],["c","a79d4fed2a742adcf454d5dab54fecaf"],["t","d2076d35c9076ca9a020048f719eb20c"],["p","18efcab14db648d4bd501df98b0991c9"],["c","cd6d86d3f992f94ea6f967459882be12"],["t","8956046f3e40889b6b8bd645c6b3d23d"]]},{"i":"bind-27986d1a-021a-4cc9-ba7d-bb6ba955d6e5","c":"category-3778f950-5c85-466e-9cbc-d3d49ca6f950","f":null,"x":[["p","4f1c8563e32994b2a260782f1b7db499"],["c","2f7cd6e028e385a10cc5f57b7440b423"],["t","da49264ebfa3ad4569141e7b6f1743df"],["p","bf3cbf9ed5aef0858e7ab33c28ee7fae"],["c","08289ef09fc8a92d80377a5798cabc7b"],["t","5794bac512fc1fcaa3d45626bebac7dc"],["p","6c2e1d63574c0c84c8b5690840f2554f"],["c","78118b2bf4407991a1f81612f3f12e23"],["t","3f84add3daddcd19958fae12c296729e"],["p","73a16ab3e45651034a874e8d676b72ef"],["c","817bc4c44566fa19718b8ab007582000"],["t","641ded3c61c7fe58f0d019cb209baf99"],["p","8441ae00cc54d1097f05c40b7fb3e8c5"],["c","e390ad4c56a5c77ee7f2c53de38404c6"],["t","9557d28fc54f03de376128560761bd09"]]},{"i":"bind-bbdf414d-7ec8-4713-9d7c-4ee03de88c94","c":"category-3778f950-5c85-466e-9cbc-d3d49ca6f950","f":null,"x":[["p","664889359ede116cc2faf15b5aaf55e7"],["c","682c6e1dfca84ef65fa884ecd0fdee66"],["t","ef94cc822ab132e79d185c9f84335fc1"],["p","8b62d8c5ea84fc6999570fb1248b5881"],["c","67509a5bdb39cc5371e3ab4cdef70f35"],["t","603124dafd8a1606c72b24ebe11fe489"],["p","89bcb607e0d4abb0cddcb1b424d8c318"],["c","acddecb12ab6b46fc5a8a8442b905292"],["t","5abb9ec5773cf2cfa135cc0c69d8936b"],["p","230118e622c5d5f25dc8d6405cbdd3c8"],["c","87fa55f0874bf90074f2162ce30833df"],["t","0f2d46ffda42f219444fd579e5fb9afd"],["p","ed3522229481814ca17411ee1116a5bb"],["c","80f1e88ad1fe62791006cbe7a465be88"],["t","302030f2fa23c85cd349d4f89aa4e1d3"]]},{"i":"bind-21ee8556-95dd-4b49-8def-5678ece40b9e","c":"category-3778f950-5c85-466e-9cbc-d3d49ca6f950","f":null,"x":[["p","dd8d1ac3201049c62e754877b4283d75"],["c","9661529ef636e85ad9d964cce73ef4b9"],["t","4075a71b28db5bd93c19628801af14f4"],["p","fddafd3c7e0a2ac61efa1c64c0c0b59c"],["c","a88307a1b322b32c63a783114ac8dea8"],["t","b71b0cbae551724ec0079aea0ed714c3"],["p","36c4f4a419b9c9827d0a0f399f43b10b"],["c","2e871dd9776cd1ae5e469e53526ef1d3"],["t","d2eb9e8097c7f5548740300e41ec4a58"],["p","8e51e4902f43f718d0abd864e1366bdb"],["c","1481f204b5005efd8d4cd27249589001"],["t","66224570e8a6cfa53b06773858413ec7"],["p","b268b32de90ee2bcb3a88f202a234aa1"],["c","b8188335a27ed93a961611c6aad2d169"],["t","1ac523ef7f05e2641b5bdf69029a220f"]]},{"i":"bind-39894e6d-67d6-4fb3-8058-645ab01cadc5","c":"category-3778f950-5c85-466e-9cbc-d3d49ca6f950","f":null,"x":[["p","bd173d9c68f18d377a0d313d0e7633e6"],["c","36aef51f711c3824647f6df3506c27ec"],["t","d84374750a937122e558bf9de4508979"],["p","da260328831f616e9bd88d3aa45eacee"],["c","acf74853bb60f249d078fd18896c2d91"],["t","a1d4a7f0059b007b423f83c80235a886"],["p","0c40cff1b20c621581edee651fb50cbb"],["c","679c788cc60c47b6f915d11c381b923b"],["t","99b734692130bf441a474411d157f3a7"],["p","80cc24983555ac3ac77281cf1df81b23"],["c","ac7ef99d09c68c47c89aad6e7285931e"],["t","59d40a6e23b52cac2169e500884dcf78"]]},{"i":"bind-b0151e6d-ba4c-47b6-9733-9836e6d0d666","c":"category-3778f950-5c85-466e-9cbc-d3d49ca6f950","f":null,"x":[["p","dd1df8b3e45d7cd1353356f951416179"],["c","455a5ce98cbf17ab3394aec832160349"],["t","f5471e7285dc457acf1367f56c96bae7"],["p","cdfa5362fb3b8c0d470273b7a9cdb03a"],["c","6e6a523d3b8fa801800bbaaab656b20c"],["t","1774cb70d596832e5534dd9bdc1b1876"],["p","e8338f9da6bb764f20a5260c0e2d2eb6"],["c","6c9aaafa7418d03be911ab10895e0a4e"],["t","111a242904e00f3df6e87cfb9e19c7db"],["p","9a728b1b395733d39dcb3282470126c8"],["c","305c98cebee58f47d51fa810a426cd3e"],["t","c1638e1a9a9cc715f8ae140f9685b1ce"],["p","8491059b7c3a179b98e1bccfa7ee038d"],["c","f9826d3dcc2d07a45eb226edaca38a03"],["t","b0614a19e0a0223a15390cfaba21bfac"]]},{"i":"bind-b996f4bb-cc0a-4a01-865c-789c032e227e","c":"category-3778f950-5c85-466e-9cbc-d3d49ca6f950","f":null,"x":[["p","b7852fcedc284eac474f01affc99671b"],["c","08b569b84d7572c83f7a3302d4ba3dc6"],["t","85accd050fd9be1fbec228fd1fabb952"],["p","6b4018b1bb3f4323ee57141f205f094c"],["c","cb1d92576614591c90278ecd5a0ba02d"],["t","e8a641a2a957d0bc533dc101cd7efabd"],["p","7cee836516bed05074ba8ea965455fae"],["c","4bcdff6744ec7fa871d9a41f7e6cc72b"],["t","e9b3a00de1a46159a14a7a880b6d752c"],["p","009aea913a4783a358fed3b1192dc221"],["c","e4cc2daaa8d2f701a84a953068ca7954"],["t","43899444b60048c54961a158f60a4a45"]]},{"i":"bind-c27a525d-8c30-415b-a53e-530490be54d1","c":"category-76f93b88-296a-43d9-ba14-3dc762416b0c","f":null,"x":[["p","8436feb778935f29a3e2527496889f3a"],["c","e68aed20e7c5b960bf47c7130b296bad"],["t","44981d144a717c96419b173446fd17ce"],["p","0e15ec4b687f19f7f1f1abce9f1cbfcb"],["c","7c839b405a917f2c3c357739eed115ff"],["t","3db525d7254c9426804edec0ba7db23b"],["p","f1910b4f7bb70da09e12d6c2f6411b09"],["c","c0b8b1249e13094360b25464ec7e3089"],["t","14ab63e76040dd5b3d03937d9285bc45"],["p","45c3d43d65b199d3c6cf073d2a8f0e7a"],["c","6b08ef2c4f64b57e6d793fda8ea6cc8f"],["t","572725b50a8b5ad1029c33032d9e8a04"],["p","c217776c52abfbd1c35e0aa0ca503ce2"],["c","11f2866d1ee998a568957fa3c410e2c8"],["t","92bd55d73f78224d849ae496fb4e671c"]]},{"i":"bind-37214c29-6581-41f0-be5e-7a746758daba","c":"category-76f93b88-296a-43d9-ba14-3dc762416b0c","f":null,"x":[["p","0d42eb542bb9193a4c128ebe5ab5b81e"],["c","c275e30acb2e6b8c86385ace57d80438"],["t","e2c7b4134c66643c1f632d20b980077b"],["p","0155040305afc8a49b58e35172c56b26"],["c","cf0b061ee53cac74f7927a962531ef39"],["t","dd0fa523379074f5289ac7fdba967e83"],["p","8d3fb449d0f05020e32506042204b740"],["c","a0b21bfb3afac7db67309d7bc007c649"],["t","556b6d48606d509f1e5d7ab970b036e4"],["p","207f6df661ad421c8a8333be84611f63"],["c","68fce21b08e73d397c9d1c13faac1e4c"],["t","17b4c4df451986f21aef35a5f9f14a96"]]},{"i":"bind-6ef1f84e-6ade-4168-9094-daefdd521627","c":"category-76f93b88-296a-43d9-ba14-3dc762416b0c","f":null,"x":[["p","f780b7b5b9a89f053d81a7e42cd320e5"],["c","2609929db9ad9bf9e0db617c2dc8d6b6"],["t","590580ba4ce3681f8ecc05538489ea4d"],["p","96a8254a0fd68ff6f7e2a3306ef92710"],["c","f62d9d6a479e2c9483dcb50c995851f7"],["t","9223c92494a0a51b6d6bcdb14b663b89"],["p","62e43c9489a0757c2cb3ded9b245c1e9"],["c","92a17c098b55406a17e08f273870cefd"],["t","cdeaffa16937fe68e18821cb029a61f3"],["p","593b4fc1e726c69dc41d4ac7fc100864"],["c","b685920ca5dcf664353bb6bb09733431"],["t","2546183e801e36795790fd07ba6bdc20"],["p","0d1daba1ab7d2ceabf6716c3ead78716"],["c","eb64c973003c6b4c226ccdbf4f7b9e2d"],["t","c41dba6fe6c6660fa1654e96cc1625df"]]},{"i":"bind-8dbef219-ae26-4249-a5ac-19e3239897a1","c":"category-76f93b88-296a-43d9-ba14-3dc762416b0c","f":null,"x":[["p","6d3f380a694c8eaea54384291b6d6318"],["c","735c8df37965abe9186b7463d2010fe0"],["t","80490cce6a4472a49513006faf40a37e"],["p","8482c69739c8ae5dc5fe2ad4dea39f27"],["c","82d2c386d9d0f04c5add2f97c27c7406"],["t","8850e10fd44cffddc4c9793b2a19b61b"],["p","4f8d86b5c50a74dd0feb0fbc1f997415"],["c","cf909183b601625ba2beaa463f367e46"],["t","ce485026abefc4bb37fa463f00355b5d"],["p","d7dba0c81fe685ca59d19795089655ca"],["c","7a8cb448ae4a9052acd68aa1163df267"],["t","69ff30f8b197698a2931bb30e9751655"],["p","9eee078d630da4fca8efa57830575315"],["c","031da4fa0fd5e085ffcb0f4ea18a3171"],["t","d85592a3b94a3ec8b3393ef2cdd59787"]]},{"i":"bind-407bafa3-8f62-45d7-ae56-f222c64a6433","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-a8ddb304-4397-4487-b537-0cd65330a25e","x":[["p","0e4028261b2dcc745fc17387505fed95"],["c","bcd59c3b184b5ea372026d8d03a52b37"],["t","36a98310574fcb959d4def23c914aee2"],["p","adeb6fb39720ad6454135a1972c169da"],["c","7fdd82c53370cc420f97787f41de1b18"],["t","910deb9726999c6dc650d4b6a24c6388"],["p","64ff474c6eb5577908fe8deb94360f2d"],["c","dadc61389e58645887dd667f8e87a69b"],["t","2e7fc9fd7810bb74fb943b1069bd8c55"],["p","fca80b09d4479908eb0669aad8cc2789"],["c","0294effcae51e2fc07bdc02e5cfca8e7"],["t","192f7ea5095c18f293b560295fcddd00"],["p","c96efbe8670ae8ef115905159260d077"],["c","7ebdfed6ef5206c6e78ffc42968dac98"],["t","9303b6ff5e0fe2cb4dde195acf08d245"]]},{"i":"bind-fb8d46c0-32d5-479f-8956-5e3f86b8d0e9","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-a8ddb304-4397-4487-b537-0cd65330a25e","x":[["p","d854ee7cf09f1f2db1eb23e42a023e5f"],["c","9c352d22e9d1ed421700c4ffee1b2890"],["t","e86043e6421ce328e00e7acd7b49fc6d"],["p","1075e1057e891cad99fa8b022fd6b887"],["c","69c37881f11fb9e9df9909430c25b2f7"],["t","cb0640a1f98526c7bd47541ea206c500"],["p","5b3dd6918c3d5a08387f224a46ac0c6f"],["c","61eeffc6955fdc66ae740cb06468fad0"],["t","97568b3cf0446beb139e70a2afb24f21"],["p","dc639c0608a53a328c05ed68e1c611c3"],["c","570578bfb6925559228c8f3940cca64c"],["t","f29de1cc4177540a5181d84551ea3676"]]},{"i":"bind-bbb2367c-909f-4ebb-86f1-f31745777b85","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-a8ddb304-4397-4487-b537-0cd65330a25e","x":[["p","fbdfadf38bb169c500d035d31ce72d61"],["c","6276c39f32157809e7cebb0cf116b69c"],["t","a3ce435dc949648bdc6295b0639a75ee"],["p","c45412accd4bb94a70f42cb1ff08acfd"],["c","3bf8aecf03872409e691e5e14184b576"],["t","d0aa39229c8b05637fb879944b05484f"],["p","e9af0daaff9d1f6295b829850e4ea310"],["c","5157ec4c1b4d1cfd6f2d7ad3dbcf1eae"],["t","3a535dad9c7d508330fb81b462b5dc30"],["p","3c104b42b4776686e88c781c11cb5751"],["c","194447080e71aaaa56959a8c4527cf3f"],["t","bb8524f3577e125a245ed8d9a29b6046"],["p","5ae1c21d7748abdd06fb616e7374b402"],["c","aafe9991906cf85fcfbdc30d54381f28"],["t","f09934a5b0403bdfd3ad661aab000ab6"]]},{"i":"bind-1e7bc33e-d572-4646-a0e0-31919ccd1ae0","c":"category-89c7873b-667d-4312-af47-22fd41cb3782","f":null,"x":[["p","6ed961db7444257eb30b67ea85df99d8"],["c","81d90e2753fdead37fc8981c89b89bb0"],["t","d5a5b83d31540db17d06db957080a07e"],["p","4dfab7c740fddab731b4c1787f1031d3"],["c","4705770d1bda11c542d8cd69cd7b1f57"],["t","0c17d0bee8676eb087459d094085ac92"],["p","487c36e85e6a1b86d7dad8f2a60636e9"],["c","f327d337658920cb32a12dc76c731e71"],["t","c1f3c4c35a309f6218ad4937d3c28a86"],["p","09ff208b76d0a245187f69246eaa784e"],["c","4116935df971236701c95a6128c8385a"],["t","eaa37cd9cbe82199c05537767bc2604a"],["p","71fc5a5829a23399963bb1fabcea7eec"],["c","13992f256bbf35b532e8d73e3afe3744"],["t","a2997803c5329061e2554474197c7b87"]]},{"i":"bind-d8eeb7fc-e882-46be-937e-5459f0bc0130","c":"category-89c7873b-667d-4312-af47-22fd41cb3782","f":null,"x":[["p","4bf465b93848d6de2ad6477b89488937"],["c","d9172ee13cd709085f9c0875ada40697"],["t","e65cd24cf7f3fc2b6930b4a7d29e6cca"],["p","30e43749c18dbc781581d4fa9fc41cae"],["c","538d235390641b86182661ea2401fd5b"],["t","4a19d905d206957fbbd97b6e89ea238c"],["p","cea3d3a74d2b53d69f932dcc21295b66"],["c","282604598f6ea69d8cd0438f53dfde03"],["t","0c06da0f8a20bd506248b22e417730e5"],["p","492bd88e9f335c980d618e50c62c479a"],["c","fa4eb52c2f7dc8f96f95898ed62c45a9"],["t","ac4606a7be4af71311aae24880761d66"],["p","2662ba4bb58e154df69c7abd4acbbc5d"],["c","9baced7b1006f777ae6eb0facd81e8ff"],["t","fb714ade222d771a745767c022b0f191"]]},{"i":"bind-cc66de1e-7ba9-4db6-adbd-02220bf24b7d","c":"category-89c7873b-667d-4312-af47-22fd41cb3782","f":null,"x":[["p","9a2310f2d1bfdf0a9883f34913fd6510"],["c","0da6f5f2fcaa40b8dd4cbc0236716941"],["t","0e72549c24416046f5bd4799f11ee06b"],["p","2136e8343bc730d554e82dc0b3fe0ce4"],["c","72fa799d73b90784af4d8e70d71c54fe"],["t","83b068e4fc1952e25ffef3546604abe9"],["p","55864eabdab684526b8e18e6d0be8181"],["c","08045872ef713510cd8e654231d0dc58"],["t","b19de7c5d503262487fa33affac68142"],["p","f36500114ee0394ee04a229067abc45e"],["c","7efb3d2f2e16a9ad133f664673d0a52d"],["t","c676519c52481e2828fbcc688b2b040d"],["p","b19f988c07edd9f65bc3d0d9012590ec"],["c","e041a3daf072148cc04bd3c153686f92"],["t","faac3b6f6a046a55376322d82516dbfb"]]},{"i":"bind-faaa6cc2-2947-4742-9953-c1b0af898657","c":"category-89c7873b-667d-4312-af47-22fd41cb3782","f":null,"x":[["p","7ef598f5ab8b95b0938281584d73c9ce"],["c","7c77883583afc011bdd669f31319cdf9"],["t","c49717723312f25d47c9bec9b48d6572"],["p","89a2141d75cb0565f9da169f5840d70e"],["c","bb034ac85d695a516ff980af041c1f0b"],["t","f641490741359e674a415671753a4475"],["p","735ea30923fe52a3266461eafc576918"],["c","7207f27ccb1fcbc69298fed6126f7916"],["t","4dbdd03f4140c14060aa4275a6704d0e"],["p","cc03e22b99c1944d5365fe171051a4c8"],["c","a54753b245bdbdb799fcd86363b2f368"],["t","60b1b1f3b8da8b3bd9ebc7d0ece30c1c"],["p","6b903f164763d8b3e18956fe3a4f0452"],["c","712268c3297b93e153bddf1a5983b6a2"],["t","137ab6b233a08e1b45463c5303ee15d4"]]},{"i":"bind-e27868f3-5ae7-4c59-90a9-f24c6edc9e83","c":"category-89c7873b-667d-4312-af47-22fd41cb3782","f":null,"x":[["p","5957acc9937b4621e775a864e0c5ba71"],["c","087ba33f4a8a37374557a49398478fdc"],["t","ce0490fe0f176b89096baffea27033c8"],["p","6b65244e0549f23b1ec19c7f6959b2ec"],["c","95977fd5a3ebd29f24fadb973e3067c6"],["t","f674426e1ec9eac0769c038df79019ed"],["p","0f249050869f602577b174d8ff00c5c9"],["c","9612d401f9e3a7437fec08631aa7940a"],["t","bbe16966df059f7410d6efefcff7b645"],["p","9cadc67a001ea421b0be7d7337ed13c8"],["c","24f38e8424ed60f672d3ae391836f7eb"],["t","49d998dbb23d87129734efd609d88b17"]]},{"i":"bind-a05de884-c55a-4300-b90a-d2a753380012","c":"category-89c7873b-667d-4312-af47-22fd41cb3782","f":null,"x":[["p","9bdb27926721d0dbcafe8d12e8b17330"],["c","02b2b16d6fad17954eb63dff57405ec4"],["t","8549422ffe957d12bc42b1a7f43ef1b7"],["p","64931f9afc2ad475512722cf53d3d305"],["c","2aa0c191e224436ccbd62169c570ea76"],["t","e0c0481df85da1a3246568a39c2f85da"]]},{"i":"bind-cb145d34-365c-4bfb-b9e8-a1bb347b7cdb","c":"category-89c7873b-667d-4312-af47-22fd41cb3782","f":null,"x":[["p","d9d8b05db8a2fa80421a9a9f4c9cfa9a"],["c","f50d78347a5a65dd245a13a5340956c8"],["t","9072072abd3914f033801e76298bdb58"],["p","5eead3d3e87e7221d5a62d4572d25ac1"],["c","47a025e113a08a30f0d47906b5625c30"],["t","51da1cc7f504cfdab49e37f2f89944f1"],["p","35f7175cacf4b732574b48fd0bf7c8cc"],["c","ae8f137dfff5c4caf12de67db429c6e0"],["t","cd629a2b31d460f3748340ddca87d77a"],["p","72c29bdebd43150fb72172774d993c0d"],["c","d995a44d818f5f0d4f57a2dac7516030"],["t","3e9126fbb60fd9487037afe705ecc0e7"],["p","a648e7340c068ab46f1e4cf151555b04"],["c","e3ccd827e9a81dc356baa5314ef252f0"],["t","2e781fde02fe09c68f309296146b602d"]]},{"i":"bind-f6c9d544-58fe-451a-b6b4-2d1baeed2c06","c":"category-89c7873b-667d-4312-af47-22fd41cb3782","f":null,"x":[["p","444d6546b356fa82c550a285a08f5137"],["c","b36eccde9601653a98fd90b62aeeda25"],["t","71681397a6021da48cf90a9655f3877d"],["p","77c15e4d439da791217ca2a4ab92cb4f"],["c","36092a0e9f30a2c47ceb3756fe9bce24"],["t","9e7ff6a7f7ffac371cf51954e030ad12"],["p","7ede6c547993470b5f09f6c20df8d2a8"],["c","fcc17323aa147cce2691c4480f5b077c"],["t","07e14913d3bbd449243b867bb66a99e3"],["p","04d84a33437d2ec265a61a46398a3a71"],["c","ad52d85692245747b9bcee298a8c2f78"],["t","3dd0293207f467b95eaa089ce41bc921"],["p","6fc41a0321629d364ce4624e0480c709"],["c","77243e47be1002e4c6fa7e017d88c274"],["t","b9c9169de6818396e1bf157d044e80d0"]]},{"i":"bind-763490e2-4fe6-4ae9-aa3d-88e4b768dc05","c":"category-89c7873b-667d-4312-af47-22fd41cb3782","f":null,"x":[["p","13de50b23cb2bf76d07e7d379f89e93a"],["c","861e89dea2261949f3b363a045c5fade"],["t","fefdbfafdb0bed2adc60b81f9d18b461"],["p","0b4617ff88496f51170c682b7953a596"],["c","71b5959daa8094cf5824210f7ceef10a"],["t","ae90305c4b50a377b82e77abe65c06eb"],["p","06b238f5d696fe6c919b15de61c48c9f"],["c","db865158c664a6440e3f49548c174282"],["t","b477af951f939eb82c271b5d5b879f2a"],["p","08b8ba777c9f7885565f1d45218dea0e"],["c","f64d934c0f6db3947f2a70a31606bbd3"],["t","719cc105afc7521fd40a54d67befe9e4"],["p","69093d8b960d6dd7e90b8209ced565ec"],["c","232c62be51ce0beb0262042243b4d4dc"],["t","f66f105ca15faa87d75a244e871f818d"]]},{"i":"bind-ce60db79-bab6-4173-855d-5a95027c55c7","c":"category-89c7873b-667d-4312-af47-22fd41cb3782","f":null,"x":[["p","dc9663b230d0601937898c473c7703da"],["c","29c3b948e91ceaa8cb667d1b487daed4"],["t","fdcac876f85494ef572741c95f0e650a"],["p","7f528b03bc584fe051b8177d1b02a7f5"],["c","2abd6536d3a3b72dcde38d65a33d0d60"],["t","a337f69e39304d7a2387fae053530090"],["p","bb84ed41464a74a87c4a9815d505e230"],["c","4111584920ebdf57d92278c600938945"],["t","71d07129b4bdf53b00255bacc3140a59"],["p","2483ca4168d8432b806382a556ab312a"],["c","3e2269b9b886b11b52601466f3660ac3"],["t","f201cf72c507355d7319435aac728f0f"],["p","d266ee4412dbb00ea49d11c34f2e7dc3"],["c","81f3832d440b3fdec2fa4d566f92ecbd"],["t","98f7acda5ba490e8ae47941890b6e713"]]},{"i":"bind-af080448-88da-48f4-857b-c1d47fc5bdf8","c":"category-89c7873b-667d-4312-af47-22fd41cb3782","f":null,"x":[["p","a6447a8064c1e33c824ba9b342cdf4f2"],["c","9ea6d7445e20346791f65b6fe0394d71"],["t","e684fd317a7b4741706841fa0b7eb283"],["p","6ef4be4e6e5a8b2327662ec396916c1d"],["c","cb1f122235e8e3d6db514d93e3127069"],["t","e7808cb4ea0a5948cc7ae78bfa0f3cf3"],["p","227654e210b7da98ea9077dc58aa3eb1"],["c","331e5852dece79e10be7d9e0998e4f4b"],["t","3bd9b8f473494f2fde2226c39d57f05a"],["p","2cac5efcc830e354f3288f19c35a8b37"],["c","b2b80e958e66fd16214058e7525a0213"],["t","b250d69f7363492f81542bcdd2e46449"],["p","b1dcedb246765119bdd1894ae5f107d1"],["c","459407cac7b23844aef8f410000d3a08"],["t","088c3fa1164ff4b838d399a8c85a6a3f"]]},{"i":"bind-8fef043a-d146-4580-bdd6-048b368d33d9","c":"category-36b7f946-5326-43f2-a62b-eba98409c329","f":null,"x":[["p","54fb250c8999844c088f5868a00ed99f"],["c","2801212d2722181e1360cda880f6956b"],["t","bcafc81da7a9243b1890467f2a02a18d"]]},{"i":"bind-9241b3c3-49d2-4602-ae90-979efff54704","c":"category-36b7f946-5326-43f2-a62b-eba98409c329","f":null,"x":[["p","cddf7701a75b3a3ef0ed3a230be6a8c7"],["c","43255ccfb6a007901c76b3e1d8603a11"],["t","04199911a63720234b9b19dd553bf069"],["p","90544e421a169f6fe32cde3d62ae66f9"],["c","2be94f0c829308fff299f9ebc89d544a"],["t","9af0990aa6cd4f71dffbb68b49bb5d32"],["p","6809555eaf4e883331d95b3ba32322a0"],["c","d9f48db68fd34b358346142d0b59b481"],["t","d8f6f79a80ffbe586fd0a3fd0dc1f86a"],["p","9c6ef8b2140e4fc9f161e8a50a5c6b5b"],["c","84582ac8c4f05ca18b698cd78ba10d5d"],["t","fc59873865feaf2442559c34f213c1bd"],["p","06c27d4ec644907038231f70ece9ccde"],["c","77670f78a36b4edd555b94fbabd63d63"],["t","daf194bea93fb24f957abd746d53e673"]]},{"i":"bind-37c64fbd-adf9-4207-86a3-60c12df79666","c":"category-36b7f946-5326-43f2-a62b-eba98409c329","f":null,"x":[["p","22434713ce66a8dfd11d487a118c030f"],["c","77f1831091080db2c791996e24a5b115"],["t","6e71caf5c81d6459fc47bdce55896424"],["p","371f64951572a9652a7af9a0be5a5b7a"],["c","e2bbe74ac41f8ab6955b8415a7702f41"],["t","66d535d17769ab74ce494b4b6b41ffdb"],["p","eb58df37825200f31ddc1e34583009c4"],["c","fabd388d029e3757b31a6be85154f825"],["t","1a4bf8fda97271b9d54a49804b6dacc5"],["p","dc3495640572701e747ada143cf5cf9c"],["c","852748cfc035518a546e8ffa3cf9d5b1"],["t","95b791776525dc5e4ee1e437397821f2"],["p","74f772f4e698c3877aa5e52736c0042b"],["c","22c8efcc4571cfd8d9347aa92d50a177"],["t","5feeb026919e1523045fd00436317c6e"]]},{"i":"bind-e5febef6-40af-4ee6-89a8-1637a5103981","c":"category-36b7f946-5326-43f2-a62b-eba98409c329","f":null,"x":[["p","16a880c49fcfe0d97efb44218affbbbf"],["c","b73902e7ce2460ff5b5126d9b2e63168"],["t","349e6e290034704a9fc693ade307b500"],["p","3b8209f6c8e6f2974aec2644c46294b5"],["c","9fcc6c7f1dd8400c73cd3ece79992462"],["t","22855062866fe6d90a2d1a90f4f85be7"],["p","834d901dd524d078a88f6a10ae300d54"],["c","6e321b6715ceda766282418c5f02fe7a"],["t","0f4fd23f38792a22cc599ef566335fb4"],["p","8e7a98e6b9fe83f2a97d719ca35b195a"],["c","82c912dc378d94877f016dd8bcb04481"],["t","1cc6aceec2cb80fe10b64ab7281aa97a"]]},{"i":"bind-2a5e5332-5594-49ec-af20-9964d37d63f2","c":"category-36b7f946-5326-43f2-a62b-eba98409c329","f":null,"x":[["p","521a09fd2b03989526fd007a676f661e"],["c","e1ecd612b6e85d36766e5db0eb7d6e05"],["t","84520320fe21a7dd23ce7411a5bda7d4"],["p","cc78aa14066af5a1b1c52bcec4ca6502"],["c","d4eacdcf87c884e64c530a6f3f691bb5"],["t","325974a878cf48fa9a9945e653379351"],["p","997e4129c461f0e3ddc48591d687f83e"],["c","2e9fb5382eccf1ae1b714ef63ee2d3bc"],["t","1b2163200c9a8fd58172769d51df656a"],["p","a5cc48d320e5f4a5d2e8a7cdd49a5d82"],["c","d791ff7aaefcf89f61566594ac97b9d0"],["t","2b5d5ec43c0da87b0be090c5c65025f5"],["p","cd7c7912b1d4ff29449fda66f569a855"],["c","8938febe5be0e21b3204b57e0d675aca"],["t","c9c57abccd8025c3822ba5b8da219533"]]},{"i":"bind-7678b6a1-479b-4a14-8b22-83ec429a2cc7","c":"category-36b7f946-5326-43f2-a62b-eba98409c329","f":null,"x":[["p","001ae7c29d1e6ac5a34f0873e3b66bf3"],["c","ebf5bc76ae1d6a7fe2d53eedfbd83244"],["t","a893155518aa7b5f7f664844929f0b82"],["p","7bd6fbe776bb6d0ab278e957dfb15450"],["c","962b7abaf789bf427e87924147f1e0a8"],["t","ada2212995d4d9ccb7d9e25c8b91fca3"],["p","386a3db4831c5709747c62d0167023e2"],["c","629149e8695c087f283af0a99793f463"],["t","7df4208d0dbd624e8c7fdba295203885"],["p","3e4eef37cc4b0f2163de45d2a5325087"],["c","96f01d9c90627c9c07b7ee78260d0955"],["t","4a0b576dca6512c159b8a6f878f5f2e4"],["p","558b4ad3ec8962ecfac951be97b6f119"],["c","751fd1dcd05a16769c2bd8a7de30283a"],["t","bb07e64f1a8423e4f7573e48ffec41da"]]},{"i":"bind-b0bc594c-6e4e-494f-9284-738f7dca1199","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","f":"folder-154b5a75-b5c7-4b0c-9014-fd0ab6944396","x":[["p","364c7a48a18b15777946aff51f6be476"],["c","94fbb09af6742edde3b7798a9e40d35e"],["t","94fbb09af6742edde3b7798a9e40d35e"],["p","640ec3377855a3c089046a67258992a7"],["c","25a5eca0c40793dd4e0d4d0f8cc17940"],["t","25a5eca0c40793dd4e0d4d0f8cc17940"],["p","f689243907c4e0e438cb6bf72a8ef955"],["c","299d748ce551add7a206dd11d7c86a78"],["t","299d748ce551add7a206dd11d7c86a78"],["p","24d0ad73809230d0ea4ad0b82dc746aa"],["c","dfd014c4460e50ddba0aba6765cfc5b6"],["t","dfd014c4460e50ddba0aba6765cfc5b6"],["p","4b6907d4b08b19b511a4377d17b0ee8f"],["c","fefc3a5b957db97e803e5690960675f5"],["t","fefc3a5b957db97e803e5690960675f5"]]},{"i":"bind-36be1405-bd4d-419e-af57-8b19f2e7ddcb","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":"folder-0355c749-6dc0-4804-a699-b2a9fa047f2d","x":[["p","f0ccd9cedd49166d02db9d268627e1bf"],["c","7cd0f874b5450ff7b5bcc17dd9c3fe2c"],["t","b9f75308d50bf3098ae5599fe39e6216"],["p","c2a32a0aa1733c9a229ebfc1277e74b1"],["c","45ad8ae29746e32146dec38f04b2072a"],["t","939854793edf9157d7f8ab5de22e320f"],["p","456e3465d6de5256aa9c5675fd7426d7"],["c","fb05f9fb9406a1739b0f8e1fd4888989"],["t","05872ec3421871da276db1890ec4206f"],["p","21fabbb63db191864239cb5a7588babb"],["c","35d6e4253ca97ebe21841fe1280c70c7"],["t","e2e0eb0662ed472bb1162e73f47a2689"],["p","053d9d7660ce5c5409d9970f9186d737"],["c","b17ce4c3d01337e0cb640baa3147e9d6"],["t","dff8967e00eaf8250d01562fd6cae221"]]},{"i":"bind-b84a7bf9-e225-43bc-9ace-5f095885470a","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":"folder-0355c749-6dc0-4804-a699-b2a9fa047f2d","x":[["p","6a9650c6dd1dfc35778aea5cf4b8fa79"],["c","aa1c7069de3f89740acda8c544f0d13e"],["t","672b9d9f6195ae9d858848ba4dfcf3e9"],["p","f34f9c8bf8a0fc1db5253958da342e5b"],["c","cf316e79a51a4bd9dabfd24aa4da1a9b"],["t","43f2ea53015be5662030ff71968ce833"],["p","2d4b447cc5ddb48138e0c27f43c6b8e5"],["c","5b2c797e8bbb0f1668d5798bc1fa807e"],["t","4719ed7f75a290c7b915a11ad1aed405"],["p","1ad398949c44decc18cef645654d683f"],["c","e6d87d5716b8072a95797598b73e02a5"],["t","b391d343635369ea3d92eba8285899a3"],["p","3ad2705c57811e49d92609429bd9d7f0"],["c","4e3a32a7d9dacd4dd8bb38f342e082d3"],["t","1136902588d01bd2ba5b4f14f6bb3c06"]]},{"i":"bind-15876def-d98b-430a-aa54-d0c72843bdac","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-1d588708-adfd-4a0a-b0ce-8fa5a12f81c9","x":[["p","ddd8c274bd00d2e07c0ad65a55293f8f"],["c","68e507772e5711812af50f5f3f8b3892"],["t","101c41fbc39eb69e8054f43f7c991c4a"],["p","23d1e72905f38cce5a1e3d935395c2e0"],["c","d5c590277a162746e3fb6328f3163216"],["t","cd99eab65098e55301d239b255ab8061"],["p","3de2aa6722d671de76979c38a6c00cf8"],["c","20846d0e409b4a9d488fff9d75be24fb"],["t","ebdbcddd05f2566cd8535ca4162be840"],["p","398b204d3e95ed9477f5f9ad08f5b99d"],["c","cb270f393b314ecd677404b058b09688"],["t","ea4e5f0c682ebce8a2ebde080e49a3aa"],["p","4225422acb54008555d40a75a58e1e6e"],["c","1d1d53de991ab830027d9c00b142b092"],["t","f99f1d0cf77e74a3f75639b7d764e786"]]},{"i":"bind-4fd7c991-2b99-4443-ba8e-ad6b18ae9072","c":"category-8ea2eb93-d97b-487b-8e3d-8484212ecd34","f":null,"x":[["p","67f51eec94716d43695469bf9fbc9c8d"],["c","cc87e466181a67e54f9a6117e4096806"],["t","bd2d3e966b177acdf322df63f3c56c32"],["p","d18ad3c25d742ebf76e123068ad9433c"],["c","cbfe66da2aa6da0ac3e95775c98fe6fa"],["t","e4df521f122cc883c22985c822aa97fc"],["p","15f3e5905f874f79b28a5c28b6372ab0"],["c","e20e7cb58f2594331a0bbe0b9f5d7525"],["t","d547edc0e3f18757982731812062b9ea"],["p","4297cfcaa7f199f952e1e0f56b29c9e8"],["c","a98947f80ea3de709b3c722953a55dfa"],["t","362027b5458ebd50e9f7665b51b90645"]]},{"i":"bind-201b2810-e79a-473b-a2d1-fc9df25beb1f","c":"category-8ea2eb93-d97b-487b-8e3d-8484212ecd34","f":null,"x":[["p","ad369f2acfdece1a4eb34901a826a4ac"],["c","6ec84b843bf0d08e18a6d302a3be2e18"],["t","18eecbad29a50179d75aeb9c3ce6b18f"],["p","714c0c832ffddcb4317d7863205c3917"],["c","4bdee0d1e6adef9d44000657546109dd"],["t","0d7f2c487271516102a2af5850b4ccbf"],["p","c0ef38b8b06dd5f3f53d8edcc360733b"],["c","306ddea802091c1159344b44f0ac1ea7"],["t","f4d6c36a6c448fd34ff20078fd2d4e96"],["p","a515f22bda6596658d6cf08c3f9620ba"],["c","36fc9c0de00a66e26fbd466762be029b"],["t","54e578c39cfb507dd585f317a627de9c"]]},{"i":"bind-21736c93-5acd-4800-a56a-cd605a4088a5","c":"category-8ea2eb93-d97b-487b-8e3d-8484212ecd34","f":null,"x":[["p","248d438c25cb971b7cedbe630395fd75"],["c","0a96b197db8ac77d4e01f8518eac4d03"],["t","d96c9d820fb66f11562801f070d4fe9d"],["p","94b6d026c2373de46239dc184e4f7ca6"],["c","3c81922829c523a0622010ecfe05cae4"],["t","b930a2d79bc2e4b8602eecef904bc945"],["p","a022a098ec65766080b484b5887d46b0"],["c","f22dc267eb9d881584a31c00082967cc"],["t","b32adbc20e9dbf5eea99c7446fd761d5"]]},{"i":"bind-a70d1245-e8e2-44a8-b67b-f47756149dde","c":"category-8ea2eb93-d97b-487b-8e3d-8484212ecd34","f":null,"x":[["p","d4a052c9e9d5b95c0b0f9c3a199d98a6"],["c","696ea4ff50826af038d469134e021998"],["t","1aba49107b5dcec9089444a2b274333f"],["p","427880c9ef2792886cc80276cda6129d"],["c","67193421bbc307a8b6a1babab82e0b08"],["t","a28b642bf28288b3f5ac7caaa5eeca4a"]]},{"i":"bind-c37f74ba-044f-4832-bbcc-9e589efb7f66","c":"category-8ea2eb93-d97b-487b-8e3d-8484212ecd34","f":null,"x":[["p","7f4c5a18db45b50060c29ed148afeac6"],["c","ebf6caf4fa435d810b5bd4cc12810b0f"],["t","a3f09eb6dd778dae4863e0f1bab10e18"],["p","2738651e02076d033873729c3a7a99b0"],["c","5c32ee3b5bc0b95a4ff2010988c5c098"],["t","f18e4bebc8cf0b1132bed79dc497076d"]]},{"i":"bind-3b06af7a-d933-4c35-9978-11a52b608247","c":"category-8ea2eb93-d97b-487b-8e3d-8484212ecd34","f":null,"x":[["p","8063558f89d0ca2e795965f7c0d88c10"],["c","6a62041956a383f09fdf409f3ad5cb73"],["t","bcf27a165bc06a8050a1da0d7eab6682"],["p","29af024993fbf4e1b9b75f98a5503090"],["c","296c6b9ca5ab628596bb50f49fb82c49"],["t","56d56c4f75041c2b303ed9d81eb6b50d"]]},{"i":"bind-8a7382b8-e6ee-4bcd-b481-3a8482fe0c4c","c":"category-8ea2eb93-d97b-487b-8e3d-8484212ecd34","f":null,"x":[["p","f8e499c02c0e67b4b9d512932eefef36"],["c","2dfe6458f800d0a73fa5daeb2437df09"],["t","02f399950173689542c3fa91ed84781d"],["p","2ebb45d7fcc7ad32a0e07f14a7ba2397"],["c","23c50bb06675cfe8411f217c85f2f30f"],["t","52f248aa7085819ecab90ff44b51f821"]]},{"i":"bind-ce16dcdb-26e3-4d13-b8da-8709d78c8ccf","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","f":"folder-5cb6d499-2f1d-44f6-80ea-4a2fedce1353","x":[["p","274e47dfccda8a1acd51db4cf0c06a1e"],["c","e67862aa7a30f63964d1a2d8c2826600"],["t","fb78b42583b49c65a1e4b4f324344f91"],["p","68d1e7c63d9ac34b22f5a91bb30c1a2e"],["c","e7ca09e2a439128d715d73af4a678723"],["t","bee3b7c3fa7786df8a2ced74cf387820"],["p","160d727fe3045a8843ec4052dd7fc809"],["c","993ce512872c337aca121e5989ba6380"],["t","37917f1fdd210348525432b70645b52a"],["p","99c63875d0dc31e1850563d63ee29b7b"],["c","1ecf5e162d8103ce275411fc5363a482"],["t","fb555c47761ab852d4772d71d4ef5790"],["p","4ca83a6b6f66ee1751f919952258ed48"],["c","cf23053601543ca32a041f696f7a66d6"],["t","40cb12b25941aa600d566a763b93b480"]]},{"i":"bind-1bae068d-e2a2-4769-9390-b1e3fa82cac5","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","f":"folder-b115f7eb-9930-4f54-a5bf-21d07a8fa188","x":[["p","4c76e62db829f9f0fa8a5bce95d2e7ee"],["c","8f1427646bb7009e7318fa01d480f18d"],["t","02c9e77ab98883e428c809eb434b5098"],["p","be3cba2c5f85dab4a15861e7af17ff38"],["c","a113f8a308fbb9948d5676adf5798820"],["t","bdcc29e5f78fd8cfd3864fa3154df012"],["p","5ab86b16b054c9e8ea08ded60532f1b3"],["c","c6ad918da1381e3b77b7e7a4c093edad"],["t","6abeed93f262daae811e5a7b5174c2e1"],["p","28853c259fc6a60a7894857f60bad4c6"],["c","78e9bfa90310c48f092b9eca5724e48c"],["t","2a596d5cea8e2ab2d112c1a89ad18bb6"],["p","779ba7876b6b59e0b1f31dd172bd9832"],["c","e7928b7feff6e84bd280a7757628afe3"],["t","3ef7bf3b871112f2ddfd41cd14b37cc9"]]},{"i":"bind-9d831946-4ff3-43c0-93d0-f911f4bd59f5","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","f":"folder-b115f7eb-9930-4f54-a5bf-21d07a8fa188","x":[["p","08ba0db6ab18f1e48ac9ce083d4a11b4"],["c","92a0eabb7b720fd9fd0d83cdbebd7859"],["t","17f77b89ea4c46f3bca59a06b23e73d5"],["p","5d977024b1d0b250fe3d363fdc347267"],["c","54b0ff3745d41627f5c871e903007312"],["t","1e0816519dbe8046b9dfe736bb6808dd"],["p","4c6fa4112a96c1dcf7c45a1d418940be"],["c","525dcb77c4a0024e200feaf63c878ef0"],["t","cc933a02dbf32afd3506378a0509728e"],["p","0dc43e8977bc8ee6a2f4d26613714cc1"],["c","6326ce021f135f8bff342cafb09666a2"],["t","382df6255244d24d25968ed0e33a72bf"],["p","de302d2074a0d9504909324a555fe734"],["c","93d8e58c3538c77b8de2959690a05467"],["t","e2b861d70c658e32093960f5621d434d"]]},{"i":"bind-29923e99-9152-48a1-a7b5-24b5660953c3","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","f":"folder-b115f7eb-9930-4f54-a5bf-21d07a8fa188","x":[["p","557c2ec757470a0599ce6cbd5b007338"],["c","6b22e3a2bb0dc167ed9c3cd015537732"],["t","462d12bae7acc847a307272cdfec9b7e"],["p","5a5dfff9fd55c7ad8d5f9a0e1a874dd8"],["c","840298904a7a3bdb5f37f7091a73ffe9"],["t","23535ff54c7324e5133e168155cef67c"],["p","a32736c91addcd46b4f2429147d009aa"],["c","c181df40d065cde2ec6feb105f4fafa5"],["t","62e4bc9d02458c1cf9b1d1b0ea47de0c"],["p","7cec35a1d18d5484324acfcf2dc6708c"],["c","c1bfc7e8352baa58771760f814b33720"],["t","6f51fd16c9edce2f7d9033453066bab9"],["p","9213f78e9ac5c799e5adaf9a8c4c269b"],["c","8d2197f11191e23d583e590961c398dc"],["t","dbf43cc5ae26c1e7b52a84fd8fe32764"]]},{"i":"bind-e3ff23de-d868-4618-a32a-3e5d44c4a8e2","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":null,"x":[["p","debefb2f673607b023bb83576c72c15d"],["c","7a9a80e8075ebb61eafac21ce9693594"],["t","e05c4fbabcc99f30204a10751fce1e64"],["p","a26ae6620189d789823bf74a2bf2c604"],["c","9b32683d7eb3d9fdf7ce33846f6b944c"],["t","aace3c32d773127ad9bde54b8c686bec"],["p","3a3d59c410684033ddab2e0c234df90f"],["c","d745d3241a63833c5a3d5ed6e164500e"],["t","dac3053c3480f78a4fc75ac4cdf2e052"],["p","98bec1a15df135ebb0c7e8c7d2a93a98"],["c","f8df4d45b96c21caa2388bdd36d56651"],["t","1535e58c12d60f8d70f148f4b504cb51"],["p","508743ab8e26d5b53e9e29fd26dfb055"],["c","9230ebe3d69838adb32f796a7b1469a3"],["t","1f0497dbb348493e1b2ed2d3aaf9c6f4"]]},{"i":"bind-ffa95fc5-e9be-4e20-b37b-b61eda4236d8","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":null,"x":[["p","670d3c3d7fb21196792288f935728e9b"],["c","d85df8e793a3e6170646314769f8f63c"],["t","d0e30e4e2d687a7d5225c19fbc069df7"],["p","fa1c9af08481ca99585515233263a508"],["c","3e0c1028ccb3b1a17302beeb61d1b191"],["t","38a8a7dc03a42434c709864323d9cffa"],["p","123250628612dff4c33c972f791a1f7d"],["c","c039356d9acd0364466be9e7eed61c45"],["t","8c622abf79602947ce42e8bfb7455953"],["p","f845866dc1079fe77fe713242e0b205d"],["c","1354b24dcc3b5a4b21b2ed5e9cbb2ae2"],["t","fa0e0057b34220e3e23c97579f60ae75"],["p","534cbe5c29eca66d0aa701fd5383922e"],["c","9dee9a5bcac3a83913e9a2fbd940e1ac"],["t","2bf456d600ca1ca170208bce3687b5d4"]]},{"i":"bind-659b264a-8eeb-4ed9-9efe-5c48ac7ef910","c":"category-76f93b88-296a-43d9-ba14-3dc762416b0c","f":null,"x":[["p","a27b138370bd161e19c32d970d213183"],["c","dbad2a5d2e1dee662fd423cb9c9cf235"],["t","ed5d16538375518a70354d7845dd35ab"],["p","a348c446358ef9e36b5cdf7571d81c45"],["c","32de17408b10526a14bd5d0f917d24fb"],["t","a4718f984a589a5e829f137cf3e1533b"],["p","73f0d52d1d0f7d8753e7050bf150a041"],["c","9b3794977e0fed7b1f9e4a67f3856748"],["t","bd05e07745f063af38158fa038faf638"],["p","58d56cd5d0755bf5bf104ba76d4163ba"],["c","47a40e42138f5a26e861e9e74da944ca"],["t","bdb94bebc1e92f8287657219fa789767"],["p","7dd7a3552d3c0c78da6f2a75b7695bfa"],["c","fa724a81297ffa26078b194e08704157"],["t","f57f833b3917b68c9fb77014a947a06c"]]},{"i":"bind-8c410cf4-be9c-4457-bcb7-64c4864c90c4","c":"category-3778f950-5c85-466e-9cbc-d3d49ca6f950","f":"folder-dfa899db-a6eb-445f-90eb-d6f6766ede48","x":[["p","715cbc99874429151c4d4256cb19d74e"],["c","568a521c0212ec7f20dfd56f8d4e22c3"],["t","172bdca9aaab6e13691ccbb176d093bd"],["p","3f348ec474171ac9363ac31dcfb32509"],["c","7bf4ad20349f07654ce5adbab7c6dd74"],["t","cd6637c85bad3c3d3e9d76e7237ab8d1"],["p","97d57a66b0d7583510176dcff17bf27f"],["c","94cdb9bde61f0c24607602a85c3a5f93"],["t","be752ffab193c47a48cd5b930f1f3569"],["p","f98e77429e997d625b9d70574833b0f6"],["c","e2b83ff7ae93d879ad4fe9e2b552db19"],["t","7e8e76b8de6655ef2d0caecb09509155"],["p","0c491c0a75bd9966408aadf9dbb59674"],["c","e4f80f88b27ef3da2da8b922775e4ece"],["t","efe0d5dae0ed86635a5655daeb7c9421"]]},{"i":"bind-39c08ca2-d2be-4d46-a3eb-0901be196cef","c":"category-3778f950-5c85-466e-9cbc-d3d49ca6f950","f":null,"x":[["p","05434e72406b199b27ae90572089544e"],["c","67ef2d38dc9999cf9f9e164ad2ce2e39"],["t","d31679dc25685d91e49512206c3ee3f2"],["p","d2cf393c9d251ffaf9a3e8650c255982"],["c","abee67e234fe418ede6435d1711c71a7"],["t","f93b2a100bc7836e360a8d598754367a"],["p","2ece118da0c95111ccb0fe75f4166b7b"],["c","14670bd3ffb8ebac7814f33e87c2dde7"],["t","3ce87af0639fde492182d3a77b0cf2b0"],["p","c380da1957b0e30bbf56566e4fa53ce2"],["c","94aef7d29505f2769617efdc87fa6242"],["t","7cf4652c5fd3944165997714f4fb916c"],["p","a1f693c2fceb839892b607142454efb3"],["c","67889b4aa208eff8072285a2f2fa406b"],["t","3b9da926a69b08ce537a4e565530a803"]]},{"i":"bind-f8531a8e-aaaa-4018-8de8-c852f9d9c58f","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":null,"x":[["p","f2c8578df04dd0b69b3a7850a39ba8c6"],["c","25b5802e7e69db623a704972d8bbf37c"],["t","e60ac3180c78b7467886f13ec11f716a"],["p","85a96ce5d51d02f1379b4a2fef18a0fe"],["c","cdb4fbf8ee8225d3837bca6a8a5365a1"],["t","1cf22d8f4d7a44e28e2b88e10afba4fe"],["p","54e5139391f047f60b274b5e9a806099"],["c","61ee81426edd35c3f5239ec944d167e0"],["t","38df25ef6ef83923461942cdf12fb376"],["p","52b152216faa4f581c73ad804434d4f9"],["c","0acb6c9240b5de79398b29aa6c1f9b08"],["t","291b7f7ee22cd64e732da345779bc83d"],["p","1235e42a50e59a389f2f69dced9428d7"],["c","dffb10270828ecdb31ad0dc27fdeca26"],["t","265b92f509379022f10d543de8674f26"]]},{"i":"bind-c615b3cd-eee1-4c08-8d5e-596667875bef","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":null,"x":[["p","f6d2d91260370d38444350bc8fe87794"],["c","54c5956bf8fce26046f2a4da7ea81cb6"],["t","748a9da1a1e69eeee2186bade902d6cb"],["p","2208a65b822712ca184a8733f1f97789"],["c","d8dfbb01f4c4062cdb2e1da51a15af5e"],["t","8a66e7d1c32a1d09f3d81e49471604e0"],["p","07e26e600e0a1fd106536443277f9ea2"],["c","d7bddc0c7051081c1696f8f67faf17d2"],["t","8572486a820de9774c9ccfcfb62bc760"],["p","22661a43daa35022a7185b8c6de3b0a7"],["c","79e03563eaf7a3bef23a7ee3dde9dfa0"],["t","c0e41872295afef5ae1c023776161725"],["p","f74d7d20e3fdd46456f2dde477fc86f1"],["c","17db9dd3a2ea3c7db103812c1f8b5357"],["t","bedc71ea811eb83927c1d732eab9dc7d"]]},{"i":"bind-b58f3d94-f7b3-4098-914a-d3297d041182","c":"category-76f93b88-296a-43d9-ba14-3dc762416b0c","f":null,"x":[["p","646e86595b84f1240996112159dff20a"],["c","194129132edb21d3cd52751a2aaa837e"],["t","a30722bda21d356f68684b872da3bcdb"],["p","42bb0e3644e86081b6feefd804335094"],["c","42e909d92a4dcef7b0a37218159227df"],["t","9138a4872cb4f2dacf7d323853e89603"],["p","852944f9768167768415472b37add00e"],["c","1079820ab62eae44961360d1dc878032"],["t","b2dfd0126932c46c483d8c9524e68926"],["p","f6a2592ba7332fb2739aa8e4d916c078"],["c","653cebbdb65ff6c38eaf325ad61f5e64"],["t","7318cd1f0d1cb8d4c6c2631d72043a1b"],["p","f8024082d72e3e2f0a09b64e236800ea"],["c","fecf982095592800cdef87dbf72de9dd"],["t","ee628bedabeee7fd0577a266bad67150"]]},{"i":"bind-ae0d8677-bb03-4368-b054-efd8e3704a2f","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","f":null,"x":[["p","f328a3bdf195cbd3073b9b23b61cd2e5"],["c","5b7f7a6a8a354d3c24ebaff4cbb390cb"],["t","7d70c230ae00cc2865169ec2910b35c3"],["p","d6b0739f961ce6b5048e3c7e873b471b"],["c","b674a59cdade109f138c0ab42482eb67"],["t","d92c551fdd364358ec7db5b4f4f512cf"],["p","c005271eee29a7b17073105cf7589e8b"],["c","224835823aeeb23f1ab6bdccebe18ab0"],["t","f76f929e1c8e101286d6f184fd9fd4d5"],["p","5249b2c5790e4de84f9af1b2182551b7"],["c","278dfe95ddf71e3c3df779716e8041d9"],["t","f313cc026cce79a3e3b8683de6384da0"],["p","72a4fb975eb8e8dc4111c106bb23f94d"],["c","e4631cc88be5f060e8c95e16b0b106f0"],["t","0ed9cb7d10c08d6827cb3afa133165c2"]]},{"i":"bind-01689d1f-a853-4e00-9f2d-f7c0fb23edef","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-a8ddb304-4397-4487-b537-0cd65330a25e","x":[["p","844d93b4fb9f9ce4b1dd5182dadd3bb5"],["c","95ca1e2ef76712c47192b23c94532f56"],["t","c898f2c4f2858f06d824929020086e6d"],["p","d229410bf456403df07a57b6a9b466f5"],["c","1537bf7bcbb97c839b4474b12325b50d"],["t","fbe2854e56cd9057c9bc4e784dd778e0"],["p","fb030e11565ef1382add1d63bab62f12"],["c","96364fccb782081a79ab354a403c4282"],["t","8c7448252fab02f0516d3496d2a8d691"],["p","84294684cfb1cda182e67748aca4df9a"],["c","56f43e0dbcbe76b5cd0950a91bbba898"],["t","65057986a999a05fb4a0909ab5f0260f"],["p","febca7cbb28829d978b26ab3c6bf781c"],["c","12ddd174f4aac6f4f0476f0907f07419"],["t","0f14bbfba73fd4ce13912dda257ec71a"]]},{"i":"bind-9ea5426c-39bb-45bd-8ffe-d0a8f8ec04a7","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":"folder-0b79001a-490b-4374-8fca-696664887ab5","x":[["p","83f4afd42c7c526c72bb3a6593b3985a"],["c","b09de66e9382181337c50c14e602e351"],["t","e781f5d2dea303e530711e7c9f2ba4bf"],["p","a05fef7e26617ee39703c811642a8fdc"],["c","91d3a77e2dc0fbd2270251617ab477a4"],["t","87e5cd4fbf0a2c791df81f61d5074eb9"],["p","3baf6f28c548922c0aa24ce45a382724"],["c","f6fb7447477ffc706a2b9f52ec9b0d80"],["t","4c210ffa3e03104285aadcfd36bb8d28"],["p","aabc878b86a23c8c05843be95aa3ef9d"],["c","ac718693c0fa8268d67aff6c2cf313ce"],["t","8cbce8e70d9064ec237b9947d45d3fd5"],["p","d4f043297105593bc453dc9eba7bcd43"],["c","723297af051666a41580cc999d1f1f7a"],["t","06686004f38656f3ef581334436b9558"]]},{"i":"bind-89a9575c-09f3-493e-bea4-5881a1aa1f24","c":"category-76f93b88-296a-43d9-ba14-3dc762416b0c","f":null,"x":[["p","fd8764f81d5ab89dcd148c1188e355ac"],["c","f7d3d6badc903690d6d97c2d12ff5184"],["t","c14ff30835941eb813137c8ec5e7e1a1"],["p","b0c138405868aa181e49f34bfd1bc027"],["c","fc4859f92534f48e6bb1697294fc547b"],["t","95dadc2e5e20fbeee3975cf8a90df9dd"],["p","85e6e70c4a5a8a5323ac98bed2baaabc"],["c","6195a4bc4b52ef57a3137e0f7cbe1950"],["t","ccab0f072f883a897c0dec8ab211497e"],["p","3b2a77619d4d3a727fb1cfa1a60762fa"],["c","e4fb2cc2f9b543b735cb1d7650de2a40"],["t","4369b3b9a23ce1b2be35677110123a3c"],["p","520e6ba89e75f00576cfb18f05e1d116"],["c","686eb539c9e452348dbbd7b70b8b1ff9"],["t","dcf440a92dc37e053bb711c8f5a0d45b"]]},{"i":"bind-ab902209-f79a-418b-b9cc-15851f67ed0d","c":"category-07464f26-55ef-40f2-ba35-43a87cdc14db","f":"folder-26e04506-18ba-43ac-96d7-f8152d9fba5d","x":[["p","fbda99a194211cd1fa2e16eba92d9d00"],["c","2f09fa047a2cce3f558cf94258542e39"],["t","2f09fa047a2cce3f558cf94258542e39"],["p","039bb7ad14aa766b3960d556511306c2"],["c","af069ff2f9a89c4b84e9f92f090bc073"],["t","af069ff2f9a89c4b84e9f92f090bc073"],["p","216b899eb518071eb94ecfc38f77ff54"],["c","5841adc64bd5917b3fa0cbcaa1bd2e7f"],["t","5841adc64bd5917b3fa0cbcaa1bd2e7f"],["p","e3af482d22e2172e437bc659d26252fd"],["c","d4eb00c8c5fa7256ee6c61c98e92bdeb"],["t","d4eb00c8c5fa7256ee6c61c98e92bdeb"],["p","40c3c2767a1ccbe961283776553c8777"],["c","2d586c876250a6dfb8ef923fa63a9b54"],["t","2d586c876250a6dfb8ef923fa63a9b54"]]},{"i":"bind-29547e20-06fd-419c-bba9-802fc2b29a9e","c":"category-07464f26-55ef-40f2-ba35-43a87cdc14db","f":"folder-26e04506-18ba-43ac-96d7-f8152d9fba5d","x":[["p","abc761964312cda6f4f4e17faca8dc47"],["c","3df380d0a5e03ae23f2a4729278ca2f1"],["t","3df380d0a5e03ae23f2a4729278ca2f1"],["p","217411da22a8aef45f2db51daee1ed19"],["c","3f81b97178b8843bd0c5df97144a40f5"],["t","3f81b97178b8843bd0c5df97144a40f5"],["p","1643528864f6daa98d2b74088b9a2c99"],["c","97d091eefb2a1938ceb671aeeb9c8b62"],["t","97d091eefb2a1938ceb671aeeb9c8b62"],["p","4b093491229a981d6c3ab27771853047"],["c","4b77bf74c166e8709ab4c87056f8f294"],["t","4b77bf74c166e8709ab4c87056f8f294"],["p","61a1f6ba2840d018638ad1a07691a159"],["c","7885fe7fa766e66f081821b5943f46cd"],["t","7885fe7fa766e66f081821b5943f46cd"]]},{"i":"bind-00f5208c-f8ae-4377-929f-5ecfe75e245c","c":"category-07464f26-55ef-40f2-ba35-43a87cdc14db","f":"folder-f096d86f-12b2-421e-a9c8-d6f9c0d27d97","x":[["p","ddb8a5a32acdcc7cd590a4811eff35f9"],["c","133c3720bbc464ed3daddfed1e4a1547"],["t","133c3720bbc464ed3daddfed1e4a1547"]]},{"i":"bind-253bcd60-f443-41b1-ad5f-ed4b56e83164","c":"category-07464f26-55ef-40f2-ba35-43a87cdc14db","f":"folder-c57ec306-3997-44bd-9b36-78f647d6dffb","x":[["p","8f5aa654ae4fea017c84e0c285ff18f5"],["c","06f7ff4bac1bd05b566f772e9b7217a6"],["t","06f7ff4bac1bd05b566f772e9b7217a6"],["p","ebe1fcb9f9b4f4f692de070934d5e0a2"],["c","d0baf8cdfb48209101de3066f2f7fe23"],["t","81585af2cb07955f2e06a09cc7e229a6"],["p","3e6c8a66052e05cd100850531cf24fe1"],["c","a07dc491fc3d427d9d81e34119114a90"],["t","9eee1417d3d501c4d87fad8c5da80da9"],["p","c34e91f1be77f4591e7a21457cc0aec0"],["c","70196d020c99408b9f38884cc86ff4bf"],["t","34642ee5bfcaceac5c8d5370d5ad608e"],["p","8acf01e3e28e13c79c1c22d403bf926d"],["c","d20cc55b42f4e0437b23b5b53af5ed8c"],["t","a9bec46a95b3225f718ba33d46cb7e56"]]},{"i":"bind-ad373df7-3886-4ed2-a98e-952ff7e78525","c":"category-07464f26-55ef-40f2-ba35-43a87cdc14db","f":"folder-c57ec306-3997-44bd-9b36-78f647d6dffb","x":[["p","e11db4b87c64f9b86d6d25595cc643af"],["c","00f7e7e74576e0389551ef724132cadd"],["t","00f7e7e74576e0389551ef724132cadd"],["p","7ac1d9fa09165267df246788961f511d"],["c","8d00a33aecbb57e42d404400e8b26611"],["t","81585af2cb07955f2e06a09cc7e229a6"],["p","3aed67700869ee42df3acdeb63f3fa6e"],["c","a9196833813a3f508bc8a9993216e8c1"],["t","9eee1417d3d501c4d87fad8c5da80da9"],["p","95120cf0c787c95391d28311754e9718"],["c","8eb2c2c3f59716c6fd06d4ff62d21599"],["t","34642ee5bfcaceac5c8d5370d5ad608e"],["p","b4620ef5be51b5cbf6f527b892cba7cc"],["c","3354c7395ab71507cd95f9d21afb5a57"],["t","a9bec46a95b3225f718ba33d46cb7e56"]]},{"i":"bind-012c754b-2b64-4bc9-bb74-2b6ba693c5ae","c":"category-07464f26-55ef-40f2-ba35-43a87cdc14db","f":"folder-c57ec306-3997-44bd-9b36-78f647d6dffb","x":[["p","da2e2f4baf1246b013bcdb2e227ebae0"],["c","a2af717df877fe0e9c2931fb2ffc0d4f"],["t","a2af717df877fe0e9c2931fb2ffc0d4f"],["p","819b7f6c6dc27df62453a377f4e9c2a8"],["c","9691f097d2a03511265d9c7642cdbd33"],["t","9691f097d2a03511265d9c7642cdbd33"],["p","76100aa906bf61a87885ff1feceff011"],["c","f996de3b2638ab7a3d84d1acdb69ef84"],["t","f996de3b2638ab7a3d84d1acdb69ef84"],["p","7ca78c191e735239a2303956c95f1e09"],["c","1ada5631008b7fed5a18714f47087882"],["t","1ada5631008b7fed5a18714f47087882"],["p","78169122815410336465b6064c402126"],["c","6e77da6d717a1adfb5cf8ea0f3bee2e7"],["t","6e77da6d717a1adfb5cf8ea0f3bee2e7"]]},{"i":"bind-c83cfa7b-b6fd-4b82-9ca8-67c23fb03aac","c":"category-07464f26-55ef-40f2-ba35-43a87cdc14db","f":"folder-c57ec306-3997-44bd-9b36-78f647d6dffb","x":[["p","90a610b98474bea3b2436ec6b426ecc9"],["c","98ca13e42539129be57c3b4101ef1d05"],["t","e4d24f5472e9d09edb5c902404d543f4"],["p","cbea5cd1a8e682f62ad22277e6e1e364"],["c","1f93bd6cd359884e4f7bcfc412b106ea"],["t","1f93bd6cd359884e4f7bcfc412b106ea"],["p","0fbe0143ccbc2678d2b664a35651c1d9"],["c","61e731c879a9658e9d221529ad65538f"],["t","61e731c879a9658e9d221529ad65538f"],["p","5333be7e9018748e027a9b27b67ccf57"],["c","cd454db7a75f6113341f911cdd1bb496"],["t","cd454db7a75f6113341f911cdd1bb496"]]},{"i":"bind-7a3a1bb9-30dc-4f61-8386-81b829a4154c","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":"folder-c1c4699a-676d-438f-b797-b434534e6cfd","x":[["p","6f331fb764d5149051b559a5e887f124"],["c","2e783165a19d5a6fd8c4cb20fbbfe84d"],["t","06c5567c92103b91dcd656904fa9f296"],["t","bdc4466350f72e44793f5eef6564df49"]]},{"i":"bind-2987ca9d-8d64-48b1-9f81-5b3ffe5baf70","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":"folder-0b79001a-490b-4374-8fca-696664887ab5","x":[["p","d7caa3455713ce8e8f548e2622a5b518"],["c","798097cbb22a376886f52d7ce8b8333e"],["t","0f46f6827840f509b00e00afd73958b9"],["t","91acc4c795f8e8ffe6098b7839bc8803"]]},{"i":"bind-619ef29d-d6d6-43a4-aee2-8df86d5bb3cc","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":"folder-0b79001a-490b-4374-8fca-696664887ab5","x":[["p","5e15c1bab92a4c0c380598f953223379"],["c","01f929afe44e466d6fc67a035471a8d7"],["t","eed4711a1f8a84ea6ba6493aab87db9c"],["t","4c87ae72c5c13652ef0f049aa2694a5f"]]},{"i":"bind-7fca01a0-0be0-447e-b4b1-f69c5d7247da","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":"folder-0b79001a-490b-4374-8fca-696664887ab5","x":[["p","ef30c07731402b7e3fd741ccfb376793"],["c","0b5790da4712eb0d58f95a7065a4280a"],["t","80d5b0f36af207d0b03f7980ac222249"],["t","6f0e3ced9397f72a42ccb911a447422f"]]},{"i":"bind-7510f25d-ce64-4bb2-a71c-9db45e71330c","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":"folder-c1c4699a-676d-438f-b797-b434534e6cfd","x":[["p","501416e7d12bf5050657d62b252c97e2"],["c","c1d849825027e4da5661994b23e3a051"],["t","54a38b7d2851e966253075afd9793a21"],["p","23d3511aff2e0cc084cf233f7d594f91"],["c","20535695de7f467dca245043ae1ff908"],["t","b58c9b5650f7309b8422585e5170cad0"],["p","5989ca246501a9efa51da1978d00149a"],["c","0901423da6f540bd90f9f8fe8057df43"],["t","deab67d8682f78890f6525f1d0bf24d3"]]},{"i":"bind-066c93ad-5e8b-4585-b6c1-4747602b1d78","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":"folder-c1c4699a-676d-438f-b797-b434534e6cfd","x":[["p","31f557c4a88a7b6d57d16d037671e4ad"],["c","7872d10cb2d36813a0910b1061841dc7"],["t","244875a64f6d045d02293674dc71dc10"],["t","4e3c5283f1c47088282dbb0f40b487fb"]]},{"i":"bind-b328d426-9dbf-420a-ae4a-8aab236d8958","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":"folder-c1c4699a-676d-438f-b797-b434534e6cfd","x":[["p","6a0b1b4a1942201ab0eaacea5b07c871"],["c","9efe8b1e11290737ba4a3410465ef255"],["t","357d713c06065c42ec9bd5c8f70726ee"],["t","42c85b13d6385f71abe7dbd8d41e27c8"]]},{"i":"bind-e1a9d1d2-9bbf-4cd9-aab7-84c98a5ad0b7","c":"category-36b7f946-5326-43f2-a62b-eba98409c329","f":"folder-c1c4699a-676d-438f-b797-b434534e6cfd","x":[["p","ef1442f9a1a714ace7bf1980293cd563"],["c","7b3f637676e68a33b3f81b71891381cf"],["t","08fe1b0b135c5de528e378cc19ca8cde"],["p","308a4cb7f7fb5bf93921a13a57af1f32"],["c","14d8c4cdafb7e5903032f22b0c94482a"],["t","8673b853d20f449e2eb1c04a64a96804"],["t","c88ec453739df5103504a82b775cd79f"]]},{"i":"bind-24f1cfd7-8cc0-4e2c-991b-a1aeed8bb9b7","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":"folder-c1c4699a-676d-438f-b797-b434534e6cfd","x":[["p","bd3c741af9401daa0c19c5c0ac7f27aa"],["c","b2da0def363d8ccf5b69137bd6363b7e"],["t","434761495e343e1e83a7df8a02cd65dc"],["t","1f5e77ff470615bc2b1a3ddf2f69118c"]]},{"i":"bind-901bc2ef-7987-4daf-a2f5-19d5d14e9f56","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-89b3b041-92a3-4816-be40-d604c8ccecd6","x":[["p","ec90f5b7e589c89cb2fb79ca9f42de45"],["c","194fe8307896d211329d57a6f40749b3"],["t","7bd9f325d7c9251d4b3ab43a994347ce"],["p","e15af5dd509edd52ac0bcec1572d9d0c"],["c","76f283d923b47fea0eb50bdb0bed1dcb"],["t","bb290bf98d120d05b407adcd470de89b"],["p","4f44710e58a24852cc6d1d628aa5af9c"],["c","65af5177089d493d61265106b4fb1410"],["t","040d6c5ca76de147a317c6f61e143850"],["p","899367b29bea457f7ac42f8e0621e9bb"],["c","8856ca1efc9f465f42173b97c3cf9a52"],["t","1605f2e9e43c2a4cadaf7b6ff386acfd"]]},{"i":"bind-0fb2a1a5-60d8-4d34-a8d5-1f1b14118311","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":"folder-c1c4699a-676d-438f-b797-b434534e6cfd","x":[["p","b6a370d4dfe34fdab605f18a5b2dffed"],["c","4a6ecbca3a53b36fcea99dcbf93a5d3a"],["t","671ac72724e6a411304d8294e68348f6"],["p","fd24c9342048fc76b04aca6094547601"],["c","12f8fac3ff00ea7b257edefcb2862ba5"],["t","ae97b7ac7df9f79ca22199d3a6474c0a"],["t","cf4e4211f7be193ef96e11cedce51e21"]]},{"i":"bind-7c6f1671-0ad1-45e9-b0ba-5dfa44bca1df","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-c1c4699a-676d-438f-b797-b434534e6cfd","x":[["p","bc674eb942214dcc97a8695e00545924"],["c","65c71e03c6e7d1ed51c5ce0b24de59f7"],["t","e244232dcc0f528a01b7593eb6e6be7b"],["p","f816d49545466dd6f749e6a7986e89e9"],["c","850f9824e55216b3a0ffcb05c3fcbfe4"],["t","e26b8bf32ae6169ba4f2d7af92efb6f2"],["t","74b9f914701085aba765cce7adbefc20"]]},{"i":"bind-de34056c-f8dc-4c9d-840f-5f9ac972d1e6","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":"folder-c1c4699a-676d-438f-b797-b434534e6cfd","x":[["p","68985df2ffec62c2c9ade42e6e1582a7"],["c","e8c3fa2a155bce1f69d93cd0fc80d29b"],["t","4fa3406cffd9b464dfe5dc68c0ddd008"],["p","e87d7c33424dce0b56f1ee218931bfc4"],["c","165a1c4fb7126ba89582053fc60901ea"],["t","e9d4d9bcc5596b08f86eca6846bd4f24"],["p","5121b4fdd60cd581382a5c8a0748174b"],["c","dc36f7bd5ff7ad25a76de9b943426349"],["t","00242b8e990680dc7a0f61398ee28cd4"],["t","724a185753b38b6460b3fc652894e554"]]},{"i":"bind-a6f54b50-6348-445e-982d-db2dea6e377e","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":null,"x":[["p","b1e3a41984e057c590ed7ec414bd8a7f"],["c","5fdd0c991a8011476df9bfa26c075783"],["t","c731bdf0d33bae83404671768e878799"],["p","0c1461d004d4626ef47022d2ed20e974"],["c","03d48214fac847c295b935f086b0c51a"],["t","d78d3afbf139d1fd9ed4685dc0a39257"],["p","d269a70483865d2928cc8b53c6eaaedd"],["c","aabe58c5066afb637af18359478232c0"],["t","828fdbd839238bd6abe95fd28ac26bb2"],["p","8beee18d490724ce159bbbdddb5fb719"],["c","5716dff5de385f8d131a8a9fd06d99b3"],["t","f032ea8f4fca750b16c87f92875d9d5d"],["p","e0659314960af7e39495d10c744f900c"],["c","8c3012ec6f8aa522f69e67dd6ddae88d"],["t","7fd1b8e2fc24f3161fdf58c56e9ffa34"]]},{"i":"bind-4c8ab5c8-da30-4b7d-a740-6dbd225645c5","c":"category-76f93b88-296a-43d9-ba14-3dc762416b0c","f":null,"x":[["p","dcbf2f2435e0a5f59c8fe4604de48144"],["c","9f14687ffc171b3fdeb150086e9d2cb7"],["t","62c8e98adbb8f26473ddd9dd86dff4d9"],["p","1b93c8f91a789c3ee896281ded596b13"],["c","8bcd26a50dd3e22b0466bdcd227f6824"],["t","287e539d01ed872427383df827178eca"],["p","3b47e8f989d97f8db5970169860d86af"],["c","f71e3eb17b037b07bc39f8af2d524266"],["t","5e7385c30392a3289b27f3cd245d67e3"],["p","fdbe4c5c4f98cec3a21fa9ade937f3dc"],["c","a0c19778a82e060b2761fe0e8cf1f277"],["t","bcd337cf54b1873f9ddb6609b4bd81b9"],["p","d6222df8e0a417b6d491b6b0792032db"],["c","52ca094b41faaf2be855e7c918e65494"],["t","450ea6d5f11ae197082e0b8218df6c82"]]},{"i":"bind-1f56bae4-cace-4a60-946c-f68c5e66f8ee","c":"category-3778f950-5c85-466e-9cbc-d3d49ca6f950","f":null,"x":[["p","85c879702e175094bdaae39402ff5218"],["c","52fdb68a17070f787221e99ed81385b1"],["t","fe702e0a1dcdef974fc3c2b5c689d836"],["p","4362675838bd6fa720d2d819cc280669"],["c","bcc05f47e3bf8aceb9b6e8ce3c441bf4"],["t","970272b181c90c3fd18099aec3cadd1e"],["p","5c3d4b44f48399495abdc21cfaf756b0"],["c","bf48517b60eb6bb7dcc3d23e29f42b44"],["t","30b13ec9c9494703ba7088a908fff857"],["p","37eadf75c6d6742bc53668e278ff0125"],["c","3154757d74a875db07959626ecaa6e6f"],["t","58d108a251699309ee49bce94624c6ad"],["p","3050c3e9cba89c89e70711fae3115da6"],["c","1345f52574c9bee945cc5ee155d263e4"],["t","05a5643a6ccf0262428a480a03f9555d"]]},{"i":"bind-3c477739-5e58-4af8-ba0e-e2421afcc4ed","c":"category-89c7873b-667d-4312-af47-22fd41cb3782","f":null,"x":[["p","4338c672132e5fbe427cf160be3d94b9"],["c","53fe391a6861fef6aafe4f4b168bc49c"],["t","093efd75bf237c81ffa5e0efe5a9c73b"],["p","8e0c08998d0650921ee56e6064b3d29e"],["c","b5a807804b6f8f2319c7b62e19d49cc3"],["t","6e3e2a39504dacd128a3f6088db5900e"],["p","ae77a69a488e0bdd91910fed63f1f779"],["c","026beae9947daadd63e777d64dcd132f"],["t","65e50a12f327e535bf7a4e96bff44945"],["p","845a2496ed158a8e0e88cec548858f78"],["c","da140712ba698de995aa6d08ddbba07c"],["t","9f6d5f63472e0feef3b9dece8ed8bbfb"],["p","7927f9ffe50b70098bd50c3b6d9bd696"],["c","415c3b0745ff5cd708d5b3fd01a8c5e5"],["t","23816da645ef6072ee1dc9c9daee7bd5"]]},{"i":"bind-250c3937-1b79-450b-82b1-0f449e261f6e","c":"category-89c7873b-667d-4312-af47-22fd41cb3782","f":null,"x":[["p","90578619fe6e779c4f5cd0a856e0e113"],["c","b8d07a9567dd60d68a5cb452d0cb494f"],["t","a679e0103e1a004c7147b75473bb70f4"],["p","a667fe91fc31ad76a19c58af8e58566f"],["c","3be74f18209af2e9445f056447c780de"],["t","ef429ac5944cb4feafb4cbbebb8f292d"],["p","29c45213a428e87204471fef653b988c"],["c","e7ea2a751362f5551ecc1c4d85fb0d44"],["t","dc1d4e05b44af1c88a5713c85405be65"],["p","9a59c1461c2b7b58c3f63fd1cb428860"],["c","d7e1469cbf9eefb06aa46cce6b1b16ac"],["t","9420b4c8ee4e6516a10d2b74aaa32362"],["p","36d51a438e4dbbec7d13aea1f77cd955"],["c","a69ea3075b34ce78c6363ff1f85ba030"],["t","2ccf73c1cd94d2f205a833df93af1cb8"]]},{"i":"bind-f250ab0d-089c-497f-ad74-85f8bee0061f","c":"category-3778f950-5c85-466e-9cbc-d3d49ca6f950","f":null,"x":[["p","d4698cb58acab2d53d5a3518a6c92fe5"],["c","e63d8fde6c7e16178d2f295653681267"],["t","092d053edd06af9d35a0f63dfe8f8574"],["p","986f8eda4f8ee85f097e8a03d05e5fed"],["c","2a637eb442badfccb8f38fb31e963739"],["t","c7c7f5d25bb7ea8206f45c99923bd940"],["p","321abfb23c8bf4f1e697a7bb958ad91e"],["c","f3255aa358da91d911a4f51306e435d8"],["t","768caabc45269348be00116242f60beb"],["p","8bc8df43948ca8e8603c861f6b3ea29b"],["c","98e413d2e551c661932c6b6a054b09b1"],["t","3d2c7020cbf04ae95953ec0ead85ad47"],["p","67938460d8a68f68b86652ddc0aee548"],["c","3315d8b0afbdafe1266b770961a22691"],["t","15f6ca9f7e553860fcd6e0a37c99ca82"]]},{"i":"bind-99e056c8-21cb-4395-bd4c-c92d1833dd4b","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-0d7a2ca1-7d81-4c6e-98c7-5ccd8f45705f","x":[["p","6dfae313655e9a2e55343be6781e8a48"],["c","67bae106ecc6a24f68184038a13ad983"],["t","fe0bcfbb5e141d758c29a02daf1486af"],["p","4115bc5a9279d78f3412c729331fd86f"],["c","0dc544de30f3c7683517ea607e288ff1"],["t","eba5266b44ee5f68ee7983418b6a6f86"],["p","de9864e43c2e81032b4f1c916ad732bc"],["c","3e7a96b35d8f5ced81a498f2dc50809f"],["t","030e0c24729178ba75ad76a6edb29dcc"],["p","d45eeb3271fed00e417e2260afbe8db4"],["c","21a7902b2c0440cf4fbb46daa2b74bac"],["t","abdaf62de3165cde5d2d06ef36ca6c56"],["p","5385fb9aa04a394970f52a63f12c5410"],["c","d002f5b965ca09a16ca144ee96f1632f"],["t","4461d3e142c67e032d4003d75d327161"]]},{"i":"bind-52c190ad-d02a-445b-a187-d3a826a28aec","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":"folder-0b5cca6e-3314-4355-b662-66f032b4ffdd","x":[["p","934078fc2a9ebd7c623648c0b6cfb593"],["c","200230284c8651c4b23eb1a5eadf2644"],["t","ac27d6477ac68771866155926dcc2ac1"],["p","25d4c1caef82cee9eb88553440c0fb5f"],["c","3412a461862352fcdc3e7284a996ad18"],["t","f387cddd091662ea7a21270de5ac43bc"],["p","773f1e1e55cc0db894fa5b4e8e3bef10"],["c","cd42def0ab4eab4e7571766808ea8e81"],["t","3e934ce8f084af681dee42820b170727"],["p","309ebce75d1fbd97774e96ecb73f3eb9"],["c","733520a106d34f6ca32239ca0f8de401"],["t","5de4a395d2baee9770483acb0cb56376"],["p","58aabfcf8b0539febaf0c44d222e555e"],["c","b53919cb521953019cc55448760dd8cb"],["t","18838f138a30c471cf4de1b92141d6e1"]]},{"i":"bind-853c741d-8e3b-40ce-8565-0fc035228513","c":"category-c6d02ac8-efc4-4952-b24d-b67f17e42ece","f":null,"x":[["p","5de74c6663ae109ddd674d96fee88286"],["c","e8b37d3587e48a8a95f93e06ad5f2e3f"],["t","80b1b632ea05209f566a2c20910ccffd"],["p","fade7a62c2fb5822446d97959bca9ca1"],["c","e1922f28702a5287799c77b4d6f00d06"],["t","78554ebe948f9e8c331ac4bb6027e3a5"],["p","851c5593795d25b0c5003b3af0109e52"],["c","5bf31f251d2443e1e64b7a16d99f27db"],["t","f56e3a3e0f17e8cfdc4bfed465e4dca6"],["p","d92b709132bc427158c98f53afc3568c"],["c","bed1231d8e6f69b3a4387a18bd1830ef"],["t","b64a3cb6a639b54290a61f3cdc4c112e"],["p","feecba6e8e95b7298851e5367b5085e5"],["c","92ce8e5def940f6979a774e01af787b0"],["t","1a8665fae9061d0ae270913a701b342b"]]},{"i":"bind-aad81e96-c403-4168-8f0e-3bcec9c9f3af","c":"category-07464f26-55ef-40f2-ba35-43a87cdc14db","f":"folder-f096d86f-12b2-421e-a9c8-d6f9c0d27d97","x":[["p","17a00d2c3dceb3a940decf1d7a596792"],["c","d917b9aaca209fda7bceaac73ed8f843"],["t","d917b9aaca209fda7bceaac73ed8f843"]]},{"i":"bind-a4324cea-97ac-47cb-89ac-aca1181ff32d","c":"category-20e0cc02-23d7-42cf-807b-c3dd40e804c2","f":null,"x":[["p","1b5913e54de77df952c582c9b0b58eab"],["c","c47ea0dd49be90ad100e0de0d713738c"],["t","127704b6e951c6c8cc334401004a5d6a"],["p","c1b889625afb9ee85d51b3a19f197472"],["c","e484831d26cb1c68457d3d9687279ced"],["t","1764bf0a428c94c04c4c6cda8aeb2d0a"],["p","dd07fbb613840a0b087a279db82d70e3"],["c","a5a30ea6b14005744ae5c39a5c9e4c0e"],["t","7d47782f7de9a390e909451260c8fa20"],["p","f6e74564fcd653971d920cc304eacf80"],["c","b71584ee004c9f0aa7716a755b72208d"],["t","1278b8a3a9884b8be28cd9119573600b"],["p","48546c1a8c3530c602b0f3f31f592d2f"],["c","18649916c32adb3ad99c5573e17bc040"],["t","8e2c4b83d5dd3ec809122fc57b82efb8"]]},{"i":"bind-0a2881b7-f446-4b92-85d2-af0c7d362913","c":"category-aedb1a02-13b7-4a24-b2da-60af508c51c1","f":null,"x":[["p","ba8416bca62c3c3a0f3fea769c897be4"],["c","2a13de1b82289979bb0771a5211e9149"],["t","8cc92b738c4c8228b060419984ac16bf"],["p","5bb802955ca8210481d7b8a804eec33d"],["c","6e0ae713f949e5ce2a075c2c53aa35eb"],["t","c8d5c55de1959cadad90b2bd26c15d0a"],["p","2e908ea1b88e5f86f46d72f604acba90"],["c","6006ac0904563e14fed5cb22a6cdd0a6"],["t","d63ca51595ebe99664553689f02a3634"],["p","a7ad44be00d2c2d8416c89666b320950"],["c","f5a01dc9824c24757306916cf03aff9e"],["t","0fec144805cf53305c47a452f7bff7fa"],["p","b63a8fd34f5657aaeb69470a8c121663"],["c","fcb5af71070e40acf3073065d86c9101"],["t","5dc4a9ea3f7eb6c3086005c903e10738"]]}]}$supportos_legacy_knowledge$::jsonb;
 mapping_run constant text := '20260925040616';
 binds_before bigint;
 binds_after bigint;
 categories_inserted integer;
 folders_inserted integer;
 matched_count integer;
 changed_count integer;
 legacy_summary jsonb;
 database_summary jsonb;
 ambiguous_report jsonb;
begin
 select count(*) into binds_before
 from public.supportos_binds;

 create temporary table legacy_bind_map (
  legacy_bind_id text primary key,
  category_id text not null,
  folder_id text,
  identifiers jsonb not null
 ) on commit drop;

 insert into legacy_bind_map (legacy_bind_id, category_id, folder_id, identifiers)
 select
  bind->>'i',
  bind->>'c',
  nullif(bind->>'f', ''),
  coalesce(bind->'x', '[]'::jsonb)
 from jsonb_array_elements(legacy_data->'b') bind
 where nullif(bind->>'i', '') is not null
  and nullif(bind->>'c', '') is not null;

 create temporary table legacy_identifiers on commit drop as
 select distinct
  legacy.legacy_bind_id,
  identifier->>0 as kind,
  identifier->>1 as identifier
 from legacy_bind_map legacy
 cross join lateral jsonb_array_elements(legacy.identifiers) identifier
 where identifier->>0 in ('p', 'c', 't')
  and length(identifier->>1) = 32;

 create index on legacy_identifiers (kind, identifier);
 create index on legacy_identifiers (legacy_bind_id);

 create temporary table database_identifiers on commit drop as
 with translations as (
  select
   bind.id as database_bind_id,
   lower(trim(translation->>'language')) as language,
   pg_temp.supportos_normalize_legacy_text(translation->>'title') as title,
   pg_temp.supportos_normalize_legacy_text(translation->>'content') as content
  from public.supportos_binds bind
  cross join lateral jsonb_array_elements(
   case
    when jsonb_typeof(bind.translations) = 'array' then bind.translations
    else '[]'::jsonb
   end
  ) translation
  where bind.owner_id is null
   and nullif(trim(translation->>'language'), '') is not null
 )
 select distinct database_bind_id, kind, identifier
 from (
  select
   database_bind_id,
   'p'::text as kind,
   md5(language || chr(31) || title || chr(31) || content) as identifier
  from translations
  where title <> '' and content <> ''
  union all
  select
   database_bind_id,
   'c'::text,
   md5(language || chr(31) || content)
  from translations
  where content <> ''
  union all
  select
   database_bind_id,
   't'::text,
   md5(language || chr(31) || title)
  from translations
  where title <> ''
 ) identifiers;

 create index on database_identifiers (kind, identifier);
 create index on database_identifiers (database_bind_id);

 create temporary table candidate_scores on commit drop as
 select
  legacy.legacy_bind_id,
  database.database_bind_id,
  count(*) filter (where legacy.kind = 'p')::integer as pair_matches,
  count(*) filter (where legacy.kind = 'c')::integer as content_matches,
  count(*) filter (where legacy.kind = 't')::integer as title_matches,
  (
   count(*) filter (where legacy.kind = 'p') * 1000000
   + count(*) filter (where legacy.kind = 'c') * 1000
   + count(*) filter (where legacy.kind = 't')
  )::bigint as score
 from legacy_identifiers legacy
 join database_identifiers database
  on database.kind = legacy.kind
  and database.identifier = legacy.identifier
 group by legacy.legacy_bind_id, database.database_bind_id;

 create index on candidate_scores (legacy_bind_id, score desc);
 create index on candidate_scores (database_bind_id, score desc);

 create temporary table resolved_matches on commit drop as
 with maxima as (
  select
   candidate.*,
   max(score) over (partition by legacy_bind_id) as legacy_best_score,
   max(score) over (partition by database_bind_id) as database_best_score
  from candidate_scores candidate
 ),
 reciprocal_best as (
  select *
  from maxima
  where score = legacy_best_score
   and score = database_best_score
 ),
 choices as (
  select
   reciprocal_best.*,
   count(*) over (partition by legacy_bind_id) as legacy_choice_count,
   count(*) over (partition by database_bind_id) as database_choice_count
  from reciprocal_best
 )
 select
  choices.legacy_bind_id,
  choices.database_bind_id,
  legacy.category_id,
  legacy.folder_id,
  choices.score
 from choices
 join legacy_bind_map legacy using (legacy_bind_id)
 where choices.legacy_choice_count = 1
  and choices.database_choice_count = 1;

 create unique index on resolved_matches (legacy_bind_id);
 create unique index on resolved_matches (database_bind_id);

 -- Persist the report before changing any bind category/folder.
 insert into public.supportos_legacy_bind_mapping_report (
  report_key, run_id, side, legacy_bind_id, database_bind_id, status,
  candidate_count, candidate_ids, best_score, target_category_id,
  target_folder_id, changed, created_at, updated_at
 )
 select
  mapping_run || ':legacy:' || legacy.legacy_bind_id,
  mapping_run,
  'legacy',
  legacy.legacy_bind_id,
  resolved.database_bind_id,
  case
   when resolved.database_bind_id is not null then 'matched'
   when candidates.candidate_count > 0 then 'ambiguous'
   else 'unmatched'
  end,
  coalesce(candidates.candidate_count, 0),
  coalesce(candidates.candidate_ids, '[]'::jsonb),
  candidates.best_score,
  legacy.category_id,
  legacy.folder_id,
  false,
  now(),
  now()
 from legacy_bind_map legacy
 left join resolved_matches resolved using (legacy_bind_id)
 left join lateral (
  select
   count(*)::integer as candidate_count,
   jsonb_agg(candidate.database_bind_id order by candidate.score desc, candidate.database_bind_id) as candidate_ids,
   max(candidate.score) as best_score
  from candidate_scores candidate
  where candidate.legacy_bind_id = legacy.legacy_bind_id
 ) candidates on true
 on conflict (report_key) do update set
  run_id = excluded.run_id,
  side = excluded.side,
  legacy_bind_id = excluded.legacy_bind_id,
  database_bind_id = excluded.database_bind_id,
  status = excluded.status,
  candidate_count = excluded.candidate_count,
  candidate_ids = excluded.candidate_ids,
  best_score = excluded.best_score,
  target_category_id = excluded.target_category_id,
  target_folder_id = excluded.target_folder_id,
  changed = false,
  updated_at = now();

 insert into public.supportos_legacy_bind_mapping_report (
  report_key, run_id, side, legacy_bind_id, database_bind_id, status,
  candidate_count, candidate_ids, best_score, target_category_id,
  target_folder_id, changed, created_at, updated_at
 )
 select
  mapping_run || ':database:' || bind.id,
  mapping_run,
  'database',
  resolved.legacy_bind_id,
  bind.id,
  case
   when resolved.legacy_bind_id is not null then 'matched'
   when candidates.candidate_count > 0 then 'ambiguous'
   else 'db_only'
  end,
  coalesce(candidates.candidate_count, 0),
  coalesce(candidates.candidate_ids, '[]'::jsonb),
  candidates.best_score,
  resolved.category_id,
  resolved.folder_id,
  false,
  now(),
  now()
 from public.supportos_binds bind
 left join resolved_matches resolved on resolved.database_bind_id = bind.id
 left join lateral (
  select
   count(*)::integer as candidate_count,
   jsonb_agg(candidate.legacy_bind_id order by candidate.score desc, candidate.legacy_bind_id) as candidate_ids,
   max(candidate.score) as best_score
  from candidate_scores candidate
  where candidate.database_bind_id = bind.id
 ) candidates on true
 where bind.owner_id is null
 on conflict (report_key) do update set
  run_id = excluded.run_id,
  side = excluded.side,
  legacy_bind_id = excluded.legacy_bind_id,
  database_bind_id = excluded.database_bind_id,
  status = excluded.status,
  candidate_count = excluded.candidate_count,
  candidate_ids = excluded.candidate_ids,
  best_score = excluded.best_score,
  target_category_id = excluded.target_category_id,
  target_folder_id = excluded.target_folder_id,
  changed = false,
  updated_at = now();

 insert into public.supportos_categories (
  id, owner_id, name, icon, color, order_index
 )
 select
  category->>'i',
  null,
  category->>'n',
  nullif(category->>'k', ''),
  nullif(category->>'x', ''),
  coalesce((category->>'o')::integer, 0)
 from jsonb_array_elements(legacy_data->'c') category
 where nullif(category->>'i', '') is not null
  and nullif(category->>'n', '') is not null
 on conflict (id) do nothing;
 get diagnostics categories_inserted = row_count;

 insert into public.supportos_folders (
  id, owner_id, category_id, parent_id, name, icon, color, order_index
 )
 select
  folder->>'i',
  null,
  coalesce(folder->>'c', ''),
  nullif(folder->>'p', ''),
  folder->>'n',
  nullif(folder->>'k', ''),
  nullif(folder->>'x', ''),
  coalesce((folder->>'o')::integer, 0)
 from jsonb_array_elements(legacy_data->'f') folder
 where nullif(folder->>'i', '') is not null
  and nullif(folder->>'n', '') is not null
 on conflict (id) do nothing;
 get diagnostics folders_inserted = row_count;

 create temporary table changed_database_binds (
  database_bind_id text primary key
 ) on commit drop;

 with changed as (
  update public.supportos_binds bind
  set
   category_id = resolved.category_id,
   folder_id = resolved.folder_id
  from resolved_matches resolved
  where bind.id = resolved.database_bind_id
   and bind.owner_id is null
   and (
    bind.category_id is distinct from resolved.category_id
    or bind.folder_id is distinct from resolved.folder_id
   )
  returning bind.id
 )
 insert into changed_database_binds (database_bind_id)
 select id from changed;

 update public.supportos_legacy_bind_mapping_report report
 set changed = true, updated_at = now()
 from changed_database_binds changed
 where report.run_id = mapping_run
  and report.database_bind_id = changed.database_bind_id;

 select count(*) into binds_after
 from public.supportos_binds;

 if binds_after <> binds_before then
  raise exception 'Legacy mapping changed bind row count: before=%, after=%', binds_before, binds_after;
 end if;

 select count(*) into matched_count from resolved_matches;
 select count(*) into changed_count from changed_database_binds;

 select coalesce(jsonb_object_agg(status, amount), '{}'::jsonb)
 into legacy_summary
 from (
  select status, count(*) as amount
  from public.supportos_legacy_bind_mapping_report
  where run_id = mapping_run and side = 'legacy'
  group by status
 ) counts;

 select coalesce(jsonb_object_agg(status, amount), '{}'::jsonb)
 into database_summary
 from (
  select status, count(*) as amount
  from public.supportos_legacy_bind_mapping_report
  where run_id = mapping_run and side = 'database'
  group by status
 ) counts;

 select coalesce(
  jsonb_agg(
   jsonb_build_object(
    'side', side,
    'legacyBindId', legacy_bind_id,
    'databaseBindId', database_bind_id,
    'candidateIds', candidate_ids,
    'bestScore', best_score
   )
   order by side, coalesce(legacy_bind_id, database_bind_id)
  ),
  '[]'::jsonb
 )
 into ambiguous_report
 from public.supportos_legacy_bind_mapping_report
 where run_id = mapping_run
  and status = 'ambiguous';

 raise notice 'Legacy knowledge mapping summary: legacy=%, database=%, matched=%, changed=%',
  legacy_summary, database_summary, matched_count, changed_count;
 raise notice 'Legacy knowledge structure: source_categories=9, source_folders=19, inserted_categories=%, inserted_folders=%',
  categories_inserted, folders_inserted;
 raise notice 'Legacy knowledge ambiguous mapping report: %', ambiguous_report;
end
$migration$;




-- ===== 20261008114523_normalized_content_revisions.sql =====
-- Atomic CRUD for normalized shared content. The legacy JSON store remains read-only.
create table if not exists public.supportos_content_revisions (
 id text primary key check (id in ('emails', 'bonuses', 'bonus-tools')),
 version integer not null check (version > 0),
 updated_at timestamptz not null default now(),
 updated_by uuid references public.supportos_users(id),
 metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object')
);

alter table public.supportos_content_revisions
 add column if not exists metadata jsonb not null default '{}'::jsonb;

alter table public.supportos_content_revisions enable row level security;
revoke all on public.supportos_content_revisions from public, anon, authenticated;
grant select, insert, update on public.supportos_content_revisions to service_role;

-- The transition document can still be read by the server fallback, but no
-- server path can publish into it after this migration.
revoke insert, update, delete, truncate, references, trigger
on public.supportos_shared_content from service_role;
grant select on public.supportos_shared_content to service_role;
revoke execute on function public.supportos_publish_content(uuid, text, integer, jsonb)
from service_role;

-- Preserve optimistic-concurrency versions when normalized rows came from the
-- transition backfill. This reads legacy metadata once; it never modifies it.
insert into public.supportos_content_revisions (id, version, updated_at, updated_by)
select
 dataset.id,
 greatest(coalesce(legacy.version, 1), 1),
 coalesce(greatest(legacy.updated_at, dataset.updated_at), legacy.updated_at, dataset.updated_at, now()),
 legacy.updated_by
from (
 select
  'emails'::text as id,
  (select max(updated_at) from public.supportos_project_emails) as updated_at,
  exists (select 1 from public.supportos_project_emails) as has_rows
 union all
 select
  'bonuses',
  greatest(
   (select max(updated_at) from public.supportos_welcome_bonuses),
   (select max(updated_at) from public.supportos_welcome_bonus_translations)
  ),
  exists (select 1 from public.supportos_welcome_bonuses)
 union all
 select
  'bonus-tools',
  greatest(
   (select max(updated_at) from public.supportos_bonus_rules),
   (select max(updated_at) from public.supportos_currency_tables),
   (select max(updated_at) from public.supportos_currency_rows),
   (select max(updated_at) from public.supportos_currency_values)
  ),
  exists (select 1 from public.supportos_bonus_rules)
   or exists (select 1 from public.supportos_currency_tables)
) dataset
left join public.supportos_shared_content legacy on legacy.id = dataset.id
where dataset.has_rows
on conflict (id) do nothing;

-- ===== 20261008114703_ensure_shared_knowledge_category.sql =====
-- Existing shared imports and personal forks already reference this ID.
-- Restore the missing container without recategorizing DB-only/personal binds.
insert into public.supportos_categories(id,owner_id,name,order_index)
select 'supportos-shared',null,'Общие материалы',1000
where exists(select 1 from public.supportos_binds where category_id='supportos-shared')
on conflict(id) do nothing;

-- ===== 20261009052938_normalized_team_glossary.sql =====
-- Published QC glossary is the only team terminology source. Drafts and history
-- remain in supportos_ai_guidance until the existing QC publish action runs.
create table public.supportos_glossary_terms (
 id text primary key,
 source text not null check (length(trim(source)) between 1 and 160),
 target text not null check (length(trim(target)) between 1 and 8000),
 language text not null default '',
 project_id text not null default '',
 note text not null default '',
 priority integer not null default 0,
 enabled boolean not null default true,
 active boolean not null default true,
 origin text not null default 'qc',
 published_at timestamptz,
 updated_at timestamptz not null default now()
);

create index supportos_glossary_terms_active_scope_idx
 on public.supportos_glossary_terms (active, language, project_id, priority desc);

alter table public.supportos_glossary_terms enable row level security;
revoke all on public.supportos_glossary_terms from public, anon, authenticated;
grant all on public.supportos_glossary_terms to service_role;

-- Backfill only previously published QC snapshots. Existing normalized rows win.
insert into public.supportos_glossary_terms
 (id, source, target, language, project_id, note, priority, enabled, origin, published_at)
select entry->>'id', published->>'title', published->>'content',
 coalesce(published->>'language', ''), coalesce(published->>'project', ''),
 coalesce(published->>'category', ''),
 case when coalesce(published->>'priority', '') ~ '^[0-9]{1,3}$'
  then (published->>'priority')::integer else 0 end,
 coalesce((published->>'enabled')::boolean, true), 'qc',
 case when coalesce(entry->>'publishedAt', '') ~ '^\d{4}-\d{2}-\d{2}'
  then (entry->>'publishedAt')::timestamptz else null end
from public.supportos_ai_guidance guidance
cross join lateral jsonb_array_elements(coalesce(guidance.document->'entries', '[]'::jsonb)) entry
cross join lateral (select entry->'published' as published) snapshot
where guidance.id = 'main' and entry->>'kind' = 'glossary'
 and entry->>'status' <> 'archived'
 and jsonb_typeof(published) = 'object'
 and nullif(trim(published->>'title'), '') is not null
 and nullif(trim(published->>'content'), '') is not null
on conflict (id) do nothing;

create function public.supportos_sync_published_glossary()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
 if new.document->'entries' is not distinct from old.document->'entries' then
  return new;
 end if;

 update public.supportos_glossary_terms term set active = false, updated_at = clock_timestamp()
 where term.origin = 'qc' and term.active
  and not exists (
   select 1 from jsonb_array_elements(coalesce(new.document->'entries', '[]'::jsonb)) entry
   where entry->>'id' = term.id and entry->>'kind' = 'glossary'
    and entry->>'status' <> 'archived'
    and jsonb_typeof(entry->'published') = 'object'
  );

 insert into public.supportos_glossary_terms
  (id, source, target, language, project_id, note, priority, enabled, active, origin, published_at, updated_at)
 select entry->>'id', published->>'title', published->>'content',
  coalesce(published->>'language', ''), coalesce(published->>'project', ''),
  coalesce(published->>'category', ''),
  case when coalesce(published->>'priority', '') ~ '^[0-9]{1,3}$'
   then (published->>'priority')::integer else 0 end,
  coalesce((published->>'enabled')::boolean, true), true, 'qc',
  case when coalesce(entry->>'publishedAt', '') ~ '^\d{4}-\d{2}-\d{2}'
   then (entry->>'publishedAt')::timestamptz else null end,
  clock_timestamp()
 from jsonb_array_elements(coalesce(new.document->'entries', '[]'::jsonb)) entry
 cross join lateral (select entry->'published' as published) snapshot
 where entry->>'kind' = 'glossary' and entry->>'status' <> 'archived'
  and jsonb_typeof(published) = 'object'
  and nullif(trim(published->>'title'), '') is not null
  and nullif(trim(published->>'content'), '') is not null
 on conflict (id) do update set
  source = excluded.source, target = excluded.target, language = excluded.language,
  project_id = excluded.project_id, note = excluded.note, priority = excluded.priority,
  enabled = excluded.enabled, active = true, origin = 'qc',
  published_at = excluded.published_at, updated_at = excluded.updated_at
 where (public.supportos_glossary_terms.source, public.supportos_glossary_terms.target,
        public.supportos_glossary_terms.language, public.supportos_glossary_terms.project_id,
        public.supportos_glossary_terms.note, public.supportos_glossary_terms.priority,
        public.supportos_glossary_terms.enabled, public.supportos_glossary_terms.active,
        public.supportos_glossary_terms.published_at)
  is distinct from
       (excluded.source, excluded.target, excluded.language, excluded.project_id,
        excluded.note, excluded.priority, excluded.enabled, true, excluded.published_at);
 return new;
end;
$$;

revoke all on function public.supportos_sync_published_glossary() from public, anon, authenticated;

create trigger supportos_sync_published_glossary
 after update of document on public.supportos_ai_guidance
 for each row execute function public.supportos_sync_published_glossary();

-- ===== 20261009052941_ai_feedback_reviews.sql =====
-- Negative Assistant feedback becomes a minimal QC review item. Customer text
-- is never persisted: answer_ref is a one-way SHA-256 reference computed by API.
create table if not exists public.supportos_ai_feedback_reviews (
 id text primary key,
 project_id text not null default '',
 source_ids jsonb not null default '[]'::jsonb,
 comment text not null,
 answer_ref text not null,
 actor_id uuid not null references auth.users(id) on delete restrict,
 status text not null default 'open' check (status in ('open','resolved')),
 created_at timestamptz not null default now()
);

create index if not exists supportos_ai_feedback_reviews_open_idx
 on public.supportos_ai_feedback_reviews (status, created_at desc);

alter table public.supportos_ai_feedback_reviews enable row level security;
revoke all on public.supportos_ai_feedback_reviews from public, anon, authenticated;
grant all on public.supportos_ai_feedback_reviews to service_role;

-- ===== 20261009082433_normalized_content_publication_rpc.sql =====
-- Complete the normalized read/revision rollout with the existing server-only
-- publication RPCs. This migration defines functions only: no team records,
-- revisions, legacy content or RBAC assignments are changed by applying it.

create or replace function public.supportos_upsert_content_project(
 project_key text,
 project_name text,
 project_slug text,
 project_sheet_id text default null,
 project_source_url text default null,
 project_source_hash text default null
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
 resolved_id text;
 normalized_slug text;
begin
 if nullif(trim(project_key), '') is null or nullif(trim(project_name), '') is null then
  raise exception using errcode = '22023', message = 'У проекта должны быть id и название';
 end if;

 normalized_slug := coalesce(
  nullif(trim(project_slug), ''),
  nullif(trim(both '-' from regexp_replace(lower(trim(project_name)), '[^a-z0-9]+', '-', 'g')), ''),
  'project-' || md5(lower(trim(project_name)))
 );

 select project.id into resolved_id
 from public.supportos_projects project
 where project.id = project_key or lower(project.slug) = lower(normalized_slug)
 order by (lower(project.slug) = lower(normalized_slug)) desc, (project.id = project_key) desc
 limit 1
 for update;

 if resolved_id is null then
  insert into public.supportos_projects (
   id, name, slug, sheet_id, source_url, source_hash, created_at, updated_at
  ) values (
   project_key, trim(project_name), normalized_slug,
   nullif(project_sheet_id, ''), nullif(project_source_url, ''), nullif(project_source_hash, ''),
   clock_timestamp(), clock_timestamp()
  )
  returning id into resolved_id;
 else
  update public.supportos_projects project set
   name = trim(project_name),
   slug = normalized_slug,
   sheet_id = coalesce(nullif(project_sheet_id, ''), project.sheet_id),
   source_url = coalesce(nullif(project_source_url, ''), project.source_url),
   source_hash = coalesce(nullif(project_source_hash, ''), project.source_hash),
   updated_at = clock_timestamp()
  where project.id = resolved_id;
 end if;

 return resolved_id;
end;
$$;

revoke all on function public.supportos_upsert_content_project(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.supportos_upsert_content_project(text, text, text, text, text, text) to service_role;

create or replace function public.supportos_publish_normalized_content(
 actor uuid,
 dataset text,
 expected integer,
 payload jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
 ctx jsonb;
 current_revision public.supportos_content_revisions;
 saved_revision public.supportos_content_revisions;
 current_version integer;
 project_item jsonb;
 email_item jsonb;
 bonus_item jsonb;
 translation_item jsonb;
 document_item jsonb;
 rule_item jsonb;
 table_item jsonb;
 row_item jsonb;
 resolved_project_id text;
 resolved_table_id bigint;
 resolved_row_id bigint;
 item_position bigint;
 nested_position bigint;
 value_key text;
 value_text text;
 source_url text;
 site text;
 revision_metadata jsonb := '{}'::jsonb;
begin
 perform pg_advisory_xact_lock(71532841);
 ctx := public.supportos_rbac_context(actor);

 if dataset not in ('emails', 'bonuses', 'bonus-tools') then
  raise exception using errcode = '22023', message = 'Неизвестный справочник';
 end if;
 if ctx is null or ctx->>'status' <> 'active'
  or not ((ctx->'permissions') ? (case when dataset = 'emails' then 'projects.write' else 'bonuses.write' end)) then
  raise exception using errcode = '42501', message = 'Нет права публикации';
 end if;
 if payload is null or jsonb_typeof(payload) <> 'array' or length(payload::text) > 3000000 then
  raise exception using errcode = '22023', message = 'Некорректные данные';
 end if;

 select * into current_revision
 from public.supportos_content_revisions revision
 where revision.id = dataset
 for update;

 current_version := coalesce(current_revision.version, 0);
 if current_version is distinct from expected then
  raise exception using errcode = '40001', message = 'Данные уже изменены. Загрузите общую версию перед публикацией.';
 end if;

 if dataset = 'emails' then
  delete from public.supportos_project_emails;

  for project_item, item_position in
   select value, ordinality from jsonb_array_elements(payload) with ordinality
  loop
   resolved_project_id := public.supportos_upsert_content_project(
    project_item->>'id', project_item->>'projectName', project_item->>'slug',
    null, null, project_item->>'sourceHash'
   );

   for email_item, nested_position in
    select value, ordinality
    from jsonb_array_elements(coalesce(project_item->'emails', '[]'::jsonb)) with ordinality
   loop
    insert into public.supportos_project_emails (
     id, project_id, type, email, note, sort_order, created_at, updated_at
    ) values (
     email_item->>'id', resolved_project_id, trim(email_item->>'type'), lower(trim(email_item->>'email')),
     nullif(email_item->>'note', ''), nested_position::integer - 1, clock_timestamp(), clock_timestamp()
    );
   end loop;
  end loop;

 elsif dataset = 'bonuses' then
  delete from public.supportos_welcome_bonuses;

  for project_item, item_position in
   select value, ordinality from jsonb_array_elements(payload) with ordinality
  loop
   resolved_project_id := public.supportos_upsert_content_project(
    project_item->>'id', project_item->>'name', project_item->>'slug',
    project_item->>'sheetId', project_item->>'sourceUrl', project_item->>'sourceHash'
   );

   for bonus_item, nested_position in
    select value, ordinality
    from jsonb_array_elements(coalesce(project_item->'bonuses', '[]'::jsonb)) with ordinality
   loop
    insert into public.supportos_welcome_bonuses (
     id, project_id, name, min_deposit_amount, min_deposit_currency, sort_order,
     valid_until, review_due, checked_at, responsible, created_at, updated_at
    ) values (
     bonus_item->>'id', resolved_project_id, trim(bonus_item->>'name'),
     nullif(bonus_item->>'minDepositAmount', '')::numeric,
     nullif(trim(bonus_item->>'minDepositCurrency'), ''),
     greatest(0, coalesce(nullif(bonus_item->>'order', '')::integer, nested_position::integer - 1)),
     nullif(bonus_item->>'validUntil', '')::date,
     nullif(bonus_item->>'reviewDue', '')::date,
     nullif(bonus_item->>'checkedAt', '')::timestamptz,
     nullif(trim(bonus_item->>'responsible'), ''),
     clock_timestamp(), clock_timestamp()
    );

    if jsonb_typeof(bonus_item->'translations') = 'array'
     and jsonb_array_length(bonus_item->'translations') > 0 then
     for translation_item in select value from jsonb_array_elements(bonus_item->'translations')
     loop
      insert into public.supportos_welcome_bonus_translations (
       welcome_bonus_id, language, content, created_at, updated_at
      ) values (
       bonus_item->>'id', lower(trim(translation_item->>'language')),
       coalesce(translation_item->>'content', ''), clock_timestamp(), clock_timestamp()
      )
      on conflict (welcome_bonus_id, language) do update set
       content = excluded.content,
       updated_at = excluded.updated_at;
     end loop;
    elsif nullif(bonus_item->>'content', '') is not null then
     insert into public.supportos_welcome_bonus_translations (
      welcome_bonus_id, language, content, created_at, updated_at
     ) values (
      bonus_item->>'id', 'ru', bonus_item->>'content', clock_timestamp(), clock_timestamp()
     );
    end if;
   end loop;
  end loop;

 else
  if jsonb_array_length(payload) <> 1 then
   raise exception using errcode = '22023', message = 'Некорректные данные bonus-tools';
  end if;
  document_item := payload->0;
  source_url := nullif(document_item->>'sourceUrl', '');
  revision_metadata := jsonb_build_object(
   'sourceUrl', coalesce(document_item->>'sourceUrl', ''),
   'loadedAt', coalesce(document_item->>'loadedAt', ''),
   'warnings', coalesce(document_item->'warnings', '[]'::jsonb)
  );

  delete from public.supportos_bonus_rules;
  delete from public.supportos_currency_tables;

  for table_item, item_position in
   select value, ordinality
   from jsonb_array_elements(coalesce(document_item->'currencyTables', '[]'::jsonb)) with ordinality
  loop
   insert into public.supportos_currency_tables (name, sort_order, created_at, updated_at)
   values (trim(table_item->>'name'), item_position::integer - 1, clock_timestamp(), clock_timestamp())
   returning id into resolved_table_id;

   for row_item, nested_position in
    select value, ordinality
    from jsonb_array_elements(coalesce(table_item->'rows', '[]'::jsonb)) with ordinality
   loop
    insert into public.supportos_currency_rows (
     currency_table_id, base, base_amount, sort_order, created_at, updated_at
    ) values (
     resolved_table_id, row_item->>'base', nullif(row_item->>'baseAmount', '')::numeric,
     nested_position::integer - 1, clock_timestamp(), clock_timestamp()
    ) returning id into resolved_row_id;

    for value_key, value_text in
     select key, value from jsonb_each_text(coalesce(row_item->'values', '{}'::jsonb))
    loop
     insert into public.supportos_currency_values (
      currency_row_id, currency_code, value_text, amount, created_at, updated_at
     ) values (
      resolved_row_id, upper(trim(value_key)), value_text,
      case
       when substring(replace(value_text, ' ', '') from '[0-9]+[.,]?[0-9]*') is null then null
       else replace(substring(replace(value_text, ' ', '') from '[0-9]+[.,]?[0-9]*'), ',', '.')::numeric
      end,
      clock_timestamp(), clock_timestamp()
     );
    end loop;
   end loop;
  end loop;

  for rule_item, item_position in
   select value, ordinality
   from jsonb_array_elements(coalesce(document_item->'rules', '[]'::jsonb)) with ordinality
  loop
   site := trim(rule_item->>'site');
   if nullif(site, '') is null then
    raise exception using errcode = '22023', message = 'У правила должно быть название проекта';
   end if;
   resolved_project_id := public.supportos_upsert_content_project(
    'bonus-rule-project-' || md5(lower(site)), site, null, null, source_url, null
   );
   insert into public.supportos_bonus_rules (
    id, project_id, group_name, welcome_wager, welcome_max_win, no_deposit,
    retention_wager, retention_max_win, events, map, note, sort_order, created_at, updated_at
   ) values (
    rule_item->>'id', resolved_project_id, coalesce(rule_item->>'group', ''),
    coalesce(rule_item->>'welcomeWager', ''), coalesce(rule_item->>'welcomeMaxWin', ''),
    coalesce(rule_item->>'noDeposit', ''), coalesce(rule_item->>'retentionWager', ''),
    coalesce(rule_item->>'retentionMaxWin', ''), coalesce(rule_item->>'events', ''),
    coalesce(rule_item->>'map', ''), coalesce(rule_item->>'note', ''),
    item_position::integer - 1, clock_timestamp(), clock_timestamp()
   );
  end loop;
 end if;

 insert into public.supportos_content_revisions (id, version, updated_at, updated_by, metadata)
 values (dataset, current_version + 1, clock_timestamp(), actor, revision_metadata)
 on conflict (id) do update set
  version = public.supportos_content_revisions.version + 1,
  updated_at = excluded.updated_at,
  updated_by = excluded.updated_by,
  metadata = excluded.metadata
 returning * into saved_revision;

 insert into public.supportos_access_audit (
  actor_id, actor_label, action, target_id, before_data, after_data
 ) values (
  actor, (select email from public.supportos_users where id = actor),
  'content.publish', dataset,
  jsonb_build_object('version', current_version),
  jsonb_build_object('version', saved_revision.version, 'records', jsonb_array_length(payload), 'storage', 'normalized')
 );

 return jsonb_build_object(
  'id', dataset,
  'data', payload,
  'version', saved_revision.version,
  'updated_at', saved_revision.updated_at,
  'updated_by', saved_revision.updated_by
 );
end;
$$;

revoke all on function public.supportos_publish_normalized_content(uuid, text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.supportos_publish_normalized_content(uuid, text, integer, jsonb) to service_role;

-- Make the newly installed RPCs discoverable by the Data API.
notify pgrst, 'reload schema';

-- ===== 20261009085144_safe_normalized_content_publication.sql =====
-- Reconcile normalized publications without unqualified DELETEs.
-- Keep the Supabase safe-update guard, RBAC, optimistic versions and audit.
-- Applying this migration changes the RPC only; it publishes no team data.

create or replace function public.supportos_publish_normalized_content(
 actor uuid,
 dataset text,
 expected integer,
 payload jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
 ctx jsonb;
 current_revision public.supportos_content_revisions;
 saved_revision public.supportos_content_revisions;
 current_version integer;
 project_item jsonb;
 email_item jsonb;
 bonus_item jsonb;
 translation_item jsonb;
 published_translations jsonb;
 document_item jsonb;
 rule_item jsonb;
 table_item jsonb;
 row_item jsonb;
 resolved_project_id text;
 resolved_table_id bigint;
 resolved_row_id bigint;
 item_position bigint;
 nested_position bigint;
 value_key text;
 value_text text;
 source_url text;
 site text;
 revision_metadata jsonb := '{}'::jsonb;
begin
 perform pg_advisory_xact_lock(71532841);
 ctx := public.supportos_rbac_context(actor);

 if dataset not in ('emails', 'bonuses', 'bonus-tools') then
  raise exception using errcode = '22023', message = 'Неизвестный справочник';
 end if;
 if ctx is null or ctx->>'status' <> 'active'
  or not ((ctx->'permissions') ? (case when dataset = 'emails' then 'projects.write' else 'bonuses.write' end)) then
  raise exception using errcode = '42501', message = 'Нет права публикации';
 end if;
 if payload is null or jsonb_typeof(payload) <> 'array' or length(payload::text) > 3000000 then
  raise exception using errcode = '22023', message = 'Некорректные данные';
 end if;

 select * into current_revision
 from public.supportos_content_revisions revision
 where revision.id = dataset
 for update;

 current_version := coalesce(current_revision.version, 0);
 if current_version is distinct from expected then
  raise exception using errcode = '40001', message = 'Данные уже изменены. Загрузите общую версию перед публикацией.';
 end if;

 if dataset = 'emails' then
  if exists (
   select email.value->>'id'
   from jsonb_array_elements(payload) project
   cross join lateral jsonb_array_elements(coalesce(project.value->'emails', '[]'::jsonb)) email
   group by email.value->>'id' having count(*) > 1
  ) then
   raise exception using errcode = '23505', message = 'Повторяющиеся идентификаторы адресов';
  end if;

  delete from public.supportos_project_emails existing
  where not exists (
   select 1 from jsonb_array_elements(payload) project
   cross join lateral jsonb_array_elements(coalesce(project.value->'emails', '[]'::jsonb)) email
   where email.value->>'id' = existing.id
  );

  for project_item, item_position in
   select value, ordinality from jsonb_array_elements(payload) with ordinality
  loop
   resolved_project_id := public.supportos_upsert_content_project(
    project_item->>'id', project_item->>'projectName', project_item->>'slug',
    null, null, project_item->>'sourceHash'
   );

   for email_item, nested_position in
    select value, ordinality
    from jsonb_array_elements(coalesce(project_item->'emails', '[]'::jsonb)) with ordinality
   loop
    insert into public.supportos_project_emails (
     id, project_id, type, email, note, sort_order, created_at, updated_at
    ) values (
     email_item->>'id', resolved_project_id, trim(email_item->>'type'), lower(trim(email_item->>'email')),
     nullif(email_item->>'note', ''), nested_position::integer - 1, clock_timestamp(), clock_timestamp()
    )
    on conflict (id) do update set
     project_id = excluded.project_id, type = excluded.type, email = excluded.email,
     note = excluded.note, sort_order = excluded.sort_order, updated_at = excluded.updated_at;
   end loop;
  end loop;

 elsif dataset = 'bonuses' then
  if exists (
   select bonus.value->>'id'
   from jsonb_array_elements(payload) project
   cross join lateral jsonb_array_elements(coalesce(project.value->'bonuses', '[]'::jsonb)) bonus
   group by bonus.value->>'id' having count(*) > 1
  ) then
   raise exception using errcode = '23505', message = 'Повторяющиеся идентификаторы бонусов';
  end if;

  delete from public.supportos_welcome_bonuses existing
  where not exists (
   select 1 from jsonb_array_elements(payload) project
   cross join lateral jsonb_array_elements(coalesce(project.value->'bonuses', '[]'::jsonb)) bonus
   where bonus.value->>'id' = existing.id
  );

  for project_item, item_position in
   select value, ordinality from jsonb_array_elements(payload) with ordinality
  loop
   resolved_project_id := public.supportos_upsert_content_project(
    project_item->>'id', project_item->>'name', project_item->>'slug',
    project_item->>'sheetId', project_item->>'sourceUrl', project_item->>'sourceHash'
   );

   for bonus_item, nested_position in
    select value, ordinality
    from jsonb_array_elements(coalesce(project_item->'bonuses', '[]'::jsonb)) with ordinality
   loop
    insert into public.supportos_welcome_bonuses (
     id, project_id, name, min_deposit_amount, min_deposit_currency, sort_order,
     valid_until, review_due, checked_at, responsible, created_at, updated_at
    ) values (
     bonus_item->>'id', resolved_project_id, trim(bonus_item->>'name'),
     nullif(bonus_item->>'minDepositAmount', '')::numeric,
     nullif(trim(bonus_item->>'minDepositCurrency'), ''),
     greatest(0, coalesce(nullif(bonus_item->>'order', '')::integer, nested_position::integer - 1)),
     nullif(bonus_item->>'validUntil', '')::date,
     nullif(bonus_item->>'reviewDue', '')::date,
     nullif(bonus_item->>'checkedAt', '')::timestamptz,
     nullif(trim(bonus_item->>'responsible'), ''),
     clock_timestamp(), clock_timestamp()
    )
    on conflict (id) do update set
     project_id = excluded.project_id, name = excluded.name,
     min_deposit_amount = excluded.min_deposit_amount, min_deposit_currency = excluded.min_deposit_currency,
     sort_order = excluded.sort_order, valid_until = excluded.valid_until, review_due = excluded.review_due,
     checked_at = excluded.checked_at, responsible = excluded.responsible, updated_at = excluded.updated_at;

    if jsonb_typeof(bonus_item->'translations') = 'array'
     and jsonb_array_length(bonus_item->'translations') > 0 then
     published_translations := bonus_item->'translations';
    elsif nullif(bonus_item->>'content', '') is not null then
     published_translations := jsonb_build_array(jsonb_build_object('language', 'ru', 'content', bonus_item->>'content'));
    else
     published_translations := '[]'::jsonb;
    end if;

    delete from public.supportos_welcome_bonus_translations existing
    where existing.welcome_bonus_id = bonus_item->>'id'
     and not exists (
      select 1 from jsonb_array_elements(published_translations) translation
      where lower(trim(translation.value->>'language')) = existing.language
     );

    for translation_item in select value from jsonb_array_elements(published_translations)
    loop
     insert into public.supportos_welcome_bonus_translations (
      welcome_bonus_id, language, content, created_at, updated_at
     ) values (
      bonus_item->>'id', lower(trim(translation_item->>'language')),
      coalesce(translation_item->>'content', ''), clock_timestamp(), clock_timestamp()
     )
     on conflict (welcome_bonus_id, language) do update set
      content = excluded.content, updated_at = excluded.updated_at;
    end loop;
   end loop;
  end loop;

 else
  if jsonb_array_length(payload) <> 1 then
   raise exception using errcode = '22023', message = 'Некорректные данные bonus-tools';
  end if;
  document_item := payload->0;
  source_url := nullif(document_item->>'sourceUrl', '');
  revision_metadata := jsonb_build_object(
   'sourceUrl', coalesce(document_item->>'sourceUrl', ''),
   'loadedAt', coalesce(document_item->>'loadedAt', ''),
   'warnings', coalesce(document_item->'warnings', '[]'::jsonb)
  );

  if exists (
   select rule.value->>'id' from jsonb_array_elements(coalesce(document_item->'rules', '[]'::jsonb)) rule
   group by rule.value->>'id' having count(*) > 1
  ) or exists (
   select lower(trim(currency.value->>'name')) from jsonb_array_elements(coalesce(document_item->'currencyTables', '[]'::jsonb)) currency
   group by lower(trim(currency.value->>'name')) having count(*) > 1
  ) then
   raise exception using errcode = '23505', message = 'Повторяющиеся идентификаторы правил или названия валютных таблиц';
  end if;

  delete from public.supportos_bonus_rules existing
  where not exists (
   select 1 from jsonb_array_elements(coalesce(document_item->'rules', '[]'::jsonb)) rule
   where rule.value->>'id' = existing.id
  );
  delete from public.supportos_currency_tables existing
  where not exists (
   select 1 from jsonb_array_elements(coalesce(document_item->'currencyTables', '[]'::jsonb)) currency
   where lower(trim(currency.value->>'name')) = lower(existing.name)
  );

  for table_item, item_position in
   select value, ordinality
   from jsonb_array_elements(coalesce(document_item->'currencyTables', '[]'::jsonb)) with ordinality
  loop
   insert into public.supportos_currency_tables (name, sort_order, created_at, updated_at)
   values (trim(table_item->>'name'), item_position::integer - 1, clock_timestamp(), clock_timestamp())
   on conflict (lower(name)) do update set
    name = excluded.name, sort_order = excluded.sort_order, updated_at = excluded.updated_at
   returning id into resolved_table_id;

   -- Rows have no client identity: replace only this named table's rows.
   delete from public.supportos_currency_rows where currency_table_id = resolved_table_id;

   for row_item, nested_position in
    select value, ordinality
    from jsonb_array_elements(coalesce(table_item->'rows', '[]'::jsonb)) with ordinality
   loop
    insert into public.supportos_currency_rows (
     currency_table_id, base, base_amount, sort_order, created_at, updated_at
    ) values (
     resolved_table_id, row_item->>'base', nullif(row_item->>'baseAmount', '')::numeric,
     nested_position::integer - 1, clock_timestamp(), clock_timestamp()
    ) returning id into resolved_row_id;

    for value_key, value_text in
     select key, value from jsonb_each_text(coalesce(row_item->'values', '{}'::jsonb))
    loop
     insert into public.supportos_currency_values (
      currency_row_id, currency_code, value_text, amount, created_at, updated_at
     ) values (
      resolved_row_id, upper(trim(value_key)), value_text,
      case
       when substring(replace(value_text, ' ', '') from '[0-9]+[.,]?[0-9]*') is null then null
       else replace(substring(replace(value_text, ' ', '') from '[0-9]+[.,]?[0-9]*'), ',', '.')::numeric
      end,
      clock_timestamp(), clock_timestamp()
     );
    end loop;
   end loop;
  end loop;

  for rule_item, item_position in
   select value, ordinality
   from jsonb_array_elements(coalesce(document_item->'rules', '[]'::jsonb)) with ordinality
  loop
   site := trim(rule_item->>'site');
   if nullif(site, '') is null then
    raise exception using errcode = '22023', message = 'У правила должно быть название проекта';
   end if;
   resolved_project_id := public.supportos_upsert_content_project(
    'bonus-rule-project-' || md5(lower(site)), site, null, null, source_url, null
   );
   insert into public.supportos_bonus_rules (
    id, project_id, group_name, welcome_wager, welcome_max_win, no_deposit,
    retention_wager, retention_max_win, events, map, note, sort_order, created_at, updated_at
   ) values (
    rule_item->>'id', resolved_project_id, coalesce(rule_item->>'group', ''),
    coalesce(rule_item->>'welcomeWager', ''), coalesce(rule_item->>'welcomeMaxWin', ''),
    coalesce(rule_item->>'noDeposit', ''), coalesce(rule_item->>'retentionWager', ''),
    coalesce(rule_item->>'retentionMaxWin', ''), coalesce(rule_item->>'events', ''),
    coalesce(rule_item->>'map', ''), coalesce(rule_item->>'note', ''),
    item_position::integer - 1, clock_timestamp(), clock_timestamp()
   )
   on conflict (id) do update set
    project_id = excluded.project_id, group_name = excluded.group_name,
    welcome_wager = excluded.welcome_wager, welcome_max_win = excluded.welcome_max_win,
    no_deposit = excluded.no_deposit, retention_wager = excluded.retention_wager,
    retention_max_win = excluded.retention_max_win, events = excluded.events,
    map = excluded.map, note = excluded.note, sort_order = excluded.sort_order, updated_at = excluded.updated_at;
  end loop;
 end if;

 insert into public.supportos_content_revisions (id, version, updated_at, updated_by, metadata)
 values (dataset, current_version + 1, clock_timestamp(), actor, revision_metadata)
 on conflict (id) do update set
  version = public.supportos_content_revisions.version + 1,
  updated_at = excluded.updated_at,
  updated_by = excluded.updated_by,
  metadata = excluded.metadata
 returning * into saved_revision;

 insert into public.supportos_access_audit (
  actor_id, actor_label, action, target_id, before_data, after_data
 ) values (
  actor, (select email from public.supportos_users where id = actor),
  'content.publish', dataset,
  jsonb_build_object('version', current_version),
  jsonb_build_object('version', saved_revision.version, 'records', jsonb_array_length(payload), 'storage', 'normalized')
 );

 return jsonb_build_object(
  'id', dataset,
  'data', payload,
  'version', saved_revision.version,
  'updated_at', saved_revision.updated_at,
  'updated_by', saved_revision.updated_by
 );
end;
$$;

revoke all on function public.supportos_publish_normalized_content(uuid, text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.supportos_publish_normalized_content(uuid, text, integer, jsonb) to service_role;

-- Make the newly installed RPCs discoverable by the Data API.
notify pgrst, 'reload schema';

-- ===== 20261013102133_google_authenticator_auth.sql =====
-- Deploy together with the Google Authenticator application. Existing accounts,
-- roles and audit history are retained. Legacy SQL names remain for compatibility
-- with already applied audit/RLS functions; they no longer prove Telegram access.
create function supportos_private.mfa_session_state(subject uuid,sid uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if (auth.uid() is not null and auth.uid()<>subject) or not supportos_private.session_live(subject,sid) then
  return jsonb_build_object('status','invalid_session');
 end if;
 if exists(select 1 from auth.sessions s join auth.mfa_factors f on f.id=s.factor_id and f.user_id=s.user_id
  where s.id=sid and s.user_id=subject and s.aal::text='aal2' and f.factor_type::text='totp' and f.status::text='verified') then
  return jsonb_build_object('status','approved');
 end if;
 return jsonb_build_object('status','mfa_required');
end $$;
revoke all on function supportos_private.mfa_session_state(uuid,uuid) from public,anon,authenticated;
grant execute on function supportos_private.mfa_session_state(uuid,uuid) to service_role;
create function public.supportos_mfa_session_state(subject uuid,sid uuid) returns jsonb
language sql stable security invoker set search_path='' as $$ select supportos_private.mfa_session_state(subject,sid); $$;
revoke all on function public.supportos_mfa_session_state(uuid,uuid) from public,anon,authenticated;
grant execute on function public.supportos_mfa_session_state(uuid,uuid) to service_role;
create or replace function public.supportos_tg_login_state(subject uuid,sid uuid) returns jsonb
language sql stable security invoker set search_path='' as $$ select supportos_private.mfa_session_state(subject,sid); $$;

-- Existing restrictive policies call this compatibility helper directly.
create or replace function supportos_private.telegram_session_approved() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(auth.jwt()->>'aal'='aal2',false)
  and coalesce(supportos_private.mfa_session_state(auth.uid(),(auth.jwt()->>'session_id')::uuid)->>'status'='approved',false);
$$;

-- Reuse the existing one-use, payload-bound permit storage and its audit triggers.
alter table public.supportos_telegram_critical_requests alter column telegram_id drop not null;
alter table public.supportos_telegram_critical_requests add column mfa_verified_at bigint;
create unique index supportos_critical_mfa_once on public.supportos_telegram_critical_requests(actor_id,session_id,mfa_verified_at) where mfa_verified_at is not null;
update public.supportos_telegram_critical_requests set status='expired' where status in ('pending','approved');
create or replace function supportos_private.critical_target(actor uuid,operation text,payload jsonb) returns text
language sql immutable security invoker set search_path='' as $$
 select case
 when operation in ('sessions.revoke_others') then actor::text
 when operation='user.create' then lower(trim(payload->>'email'))
 when operation in ('user.update','role.save','role.delete') then payload->>'id'
 end;
$$;
create or replace function supportos_private.critical_allowed(actor uuid,sid uuid,operation text,target text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare ctx jsonb;
begin
 if (public.supportos_tg_login_state(actor,sid)->>'status') is distinct from 'approved' then return false; end if;
 ctx:=public.supportos_rbac_context(actor);
 if ctx->>'status' is distinct from 'active' then return false; end if;
 if operation in ('sessions.revoke_others') then
  return target=actor::text and (ctx->'permissions') ? 'work';
 elsif operation='user.update' then
  return (ctx->'permissions') ? 'users.manage' and target<>actor::text
   and exists(select 1 from public.supportos_users where id::text=target)
   and not exists(select 1 from public.supportos_user_roles where user_id::text=target and role_id='creator');
 elsif operation='user.create' then return (ctx->'permissions') ? 'users.manage';
 elsif operation in ('role.save','role.delete') then
  return (ctx->'permissions') ? 'roles.manage' and target ~ '^[a-z][a-z0-9_]{1,39}$' and target<>'creator'
   and not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=target);
 end if;
 return false;
end $$;
create or replace function public.supportos_mfa_critical_begin(actor uuid,sid uuid,operation text,payload jsonb,request_id uuid,
 verified_at bigint,permit_digest text,ip_digest text,agent text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare target_id text; device jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('mfa-critical:'||actor,0));
 if verified_at is null or abs(extract(epoch from now())-verified_at)>60 then return jsonb_build_object('error','mfa_stale'); end if;
 if exists(select 1 from public.supportos_telegram_critical_requests where actor_id=actor and session_id=sid and mfa_verified_at=verified_at) then return jsonb_build_object('error','mfa_reused'); end if;
 target_id:=supportos_private.critical_target(actor,operation,payload);
 if target_id is null or not coalesce(supportos_private.critical_allowed(actor,sid,operation,target_id),false) then
  return jsonb_build_object('error','forbidden'); end if;
 if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>8192 then return jsonb_build_object('error','invalid'); end if;
 if exists(select 1 from public.supportos_telegram_critical_requests where actor_id=actor and created_at>now()-interval '10 seconds')
 or (select count(*) from public.supportos_telegram_critical_requests where actor_id=actor and created_at>now()-interval '1 hour')>=10
 then return jsonb_build_object('error','rate_limit'); end if;

 device:=supportos_private.security_device(agent);
 update public.supportos_telegram_critical_requests set status='expired' where actor_id=actor and session_id=sid and status in ('pending','approved');
 insert into public.supportos_telegram_critical_requests(id,actor_id,session_id,action,target,payload_hash,challenge_hash,permit_hash,ip_hash,browser,os,status,mfa_verified_at)
 values(request_id,actor,sid,operation,target_id,encode(sha256(convert_to(payload::text,'UTF8')),'hex'),encode(sha256(convert_to(request_id::text,'UTF8')),'hex'),permit_digest,ip_digest,device->>'browser',device->>'os','approved',verified_at);
 return jsonb_build_object('id',request_id,'status','approved','expiresAt',now()+interval '5 minutes','target',target_id);
end $$;
create or replace function public.supportos_critical_state(actor uuid,sid uuid,request_id uuid,cancel boolean default false) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_critical_requests;
begin
 select * into c from public.supportos_telegram_critical_requests where id=request_id and actor_id=actor and session_id=sid for update;
 if not found then return jsonb_build_object('error','invalid'); end if;
 if cancel and c.status in ('pending','approved') then
  update public.supportos_telegram_critical_requests set status='rejected',decided_at=now() where id=c.id; c.status:='rejected';
 elsif c.status in ('pending','approved') and (c.expires_at<=now()
  or not coalesce(supportos_private.critical_allowed(actor,sid,c.action,c.target),false)) then
  update public.supportos_telegram_critical_requests set status='expired' where id=c.id; c.status:='expired';
 end if;
 return jsonb_build_object('id',c.id,'status',c.status,'expiresAt',c.expires_at);
end $$;
create or replace function public.supportos_critical_execute(actor uuid,sid uuid,operation text,payload jsonb,request_id uuid,permit_digest text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_critical_requests; result jsonb;
begin
 -- Same lock as RBAC: privileges are rechecked and consumption + mutation commit together.
 perform pg_advisory_xact_lock(71532841);
 select * into c from public.supportos_telegram_critical_requests where id=request_id for update;
 if not found or c.actor_id<>actor or c.session_id<>sid or c.action<>operation
  or c.target is distinct from supportos_private.critical_target(actor,operation,payload)
  or c.payload_hash<>encode(sha256(convert_to(payload::text,'UTF8')),'hex') or c.permit_hash is distinct from permit_digest
 then return jsonb_build_object('error','invalid'); end if;
 if c.status in ('consumed','completed') then return jsonb_build_object('error','processed'); end if;
 if c.status<>'approved' then return jsonb_build_object('error','not_approved'); end if;
 if c.expires_at<=now() or not coalesce(supportos_private.critical_allowed(actor,sid,operation,c.target),false)
 then update public.supportos_telegram_critical_requests set status='expired' where id=c.id; return jsonb_build_object('error','expired'); end if;
 update public.supportos_telegram_critical_requests set status='consumed',consumed_at=now() where id=c.id;
 if operation in ('user.update','role.save','role.delete') then
  result:=public.supportos_rbac_change(actor,operation,payload);
  update public.supportos_telegram_critical_requests set status='completed' where id=c.id;
  return result;

 end if;
 return jsonb_build_object('ok',true);
end $$;
create or replace function public.supportos_critical_sessions_completed(actor uuid,sid uuid,request_id uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_critical_requests;
begin
 select * into c from public.supportos_telegram_critical_requests where id=request_id and actor_id=actor and session_id=sid for update;
 if not found or c.action<>'sessions.revoke_others' or c.status<>'consumed'
 or not supportos_private.session_live(actor,sid) or supportos_private.other_sessions_exist(actor,sid)
 then return jsonb_build_object('error','not_completed'); end if;
 insert into public.supportos_login_events(user_id,session_id,event_type,event_ref,ip_hash,browser,os,telegram_result)
 values(actor,sid,'sessions_revoked','critical:'||c.id,c.ip_hash,c.browser,c.os,null) on conflict do nothing;
 update public.supportos_telegram_critical_requests set status='completed' where id=c.id;
 return jsonb_build_object('ok',true);
end $$;
create or replace function public.supportos_record_session_revoked(subject uuid,sid uuid,ip_digest text,agent text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare device jsonb;
begin
  if subject is null or sid is null or supportos_private.session_live(subject,sid) then
    return jsonb_build_object('error','not_revoked');
  end if;
  device:=supportos_private.security_device(left(agent,512));
  insert into public.supportos_login_events(user_id,session_id,event_type,ip_hash,browser,os,event_ref)
  values(subject,sid,'sessions_revoked',ip_digest,device->>'browser',device->>'os','logout:'||sid)
  on conflict(event_ref,event_type) do nothing;

  return jsonb_build_object('ok',true);
end $$;
revoke all on function public.supportos_mfa_critical_begin(uuid,uuid,text,jsonb,uuid,bigint,text,text,text) from public,anon,authenticated;
grant execute on function public.supportos_mfa_critical_begin(uuid,uuid,text,jsonb,uuid,bigint,text,text,text) to service_role;
revoke all on function public.supportos_critical_begin(uuid,uuid,text,jsonb,uuid,text,text,text,text),public.supportos_critical_decide(text,bigint,text) from service_role;

-- Disable retired bot RPCs. Keep the state adapter used by existing RLS helpers.
do $$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and (p.proname like 'supportos_tg_%' and p.proname<>'supportos_tg_login_state' or p.proname like 'supportos_password_%')
 loop execute format('revoke execute on function %s from public,anon,authenticated,service_role',f.signature); end loop;
end $$;

-- Remove our old bot guard; Supabase Auth now owns password authorization,
-- including its own MFA check. Only the application-owned trigger is removed.
drop trigger if exists supportos_password_telegram_guard on auth.users;
create function supportos_private.record_auth_password_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare reference text := 'auth-password:'||gen_random_uuid();
begin
 insert into public.supportos_login_events(user_id,event_type,event_ref) values(new.id,'password_changed',reference);
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data,event_ref)
 values(new.id,(select email from public.supportos_users where id=new.id),'password.change',new.id::text,
  jsonb_build_object('source','supabase_auth'),jsonb_build_object('changed',true),reference);
 return null;
end $$;
revoke all on function supportos_private.record_auth_password_change() from public,anon,authenticated,service_role;
create trigger supportos_auth_password_history after update of encrypted_password on auth.users
 for each row when(old.encrypted_password is distinct from new.encrypted_password) execute function supportos_private.record_auth_password_change();

create function public.supportos_record_mfa_login(subject uuid,sid uuid,ip_digest text,agent text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare device jsonb;
begin
 if public.supportos_mfa_session_state(subject,sid)->>'status' is distinct from 'approved' then return jsonb_build_object('error','invalid_session'); end if;
 device:=supportos_private.security_device(left(agent,512));
 insert into public.supportos_login_events(user_id,session_id,event_type,event_ref,ip_hash,browser,os)
 values(subject,sid,'login_approved','mfa-login:'||sid,ip_digest,device->>'browser',device->>'os') on conflict do nothing;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.supportos_record_mfa_login(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.supportos_record_mfa_login(uuid,uuid,text,text) to service_role;
notify pgrst,'reload schema';

-- ===== 20261013104812_optional_mfa_enrollment.sql =====
-- MFA is opt-in from account settings. Once any verified factor exists, every
-- application session still needs a live verified TOTP factor and an AAL2 JWT.
create or replace function supportos_private.mfa_session_state(subject uuid,sid uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare enabled boolean;
begin
 if (auth.uid() is not null and auth.uid()<>subject) or not supportos_private.session_live(subject,sid) then
  return jsonb_build_object('status','invalid_session');
 end if;
 enabled:=exists(select 1 from auth.mfa_factors where user_id=subject and status::text='verified');
 if not enabled then
  return jsonb_build_object('status','approved','mfaEnabled',false);
 end if;
 if exists(select 1 from auth.sessions s join auth.mfa_factors f on f.id=s.factor_id and f.user_id=s.user_id
  where s.id=sid and s.user_id=subject and s.aal::text='aal2' and f.factor_type::text='totp' and f.status::text='verified') then
  return jsonb_build_object('status','approved','mfaEnabled',true);
 end if;
 return jsonb_build_object('status','mfa_required','mfaEnabled',true);
end $$;

-- Existing RLS policies use this compatibility helper. Opting out never bypasses
-- session revocation or RBAC; enrolled accounts still require the exact AAL2 JWT.
create or replace function supportos_private.telegram_session_approved() returns boolean
language sql stable security definer set search_path='' as $$
 select state->>'status'='approved'
  and (state->>'mfaEnabled'='false' or coalesce(auth.jwt()->>'aal'='aal2',false))
 from (select supportos_private.mfa_session_state(auth.uid(),(auth.jwt()->>'session_id')::uuid) state) s;
$$;

-- Administrative changes keep their existing fresh TOTP requirement, including
-- invalidation of an outstanding permit if the verified factor is removed.
create or replace function supportos_private.critical_allowed(actor uuid,sid uuid,operation text,target text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; state jsonb;
begin
 state:=public.supportos_mfa_session_state(actor,sid);
 if state->>'status' is distinct from 'approved' or state->>'mfaEnabled' is distinct from 'true' then return false; end if;
 ctx:=public.supportos_rbac_context(actor);
 if ctx->>'status' is distinct from 'active' then return false; end if;
 if operation in ('sessions.revoke_others') then
  return target=actor::text and (ctx->'permissions') ? 'work';
 elsif operation='user.update' then
  return (ctx->'permissions') ? 'users.manage' and target<>actor::text
   and exists(select 1 from public.supportos_users where id::text=target)
   and not exists(select 1 from public.supportos_user_roles where user_id::text=target and role_id='creator');
 elsif operation='user.create' then return (ctx->'permissions') ? 'users.manage';
 elsif operation in ('role.save','role.delete') then
  return (ctx->'permissions') ? 'roles.manage' and target ~ '^[a-z][a-z0-9_]{1,39}$' and target<>'creator'
   and not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=target);
 end if;
 return false;
end $$;
notify pgrst,'reload schema';

-- ===== 20261014111330_admin_account_management.sql =====
-- Auth remains responsible for password hashing and deleting identities. The
-- server must claim an exact, fresh TOTP permit before crossing that API boundary.
alter table public.supportos_telegram_critical_requests drop constraint supportos_telegram_critical_requests_action_check;
alter table public.supportos_telegram_critical_requests add constraint supportos_telegram_critical_requests_action_check
 check(action in ('sessions.revoke_others','telegram.unlink','telegram.change','user.update','role.save','role.delete','user.create','user.password','user.delete'));
alter table public.supportos_telegram_critical_requests add column account_snapshot jsonb;

-- Retain shared content and its revisions when the author's account is removed.
alter table public.supportos_ai_guidance drop constraint supportos_ai_guidance_updated_by_fkey;
alter table public.supportos_ai_guidance add constraint supportos_ai_guidance_updated_by_fkey foreign key(updated_by) references auth.users(id) on delete set null;
alter table public.supportos_shared_content drop constraint supportos_shared_content_updated_by_fkey;
alter table public.supportos_shared_content add constraint supportos_shared_content_updated_by_fkey foreign key(updated_by) references public.supportos_users(id) on delete set null;
alter table public.supportos_content_revisions drop constraint supportos_content_revisions_updated_by_fkey;
alter table public.supportos_content_revisions add constraint supportos_content_revisions_updated_by_fkey foreign key(updated_by) references public.supportos_users(id) on delete set null;
alter table public.supportos_ai_feedback_reviews alter column actor_id drop not null;
alter table public.supportos_ai_feedback_reviews drop constraint supportos_ai_feedback_reviews_actor_id_fkey;
alter table public.supportos_ai_feedback_reviews add constraint supportos_ai_feedback_reviews_actor_id_fkey foreign key(actor_id) references auth.users(id) on delete set null;

create or replace function supportos_private.critical_target(actor uuid,operation text,payload jsonb) returns text
language sql immutable security invoker set search_path='' as $$
 select case when operation='sessions.revoke_others' then actor::text
 when operation='user.create' then lower(trim(payload->>'email'))
 when operation in ('user.update','user.password','user.delete','role.save','role.delete') then payload->>'id' end;
$$;
create or replace function supportos_private.critical_allowed(actor uuid,sid uuid,operation text,target text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; state jsonb;
begin
 state:=public.supportos_mfa_session_state(actor,sid);
 if state->>'status' is distinct from 'approved' or state->>'mfaEnabled' is distinct from 'true' then return false; end if;
 ctx:=public.supportos_rbac_context(actor);
 if ctx->>'status' is distinct from 'active' then return false; end if;
 if operation='sessions.revoke_others' then return target=actor::text and (ctx->'permissions') ? 'work';
 elsif operation in ('user.update','user.password','user.delete') then
  return (ctx->'permissions') ? 'users.manage' and target<>actor::text
   and exists(select 1 from public.supportos_users where id::text=target)
   and not exists(select 1 from public.supportos_user_roles where user_id::text=target and role_id='creator')
   and (operation='user.update' or exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator')
    or not exists(select 1 from public.supportos_user_roles ur join public.supportos_role_permissions rp on rp.role_id=ur.role_id
     where ur.user_id::text=target and not (ctx->'permissions') ? rp.permission_id));
 elsif operation='user.create' then return (ctx->'permissions') ? 'users.manage';
 elsif operation in ('role.save','role.delete') then
  return (ctx->'permissions') ? 'roles.manage' and target ~ '^[a-z][a-z0-9_]{1,39}$' and target<>'creator'
   and not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=target);
 end if;
 return false;
end $$;

-- A narrow private bridge into managed Auth tables; never callable by clients.
create function supportos_private.revoke_account_sessions(actor uuid,sid uuid,subject uuid,request_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare c public.supportos_telegram_critical_requests;
begin
 if auth.uid() is not null then raise exception using errcode='42501',message='Server only'; end if;
 select * into c from public.supportos_telegram_critical_requests where id=request_id;
 if not found or c.actor_id<>actor or c.session_id<>sid or c.target<>subject::text or c.status<>'consumed'
  or c.action not in ('user.password','user.delete') or c.expires_at<=now()
  or not coalesce(supportos_private.critical_allowed(actor,sid,c.action,c.target),false)
 then raise exception using errcode='42501',message='Нет права завершать сессии сотрудника'; end if;
 delete from auth.sessions where user_id=subject;
end $$;
revoke all on function supportos_private.revoke_account_sessions(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function supportos_private.revoke_account_sessions(uuid,uuid,uuid,uuid) to service_role;

create or replace function public.supportos_critical_execute(actor uuid,sid uuid,operation text,payload jsonb,request_id uuid,permit_digest text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_critical_requests; result jsonb; subject public.supportos_users;
begin
 perform pg_advisory_xact_lock(71532841);
 select * into c from public.supportos_telegram_critical_requests where id=request_id for update;
 if not found or c.actor_id<>actor or c.session_id<>sid or c.action<>operation
  or c.target is distinct from supportos_private.critical_target(actor,operation,payload)
  or c.payload_hash<>encode(sha256(convert_to(payload::text,'UTF8')),'hex') or c.permit_hash is distinct from permit_digest
 then return jsonb_build_object('error','invalid'); end if;
 if c.status in ('consumed','completed') then return jsonb_build_object('error','processed'); end if;
 if c.status<>'approved' then return jsonb_build_object('error','not_approved'); end if;
 if c.expires_at<=now() or not coalesce(supportos_private.critical_allowed(actor,sid,operation,c.target),false)
 then update public.supportos_telegram_critical_requests set status='expired' where id=c.id; return jsonb_build_object('error','expired'); end if;
 if operation in ('user.password','user.delete') then
  select * into subject from public.supportos_users where id::text=c.target for update;
  if (payload->>'version')::integer is distinct from subject.version then raise exception using errcode='40001',message='Данные изменились. Обновите список'; end if;
  if operation='user.password' and coalesce(payload->>'password_digest','') !~ '^[a-f0-9]{64}$' then return jsonb_build_object('error','invalid'); end if;
  update public.supportos_telegram_critical_requests set account_snapshot=jsonb_build_object('email',subject.email,'status',subject.status,'version',subject.version) where id=c.id;
 end if;
 update public.supportos_telegram_critical_requests set status='consumed',consumed_at=now() where id=c.id;
 if operation in ('user.update','role.save','role.delete') then
  result:=public.supportos_rbac_change(actor,operation,payload);
  update public.supportos_telegram_critical_requests set status='completed' where id=c.id;
  return result;
 elsif operation in ('user.password','user.delete') then
  perform supportos_private.revoke_account_sessions(actor,sid,subject.id,c.id);
  update public.supportos_users set version=version+1,updated_at=now() where id=subject.id;
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data,event_ref)
  values(actor,(select email from public.supportos_users where id=actor),operation||'.requested',c.target,
   jsonb_build_object('email',subject.email),jsonb_build_object('phase','auth_pending'),'critical-request:'||c.id);
 end if;
 return jsonb_build_object('ok',true);
end $$;

create function public.supportos_account_action_completed(actor uuid,sid uuid,request_id uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_critical_requests;
begin
 select * into c from public.supportos_telegram_critical_requests where id=request_id and actor_id=actor and session_id=sid for update;
 if not found or c.status<>'consumed' or c.action not in ('user.password','user.delete') then return jsonb_build_object('error','invalid'); end if;
 if c.action='user.delete' and exists(select 1 from public.supportos_users where id::text=c.target) then return jsonb_build_object('error','not_completed'); end if;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data,event_ref)
 values(actor,(select email from public.supportos_users where id=actor),c.action,c.target,c.account_snapshot,
  jsonb_build_object('completed',true,'sessions_revoked',true),'critical-complete:'||c.id);
 update public.supportos_telegram_critical_requests set status='completed' where id=c.id;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.supportos_account_action_completed(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.supportos_account_action_completed(uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';

-- ===== 20261014112108_admin_password_session_completion.sql =====
-- A login can race the external Auth call. Revoke again after a successful
-- password update, before recording completion, so that those sessions close too.
create or replace function public.supportos_account_action_completed(actor uuid,sid uuid,request_id uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_critical_requests;
begin
 select * into c from public.supportos_telegram_critical_requests where id=request_id and actor_id=actor and session_id=sid for update;
 if not found or c.status<>'consumed' or c.action not in ('user.password','user.delete') then return jsonb_build_object('error','invalid'); end if;
 if c.action='user.delete' and exists(select 1 from public.supportos_users where id::text=c.target) then return jsonb_build_object('error','not_completed'); end if;
 if c.action='user.password' then perform supportos_private.revoke_account_sessions(actor,sid,c.target::uuid,c.id); end if;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data,event_ref)
 values(actor,(select email from public.supportos_users where id=actor),c.action,c.target,c.account_snapshot,
  jsonb_build_object('completed',true,'sessions_revoked',true),'critical-complete:'||c.id);
 update public.supportos_telegram_critical_requests set status='completed' where id=c.id;
 return jsonb_build_object('ok',true);
end $$;
notify pgrst,'reload schema';

-- ===== 20261014112652_admin_account_confirmation_dialog.sql =====
-- Password changes and deletion use the administrator's live application
-- session and RBAC. They no longer require a separate TOTP challenge.
create or replace function supportos_private.critical_allowed(actor uuid,sid uuid,operation text,target text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; state jsonb;
begin
 state:=public.supportos_mfa_session_state(actor,sid);
 if state->>'status' is distinct from 'approved' then return false; end if;
 if operation not in ('user.password','user.delete') and state->>'mfaEnabled' is distinct from 'true' then return false; end if;
 ctx:=public.supportos_rbac_context(actor);
 if ctx->>'status' is distinct from 'active' then return false; end if;
 if operation='sessions.revoke_others' then return target=actor::text and (ctx->'permissions') ? 'work';
 elsif operation in ('user.update','user.password','user.delete') then
  return (ctx->'permissions') ? 'users.manage' and target<>actor::text
   and exists(select 1 from public.supportos_users where id::text=target)
   and not exists(select 1 from public.supportos_user_roles where user_id::text=target and role_id='creator')
   and (operation='user.update' or exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator')
    or not exists(select 1 from public.supportos_user_roles ur join public.supportos_role_permissions rp on rp.role_id=ur.role_id
     where ur.user_id::text=target and not (ctx->'permissions') ? rp.permission_id));
 elsif operation='user.create' then return (ctx->'permissions') ? 'users.manage';
 elsif operation in ('role.save','role.delete') then
  return (ctx->'permissions') ? 'roles.manage' and target ~ '^[a-z][a-z0-9_]{1,39}$' and target<>'creator'
   and not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=target);
 end if;
 return false;
end $$;

create function public.supportos_prepare_account_action(actor uuid,sid uuid,operation text,payload jsonb,request_id uuid,ip_digest text,agent text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare target_id text; device jsonb; permit_digest text;
begin
 perform pg_advisory_xact_lock(71532841);
 if operation not in ('user.password','user.delete') or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>8192 then return jsonb_build_object('error','invalid'); end if;
 target_id:=supportos_private.critical_target(actor,operation,payload);
 if target_id is null or not coalesce(supportos_private.critical_allowed(actor,sid,operation,target_id),false) then return jsonb_build_object('error','forbidden'); end if;
 device:=supportos_private.security_device(left(agent,512));
 permit_digest:=encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex');
 insert into public.supportos_telegram_critical_requests(id,actor_id,session_id,action,target,payload_hash,challenge_hash,permit_hash,ip_hash,browser,os,status)
 values(request_id,actor,sid,operation,target_id,encode(sha256(convert_to(payload::text,'UTF8')),'hex'),encode(sha256(convert_to(request_id::text,'UTF8')),'hex'),permit_digest,ip_digest,device->>'browser',device->>'os','approved');
 return public.supportos_critical_execute(actor,sid,operation,payload,request_id,permit_digest);
exception when serialization_failure then return jsonb_build_object('error','conflict');
end $$;
revoke all on function public.supportos_prepare_account_action(uuid,uuid,text,jsonb,uuid,text,text) from public,anon,authenticated;
grant execute on function public.supportos_prepare_account_action(uuid,uuid,text,jsonb,uuid,text,text) to service_role;
notify pgrst,'reload schema';

-- ===== 20261014114417_admin_create_confirmation_dialog.sql =====
-- Password changes and deletion use the administrator's live application
-- session and RBAC. They no longer require a separate TOTP challenge.
create or replace function supportos_private.critical_allowed(actor uuid,sid uuid,operation text,target text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; state jsonb;
begin
 state:=public.supportos_mfa_session_state(actor,sid);
 if state->>'status' is distinct from 'approved' then return false; end if;
 if operation not in ('user.password','user.delete','user.create') and state->>'mfaEnabled' is distinct from 'true' then return false; end if;
 ctx:=public.supportos_rbac_context(actor);
 if ctx->>'status' is distinct from 'active' then return false; end if;
 if operation='sessions.revoke_others' then return target=actor::text and (ctx->'permissions') ? 'work';
 elsif operation in ('user.update','user.password','user.delete') then
  return (ctx->'permissions') ? 'users.manage' and target<>actor::text
   and exists(select 1 from public.supportos_users where id::text=target)
   and not exists(select 1 from public.supportos_user_roles where user_id::text=target and role_id='creator')
   and (operation='user.update' or exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator')
    or not exists(select 1 from public.supportos_user_roles ur join public.supportos_role_permissions rp on rp.role_id=ur.role_id
     where ur.user_id::text=target and not (ctx->'permissions') ? rp.permission_id));
 elsif operation='user.create' then return (ctx->'permissions') ? 'users.manage';
 elsif operation in ('role.save','role.delete') then
  return (ctx->'permissions') ? 'roles.manage' and target ~ '^[a-z][a-z0-9_]{1,39}$' and target<>'creator'
   and not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=target);
 end if;
 return false;
end $$;

create or replace function public.supportos_prepare_account_action(actor uuid,sid uuid,operation text,payload jsonb,request_id uuid,ip_digest text,agent text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare target_id text; device jsonb; permit_digest text;
begin
 perform pg_advisory_xact_lock(71532841);
 if operation not in ('user.password','user.delete','user.create') or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>8192 then return jsonb_build_object('error','invalid'); end if;
 target_id:=supportos_private.critical_target(actor,operation,payload);
 if target_id is null or not coalesce(supportos_private.critical_allowed(actor,sid,operation,target_id),false) then return jsonb_build_object('error','forbidden'); end if;
 if operation='user.create' then
  if jsonb_typeof(payload->'roles') is distinct from 'array' or jsonb_array_length(payload->'roles') not between 1 and 30 then return jsonb_build_object('error','invalid'); end if;
  if exists(select 1 from jsonb_array_elements(payload->'roles') x where jsonb_typeof(x)<>'string')
   or exists(select 1 from jsonb_array_elements_text(payload->'roles') x where not exists(select 1 from public.supportos_roles r where r.id=x.value)) then return jsonb_build_object('error','invalid'); end if;
  if not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator')
   and (payload->'roles' ? 'creator' or exists(select 1 from public.supportos_role_permissions rp
    where payload->'roles' ? rp.role_id and not (public.supportos_rbac_context(actor)->'permissions') ? rp.permission_id))
  then return jsonb_build_object('error','forbidden'); end if;
 end if;
 device:=supportos_private.security_device(left(agent,512));
 permit_digest:=encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex');
 insert into public.supportos_telegram_critical_requests(id,actor_id,session_id,action,target,payload_hash,challenge_hash,permit_hash,ip_hash,browser,os,status)
 values(request_id,actor,sid,operation,target_id,encode(sha256(convert_to(payload::text,'UTF8')),'hex'),encode(sha256(convert_to(request_id::text,'UTF8')),'hex'),permit_digest,ip_digest,device->>'browser',device->>'os','approved');
 return public.supportos_critical_execute(actor,sid,operation,payload,request_id,permit_digest);
exception when serialization_failure then return jsonb_build_object('error','conflict');
end $$;
revoke all on function public.supportos_prepare_account_action(uuid,uuid,text,jsonb,uuid,text,text) from public,anon,authenticated;
grant execute on function public.supportos_prepare_account_action(uuid,uuid,text,jsonb,uuid,text,text) to service_role;
notify pgrst,'reload schema';

-- ===== 20261014114917_admin_access_confirmation_dialog.sql =====
-- Access changes use the administrator's verified application session and an ordinary confirmation.
-- session and RBAC. They no longer require a separate TOTP challenge.
create or replace function supportos_private.critical_allowed(actor uuid,sid uuid,operation text,target text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; state jsonb;
begin
 state:=public.supportos_mfa_session_state(actor,sid);
 if state->>'status' is distinct from 'approved' then return false; end if;
 if operation not in ('user.password','user.delete','user.create','user.update','role.save','role.delete') and state->>'mfaEnabled' is distinct from 'true' then return false; end if;
 ctx:=public.supportos_rbac_context(actor);
 if ctx->>'status' is distinct from 'active' then return false; end if;
 if operation='sessions.revoke_others' then return target=actor::text and (ctx->'permissions') ? 'work';
 elsif operation in ('user.update','user.password','user.delete') then
  return (ctx->'permissions') ? 'users.manage' and target<>actor::text
   and exists(select 1 from public.supportos_users where id::text=target)
   and not exists(select 1 from public.supportos_user_roles where user_id::text=target and role_id='creator')
   and (operation='user.update' or exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator')
    or not exists(select 1 from public.supportos_user_roles ur join public.supportos_role_permissions rp on rp.role_id=ur.role_id
     where ur.user_id::text=target and not (ctx->'permissions') ? rp.permission_id));
 elsif operation='user.create' then return (ctx->'permissions') ? 'users.manage';
 elsif operation in ('role.save','role.delete') then
  return (ctx->'permissions') ? 'roles.manage' and target ~ '^[a-z][a-z0-9_]{1,39}$' and target<>'creator'
   and not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=target);
 end if;
 return false;
end $$;

create or replace function public.supportos_prepare_account_action(actor uuid,sid uuid,operation text,payload jsonb,request_id uuid,ip_digest text,agent text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare target_id text; device jsonb; permit_digest text; result jsonb;
begin
 perform pg_advisory_xact_lock(71532841);
 if operation not in ('user.password','user.delete','user.create','user.update','role.save','role.delete') or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>8192 then return jsonb_build_object('error','invalid'); end if;
 target_id:=supportos_private.critical_target(actor,operation,payload);
 if target_id is null or not coalesce(supportos_private.critical_allowed(actor,sid,operation,target_id),false) then return jsonb_build_object('error','forbidden'); end if;
 if operation='user.create' then
  if jsonb_typeof(payload->'roles') is distinct from 'array' or jsonb_array_length(payload->'roles') not between 1 and 30 then return jsonb_build_object('error','invalid'); end if;
  if exists(select 1 from jsonb_array_elements(payload->'roles') x where jsonb_typeof(x)<>'string')
   or exists(select 1 from jsonb_array_elements_text(payload->'roles') x where not exists(select 1 from public.supportos_roles r where r.id=x.value)) then return jsonb_build_object('error','invalid'); end if;
  if not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator')
   and (payload->'roles' ? 'creator' or exists(select 1 from public.supportos_role_permissions rp
    where payload->'roles' ? rp.role_id and not (public.supportos_rbac_context(actor)->'permissions') ? rp.permission_id))
  then return jsonb_build_object('error','forbidden'); end if;
 end if;
 device:=supportos_private.security_device(left(agent,512));
 permit_digest:=encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex');
 insert into public.supportos_telegram_critical_requests(id,actor_id,session_id,action,target,payload_hash,challenge_hash,permit_hash,ip_hash,browser,os,status)
 values(request_id,actor,sid,operation,target_id,encode(sha256(convert_to(payload::text,'UTF8')),'hex'),encode(sha256(convert_to(request_id::text,'UTF8')),'hex'),permit_digest,ip_digest,device->>'browser',device->>'os','approved');
 result:=public.supportos_critical_execute(actor,sid,operation,payload,request_id,permit_digest);
 if result ? 'error' then return result; end if;
 return jsonb_build_object('ok',true,'result',result);
exception when serialization_failure then return jsonb_build_object('error','conflict');
 when insufficient_privilege then return jsonb_build_object('error','forbidden');
 when raise_exception or invalid_text_representation or check_violation then return jsonb_build_object('error','invalid');
end $$;
revoke all on function public.supportos_prepare_account_action(uuid,uuid,text,jsonb,uuid,text,text) from public,anon,authenticated;
grant execute on function public.supportos_prepare_account_action(uuid,uuid,text,jsonb,uuid,text,text) to service_role;
notify pgrst,'reload schema';

-- ===== 20261014122016_admin_user_security.sql =====
-- Ordinary administrator confirmation; authorization always uses the live session and database RBAC.
-- This migration adds capabilities only. It does not disable anyone's MFA or revoke existing sessions.
alter table public.supportos_telegram_critical_requests drop constraint supportos_telegram_critical_requests_action_check;
alter table public.supportos_telegram_critical_requests add constraint supportos_telegram_critical_requests_action_check
 check(action in ('sessions.revoke_others','telegram.unlink','telegram.change','user.update','role.save','role.delete','user.create','user.password','user.delete','user.mfa.reset','user.sessions.revoke'));

create or replace function supportos_private.critical_target(actor uuid,operation text,payload jsonb) returns text
language sql immutable security invoker set search_path='' as $$
 select case when operation='sessions.revoke_others' then actor::text
 when operation='user.create' then lower(trim(payload->>'email'))
 when operation in ('user.update','user.password','user.delete','user.mfa.reset','user.sessions.revoke','role.save','role.delete') then payload->>'id' end;
$$;

create or replace function supportos_private.critical_allowed(actor uuid,sid uuid,operation text,target text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; state jsonb;
begin
 state:=public.supportos_mfa_session_state(actor,sid);
 if state->>'status' is distinct from 'approved' then return false; end if;
 if operation not in ('user.password','user.delete','user.mfa.reset','user.sessions.revoke','user.create','user.update','role.save','role.delete') and state->>'mfaEnabled' is distinct from 'true' then return false; end if;
 ctx:=public.supportos_rbac_context(actor);
 if ctx->>'status' is distinct from 'active' then return false; end if;
 if operation='sessions.revoke_others' then return target=actor::text and (ctx->'permissions') ? 'work';
 elsif operation in ('user.update','user.password','user.delete','user.mfa.reset','user.sessions.revoke') then
  return (ctx->'permissions') ? 'users.manage' and target<>actor::text
   and exists(select 1 from public.supportos_users where id::text=target)
   and not exists(select 1 from public.supportos_user_roles where user_id::text=target and role_id='creator')
   and (operation='user.update' or exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator')
    or not exists(select 1 from public.supportos_user_roles ur join public.supportos_role_permissions rp on rp.role_id=ur.role_id
     where ur.user_id::text=target and not (ctx->'permissions') ? rp.permission_id));
 elsif operation='user.create' then return (ctx->'permissions') ? 'users.manage';
 elsif operation in ('role.save','role.delete') then
  return (ctx->'permissions') ? 'roles.manage' and target ~ '^[a-z][a-z0-9_]{1,39}$' and target<>'creator'
   and not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=target);
 end if;
 return false;
end $$;

create or replace function supportos_private.revoke_account_sessions(actor uuid,sid uuid,subject uuid,request_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare c public.supportos_telegram_critical_requests;
begin
 if auth.uid() is not null then raise exception using errcode='42501',message='Server only'; end if;
 select * into c from public.supportos_telegram_critical_requests where id=request_id;
 if not found or c.actor_id<>actor or c.session_id<>sid or c.target<>subject::text or c.status<>'consumed'
  or c.action not in ('user.password','user.delete','user.mfa.reset','user.sessions.revoke') or c.expires_at<=now()
  or not coalesce(supportos_private.critical_allowed(actor,sid,c.action,c.target),false)
 then raise exception using errcode='42501',message='Нет права завершать сессии сотрудника'; end if;
 delete from auth.sessions where user_id=subject;
end $$;

-- Auth metadata is read through a narrow, request-bound, server-only bridge.
create function supportos_private.account_security_snapshot(actor uuid,sid uuid,subject uuid,request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.supportos_telegram_critical_requests;
begin
 if auth.uid() is not null then raise exception using errcode='42501',message='Server only'; end if;
 select * into c from public.supportos_telegram_critical_requests where id=request_id;
 if not found or c.actor_id<>actor or c.session_id<>sid or c.target<>subject::text
  or c.status not in ('approved','consumed') or c.action not in ('user.mfa.reset','user.sessions.revoke')
  or c.expires_at<=now() or not coalesce(supportos_private.critical_allowed(actor,sid,c.action,c.target),false)
 then raise exception using errcode='42501',message='Нет права проверять безопасность сотрудника'; end if;
 return jsonb_build_object('mfa_enabled',exists(select 1 from auth.mfa_factors where user_id=subject and status::text='verified'),
  'mfa_factors',(select count(*) from auth.mfa_factors where user_id=subject),
  'sessions',(select count(*) from auth.sessions where user_id=subject));
end $$;
revoke all on function supportos_private.account_security_snapshot(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function supportos_private.account_security_snapshot(uuid,uuid,uuid,uuid) to service_role;

create or replace function public.supportos_critical_execute(actor uuid,sid uuid,operation text,payload jsonb,request_id uuid,permit_digest text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_critical_requests; result jsonb; subject public.supportos_users;
begin
 perform pg_advisory_xact_lock(71532841);
 select * into c from public.supportos_telegram_critical_requests where id=request_id for update;
 if not found or c.actor_id<>actor or c.session_id<>sid or c.action<>operation
  or c.target is distinct from supportos_private.critical_target(actor,operation,payload)
  or c.payload_hash<>encode(sha256(convert_to(payload::text,'UTF8')),'hex') or c.permit_hash is distinct from permit_digest
 then return jsonb_build_object('error','invalid'); end if;
 if c.status in ('consumed','completed') then return jsonb_build_object('error','processed'); end if;
 if c.status<>'approved' then return jsonb_build_object('error','not_approved'); end if;
 if c.expires_at<=now() or not coalesce(supportos_private.critical_allowed(actor,sid,operation,c.target),false)
 then update public.supportos_telegram_critical_requests set status='expired' where id=c.id; return jsonb_build_object('error','expired'); end if;
 if operation in ('user.password','user.delete','user.mfa.reset','user.sessions.revoke') then
  select * into subject from public.supportos_users where id::text=c.target for update;
  if (payload->>'version')::integer is distinct from subject.version then raise exception using errcode='40001',message='Данные изменились. Обновите список'; end if;
  if operation='user.password' and coalesce(payload->>'password_digest','') !~ '^[a-f0-9]{64}$' then return jsonb_build_object('error','invalid'); end if;
  update public.supportos_telegram_critical_requests set account_snapshot=jsonb_build_object('email',subject.email,'status',subject.status,'version',subject.version)
   || case when operation in ('user.mfa.reset','user.sessions.revoke') then supportos_private.account_security_snapshot(actor,sid,subject.id,c.id) else '{}'::jsonb end where id=c.id;
 end if;
 update public.supportos_telegram_critical_requests set status='consumed',consumed_at=now() where id=c.id;
 if operation in ('user.update','role.save','role.delete') then
  result:=public.supportos_rbac_change(actor,operation,payload);
  update public.supportos_telegram_critical_requests set status='completed' where id=c.id;
  return result;
 elsif operation in ('user.password','user.delete','user.mfa.reset','user.sessions.revoke') then
  perform supportos_private.revoke_account_sessions(actor,sid,subject.id,c.id);
  update public.supportos_users set version=version+1,updated_at=now() where id=subject.id;
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data,event_ref)
  values(actor,(select email from public.supportos_users where id=actor),operation||'.requested',c.target,
   jsonb_build_object('email',subject.email),jsonb_build_object('phase','auth_pending'),'critical-request:'||c.id);
 end if;
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.supportos_prepare_account_action(actor uuid,sid uuid,operation text,payload jsonb,request_id uuid,ip_digest text,agent text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare target_id text; device jsonb; permit_digest text; result jsonb;
begin
 perform pg_advisory_xact_lock(71532841);
 if operation not in ('user.password','user.delete','user.mfa.reset','user.sessions.revoke','user.create','user.update','role.save','role.delete') or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>8192 then return jsonb_build_object('error','invalid'); end if;
 target_id:=supportos_private.critical_target(actor,operation,payload);
 if target_id is null or not coalesce(supportos_private.critical_allowed(actor,sid,operation,target_id),false) then return jsonb_build_object('error','forbidden'); end if;
 if operation='user.create' then
  if jsonb_typeof(payload->'roles') is distinct from 'array' or jsonb_array_length(payload->'roles') not between 1 and 30 then return jsonb_build_object('error','invalid'); end if;
  if exists(select 1 from jsonb_array_elements(payload->'roles') x where jsonb_typeof(x)<>'string')
   or exists(select 1 from jsonb_array_elements_text(payload->'roles') x where not exists(select 1 from public.supportos_roles r where r.id=x.value)) then return jsonb_build_object('error','invalid'); end if;
  if not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator')
   and (payload->'roles' ? 'creator' or exists(select 1 from public.supportos_role_permissions rp
    where payload->'roles' ? rp.role_id and not (public.supportos_rbac_context(actor)->'permissions') ? rp.permission_id))
  then return jsonb_build_object('error','forbidden'); end if;
 end if;
 device:=supportos_private.security_device(left(agent,512));
 permit_digest:=encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex');
 insert into public.supportos_telegram_critical_requests(id,actor_id,session_id,action,target,payload_hash,challenge_hash,permit_hash,ip_hash,browser,os,status)
 values(request_id,actor,sid,operation,target_id,encode(sha256(convert_to(payload::text,'UTF8')),'hex'),encode(sha256(convert_to(request_id::text,'UTF8')),'hex'),permit_digest,ip_digest,device->>'browser',device->>'os','approved');
 result:=public.supportos_critical_execute(actor,sid,operation,payload,request_id,permit_digest);
 if result ? 'error' then return result; end if;
 return jsonb_build_object('ok',true,'result',result);
exception when serialization_failure then return jsonb_build_object('error','conflict');
 when insufficient_privilege then return jsonb_build_object('error','forbidden');
 when raise_exception or invalid_text_representation or check_violation then return jsonb_build_object('error','invalid');
end $$;

-- Revoke again after the external MFA API call and verify all factors were removed before reporting success.
create or replace function public.supportos_account_action_completed(actor uuid,sid uuid,request_id uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.supportos_telegram_critical_requests; security_state jsonb;
begin
 select * into c from public.supportos_telegram_critical_requests where id=request_id and actor_id=actor and session_id=sid for update;
 if not found or c.status<>'consumed' or c.action not in ('user.password','user.delete','user.mfa.reset','user.sessions.revoke') then return jsonb_build_object('error','invalid'); end if;
 if c.action='user.delete' and exists(select 1 from public.supportos_users where id::text=c.target) then return jsonb_build_object('error','not_completed'); end if;
 if c.action in ('user.password','user.mfa.reset','user.sessions.revoke') then perform supportos_private.revoke_account_sessions(actor,sid,c.target::uuid,c.id); end if;
 if c.action in ('user.mfa.reset','user.sessions.revoke') then
  security_state:=supportos_private.account_security_snapshot(actor,sid,c.target::uuid,c.id);
  if c.action='user.mfa.reset' and (security_state->>'mfa_factors')::integer<>0 then return jsonb_build_object('error','not_completed'); end if;
 end if;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data,event_ref)
 values(actor,(select email from public.supportos_users where id=actor),c.action,c.target,c.account_snapshot,
  jsonb_build_object('completed',true,'sessions_revoked',true)||coalesce(security_state,'{}'::jsonb),'critical-complete:'||c.id);
 update public.supportos_telegram_critical_requests set status='completed' where id=c.id;
 return jsonb_build_object('ok',true);
end $$;
notify pgrst,'reload schema';

-- ===== 20261014162453_shared_library_editor.sql =====
-- Shared folder edits are atomic and cannot touch personal libraries.
create function public.supportos_shared_tree_change(actor uuid,sid uuid,entity text,operation text,payload jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; state jsonb; before_row jsonb; after_row jsonb; item_id text;
 item_name text; category text; parent text; tint text; next_order integer; siblings text[]; pos integer; other_pos integer; swap text;
begin
 perform pg_advisory_xact_lock(71532843);
 state:=public.supportos_mfa_session_state(actor,sid);
 ctx:=public.supportos_rbac_context(actor);
 if state->>'status' is distinct from 'approved' or ctx->>'status' is distinct from 'active'
  or not coalesce((ctx->'permissions') ?& array['binds.read','knowledge.write'],false)
 then raise exception using errcode='42501',message='Нет права изменять общую структуру'; end if;
 if entity is null or operation is null or entity not in ('category','folder') or operation not in ('save','delete','up','down')
  or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>8192
 then raise exception 'Некорректное действие со структурой'; end if;
 item_id:=payload->>'id';
 if item_id is not null and item_id !~ '^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,199}$' then raise exception 'Некорректный объект'; end if;
 if entity='category' then
  select to_jsonb(c) into before_row from public.supportos_categories c where c.id=item_id for update;
 else
  select to_jsonb(f) into before_row from public.supportos_folders f where f.id=item_id for update;
 end if;
 if before_row is not null and before_row->>'owner_id' is not null then raise exception using errcode='42501',message='Личная структура здесь недоступна'; end if;
 if item_id is not null and before_row is null then raise exception using errcode='40001',message='Объект уже удалён. Обновите дерево'; end if;
 if before_row is not null and (payload->>'expected')::timestamptz is distinct from (before_row->>'updated_at')::timestamptz
 then raise exception using errcode='40001',message='Структура изменена другим сотрудником. Обновите дерево'; end if;
 if before_row is null and operation<>'save' then raise exception 'Объект не выбран'; end if;
 if operation='save' then
  item_name:=trim(payload->>'name');
  tint:=nullif(payload->>'color','');
  if item_name is null or length(item_name) not between 1 and 120 then raise exception 'Название: от 1 до 120 символов'; end if;
  if tint is not null and tint !~ '^#([a-fA-F0-9]{3}|[a-fA-F0-9]{6}|[a-fA-F0-9]{8})$' then raise exception 'Некорректный цвет'; end if;
  if entity='folder' then
   category:=payload->>'categoryId'; parent:=nullif(payload->>'parentId','');
   if not exists(select 1 from public.supportos_categories c where c.id=category and c.owner_id is null) then raise exception 'Общий раздел не найден'; end if;
   if before_row is not null and category is distinct from before_row->>'category_id' then raise exception 'Папки перемещаются внутри своего раздела'; end if;
   if parent is not null then
    if not exists(select 1 from public.supportos_folders f where f.id=parent and f.category_id=category and f.owner_id is null) then raise exception 'Родительская папка недоступна'; end if;
    if parent=item_id or exists(with recursive ancestors(id,parent_id) as (
     select f.id,f.parent_id from public.supportos_folders f where f.id=parent
     union select f.id,f.parent_id from public.supportos_folders f join ancestors a on f.id=a.parent_id
    ) select 1 from ancestors where id=item_id) then raise exception 'Нельзя поместить папку внутрь себя или её дочерней папки'; end if;
   end if;
   if exists(select 1 from public.supportos_folders f where f.owner_id is null and f.category_id=category and f.parent_id is not distinct from parent and lower(f.name)=lower(item_name) and f.id is distinct from item_id) then raise exception 'Папка с таким названием уже есть'; end if;
   if before_row is null or parent is distinct from before_row->>'parent_id' then
    select coalesce(max(f.order_index),0)+1 into next_order from public.supportos_folders f where f.owner_id is null and f.category_id=category and f.parent_id is not distinct from parent;
   else next_order:=(before_row->>'order_index')::integer; end if;
   if item_id is null then
    item_id:='folder-'||gen_random_uuid();
    insert into public.supportos_folders(id,owner_id,category_id,parent_id,name,color,order_index) values(item_id,null,category,parent,item_name,tint,next_order) returning to_jsonb(supportos_folders.*) into after_row;
   else
    update public.supportos_folders f set name=item_name,parent_id=parent,color=tint,order_index=next_order,updated_at=clock_timestamp() where f.id=item_id returning to_jsonb(f.*) into after_row;
   end if;
  else
   if exists(select 1 from public.supportos_categories c where c.owner_id is null and lower(c.name)=lower(item_name) and c.id is distinct from item_id) then raise exception 'Раздел с таким названием уже есть'; end if;
   if item_id is null then
    item_id:='category-'||gen_random_uuid();
    select coalesce(max(c.order_index),0)+1 into next_order from public.supportos_categories c where c.owner_id is null;
    insert into public.supportos_categories(id,owner_id,name,color,order_index) values(item_id,null,item_name,tint,next_order) returning to_jsonb(supportos_categories.*) into after_row;
   else
    update public.supportos_categories c set name=item_name,color=tint,updated_at=clock_timestamp() where c.id=item_id returning to_jsonb(c.*) into after_row;
   end if;
  end if;
 elsif operation='delete' then
  if entity='folder' then
   if exists(select 1 from public.supportos_folders f where f.parent_id=item_id) or exists(select 1 from public.supportos_binds b where b.folder_id=item_id) then raise exception 'Папка содержит материалы или вложенные папки. Сначала переместите их'; end if;
   delete from public.supportos_folders f where f.id=item_id;
  else
   if exists(select 1 from public.supportos_folders f where f.category_id=item_id) or exists(select 1 from public.supportos_binds b where b.category_id=item_id) then raise exception 'Раздел не пуст. Сначала переместите его содержимое'; end if;
   delete from public.supportos_categories c where c.id=item_id;
  end if;
 else
  if entity='category' then
   select array_agg(c.id order by c.order_index,c.id) into siblings from public.supportos_categories c where c.owner_id is null;
  else
   select array_agg(f.id order by f.order_index,f.id) into siblings from public.supportos_folders f where f.owner_id is null and f.category_id=before_row->>'category_id' and f.parent_id is not distinct from before_row->>'parent_id';
  end if;
  pos:=array_position(siblings,item_id); other_pos:=pos+case when operation='up' then -1 else 1 end;
  if other_pos between 1 and array_length(siblings,1) then
   swap:=siblings[pos]; siblings[pos]:=siblings[other_pos]; siblings[other_pos]:=swap;
   if entity='category' then
    update public.supportos_categories c set order_index=array_position(siblings,c.id),updated_at=clock_timestamp() where c.id=any(siblings);
   else
    update public.supportos_folders f set order_index=array_position(siblings,f.id),updated_at=clock_timestamp() where f.id=any(siblings);
   end if;
  end if;
  if entity='category' then select to_jsonb(c) into after_row from public.supportos_categories c where c.id=item_id;
  else select to_jsonb(f) into after_row from public.supportos_folders f where f.id=item_id; end if;
 end if;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data)
 values(actor,(select email from public.supportos_users where id=actor),'library.'||entity||'.'||operation,item_id,before_row,after_row);
 return jsonb_build_object('ok',true,'row',after_row);
end $$;
revoke all on function public.supportos_shared_tree_change(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.supportos_shared_tree_change(uuid,uuid,text,text,jsonb) to service_role;

-- Serialize bind placement with folder deletion, including the existing REST save path.
-- The virtual supportos-shared category is retained for the legacy bulk publisher.
create or replace function public.supportos_shared_bind_location_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if new.owner_id is not null then return new; end if;
 perform pg_advisory_xact_lock(71532843);
 if tg_op='UPDATE' and new.category_id is not distinct from old.category_id
  and new.folder_id is not distinct from old.folder_id and old.owner_id is null then return new; end if;
 if new.category_id <> 'supportos-shared' and not exists(
  select 1 from public.supportos_categories c where c.id=new.category_id and c.owner_id is null
 ) then raise exception 'Общий раздел больше недоступен. Обновите структуру'; end if;
 if new.folder_id is not null and not exists(
  select 1 from public.supportos_folders f where f.id=new.folder_id and f.category_id=new.category_id and f.owner_id is null
 ) then raise exception 'Папка больше недоступна. Обновите структуру'; end if;
 return new;
end $$;
revoke all on function public.supportos_shared_bind_location_guard() from public,anon,authenticated;
grant execute on function public.supportos_shared_bind_location_guard() to service_role;
create trigger supportos_shared_bind_location_guard before insert or update of owner_id,category_id,folder_id
on public.supportos_binds for each row execute function public.supportos_shared_bind_location_guard();
notify pgrst,'reload schema';

-- ===== 20261014164837_shared_library_remove_containers.sql =====
-- Remove obsolete shared containers without deleting any bind or translation.
create function public.supportos_shared_tree_remove(actor uuid,sid uuid,entity text,payload jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; state jsonb; original jsonb; item_id text; category text; parent text;
 destination text; next_order integer; result jsonb; moved_folders integer:=0; moved_binds integer:=0;
begin
 perform pg_advisory_xact_lock(71532843);
 state:=public.supportos_mfa_session_state(actor,sid);
 ctx:=public.supportos_rbac_context(actor);
 if state->>'status' is distinct from 'approved' or ctx->>'status' is distinct from 'active'
  or not coalesce((ctx->'permissions') ?& array['binds.read','knowledge.write'],false)
 then raise exception using errcode='42501',message='Нет права изменять общую структуру'; end if;
 if entity is null or entity not in ('category','folder') or jsonb_typeof(payload) is distinct from 'object'
  or octet_length(payload::text)>8192 then raise exception 'Некорректное действие со структурой'; end if;
 if payload->>'strategy' is distinct from 'keep' then
  return public.supportos_shared_tree_change(actor,sid,entity,'delete',payload);
 end if;
 item_id:=payload->>'id';
 if entity='category' then
  select to_jsonb(c) into original from public.supportos_categories c where c.id=item_id for update;
 else
  select to_jsonb(f) into original from public.supportos_folders f where f.id=item_id for update;
 end if;
 if original is null then raise exception using errcode='40001',message='Объект уже удалён. Обновите дерево'; end if;
 if original->>'owner_id' is not null then raise exception using errcode='42501',message='Личная структура здесь недоступна'; end if;
 if (payload->>'expected')::timestamptz is distinct from (original->>'updated_at')::timestamptz
 then raise exception using errcode='40001',message='Структура изменена другим сотрудником. Обновите дерево'; end if;
 if entity='folder' then
  category:=original->>'category_id'; parent:=original->>'parent_id';
  if parent is not null and exists(with recursive ancestors(id,parent_id) as (
   select f.id,f.parent_id from public.supportos_folders f where f.id=parent
   union select f.id,f.parent_id from public.supportos_folders f join ancestors a on f.id=a.parent_id
  ) select 1 from ancestors where id=item_id) then raise exception 'Нарушена вложенность папок. Сначала переместите папку'; end if;
  if parent=item_id or (parent is not null and not exists(select 1 from public.supportos_folders f where f.id=parent and f.category_id=category and f.owner_id is null))
  then raise exception 'Родительская папка недоступна. Сначала переместите папку'; end if;
  if exists(select 1 from public.supportos_folders child join public.supportos_folders sibling
   on sibling.category_id=category and sibling.parent_id is not distinct from parent
   and sibling.owner_id is null and sibling.id<>item_id and lower(sibling.name)=lower(child.name)
   where child.parent_id=item_id and child.owner_id is null)
  then raise exception 'На уровень выше уже есть папка с таким названием. Сначала переименуйте вложенную папку'; end if;
  if exists(select 1 from public.supportos_folders f where f.parent_id=item_id and f.category_id<>category)
   or exists(select 1 from public.supportos_binds b where b.folder_id=item_id and b.category_id<>category)
  then raise exception 'Ссылки на папку требуют исправления. Сначала переместите материалы'; end if;
  select coalesce(max(f.order_index),0) into next_order from public.supportos_folders f
   where f.category_id=category and f.parent_id is not distinct from parent;
  with children as (select f.id,row_number() over(order by f.order_index,f.id)::integer n
   from public.supportos_folders f where f.parent_id=item_id)
  update public.supportos_folders f set parent_id=parent,order_index=next_order+children.n,updated_at=clock_timestamp()
   from children where f.id=children.id;
  get diagnostics moved_folders=row_count;
  -- Personal versions keep their owner, source, text and translations; only location changes.
  update public.supportos_binds b set folder_id=parent,updated_at=clock_timestamp() where b.folder_id=item_id;
  get diagnostics moved_binds=row_count;
 else
  destination:=nullif(payload->>'destinationCategoryId','');
  if not exists(select 1 from public.supportos_folders f where f.category_id=item_id)
   and not exists(select 1 from public.supportos_binds b where b.category_id=item_id)
  then return public.supportos_shared_tree_change(actor,sid,entity,'delete',payload); end if;
  if destination is null or destination=item_id or not exists(
   select 1 from public.supportos_categories c where c.id=destination and c.owner_id is null
  ) then raise exception 'Выберите другой общий раздел для содержимого. При необходимости сначала создайте новый'; end if;
  if exists(select 1 from public.supportos_folders child join public.supportos_folders sibling
   on sibling.category_id=destination and sibling.parent_id is null and sibling.owner_id is null
    and lower(sibling.name)=lower(child.name)
   where child.category_id=item_id and child.parent_id is null and child.owner_id is null)
  then raise exception 'В выбранном разделе уже есть папка с таким названием. Сначала переименуйте папку или выберите другой раздел'; end if;
  select coalesce(max(f.order_index),0) into next_order from public.supportos_folders f where f.category_id=destination and f.parent_id is null;
  with roots as (select f.id,row_number() over(order by f.order_index,f.id)::integer n from public.supportos_folders f where f.category_id=item_id and f.parent_id is null)
  update public.supportos_folders f set order_index=next_order+roots.n from roots where f.id=roots.id;
  update public.supportos_folders f set category_id=destination,updated_at=clock_timestamp() where f.category_id=item_id;
  get diagnostics moved_folders=row_count;
  update public.supportos_binds b set category_id=destination,updated_at=clock_timestamp() where b.category_id=item_id;
  get diagnostics moved_binds=row_count;
 end if;
 result:=public.supportos_shared_tree_change(actor,sid,entity,'delete',payload);
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data)
 values(actor,(select email from public.supportos_users where id=actor),'library.'||entity||'.contents-preserved',item_id,
  original,jsonb_build_object('destinationCategoryId',coalesce(destination,category),'parentId',parent,'foldersMoved',moved_folders,'bindsMoved',moved_binds));
 return result || jsonb_build_object('foldersMoved',moved_folders,'bindsMoved',moved_binds);
end $$;
revoke all on function public.supportos_shared_tree_remove(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.supportos_shared_tree_remove(uuid,uuid,text,jsonb) to service_role;

-- Personal branches can refer to shared containers too. Serialize their placement
-- with restructuring so a concurrent save cannot recreate an orphaned reference.
create or replace function public.supportos_shared_bind_location_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock(71532843);
 if tg_op='UPDATE' and new.category_id is not distinct from old.category_id
  and new.folder_id is not distinct from old.folder_id and new.owner_id is not distinct from old.owner_id then return new; end if;
 if new.category_id <> 'supportos-shared' and not exists(
  select 1 from public.supportos_categories c where c.id=new.category_id and (c.owner_id is null or c.owner_id=new.owner_id)
 ) then raise exception 'Раздел больше недоступен. Обновите структуру'; end if;
 if new.folder_id is not null and not exists(
  select 1 from public.supportos_folders f where f.id=new.folder_id and f.category_id=new.category_id and (f.owner_id is null or f.owner_id=new.owner_id)
 ) then raise exception 'Папка больше недоступна. Обновите структуру'; end if;
 return new;
end $$;
-- Take the structure lock before REST writes acquire individual row locks.
create function public.supportos_library_write_lock() returns trigger
language plpgsql security invoker set search_path='' as $$
begin perform pg_advisory_xact_lock(71532843); return null; end $$;
revoke all on function public.supportos_library_write_lock() from public,anon,authenticated;
grant execute on function public.supportos_library_write_lock() to service_role;
create trigger supportos_library_bind_write_lock before insert or update or delete on public.supportos_binds
 for each statement execute function public.supportos_library_write_lock();
create trigger supportos_library_folder_write_lock before insert or update or delete on public.supportos_folders
 for each statement execute function public.supportos_library_write_lock();
create trigger supportos_library_category_write_lock before insert or update or delete on public.supportos_categories
 for each statement execute function public.supportos_library_write_lock();

-- Validate final folder references at commit: an entire section can move in one
-- transaction even if child rows are visited before their parents.
create function public.supportos_library_folder_reference_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
declare current_folder public.supportos_folders%rowtype;
begin
 if tg_op='UPDATE' and new.category_id is not distinct from old.category_id
  and new.parent_id is not distinct from old.parent_id and new.owner_id is not distinct from old.owner_id then return null; end if;
 select * into current_folder from public.supportos_folders f where f.id=new.id;
 if not found then return null; end if;
 if current_folder.category_id<>'supportos-shared' and not exists(select 1 from public.supportos_categories c
  where c.id=current_folder.category_id and (c.owner_id is null or c.owner_id=current_folder.owner_id))
 then raise exception 'Раздел папки больше недоступен. Обновите структуру'; end if;
 if current_folder.parent_id is not null then
  if not exists(select 1 from public.supportos_folders f where f.id=current_folder.parent_id
   and f.category_id=current_folder.category_id and (f.owner_id is null or f.owner_id=current_folder.owner_id))
  then raise exception 'Родительская папка больше недоступна. Обновите структуру'; end if;
  if current_folder.parent_id=current_folder.id or exists(with recursive ancestors(id,parent_id) as (
   select f.id,f.parent_id from public.supportos_folders f where f.id=current_folder.parent_id
   union select f.id,f.parent_id from public.supportos_folders f join ancestors a on f.id=a.parent_id
  ) select 1 from ancestors where id=current_folder.id)
  then raise exception 'Нельзя поместить папку внутрь себя или её дочерней папки'; end if;
 end if;
 return null;
end $$;
revoke all on function public.supportos_library_folder_reference_guard() from public,anon,authenticated;
grant execute on function public.supportos_library_folder_reference_guard() to service_role;
create constraint trigger supportos_library_folder_reference_guard after insert or update on public.supportos_folders
 deferrable initially deferred for each row execute function public.supportos_library_folder_reference_guard();
notify pgrst,'reload schema';

-- ===== 20261014202340_shared_bind_archive.sql =====
-- Remove shared answers without destroying translations, history or personal versions.
create function public.supportos_shared_bind_archive(actor uuid,sid uuid,item_id text,expected timestamptz,archived boolean) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; state jsonb; before_row public.supportos_binds; after_row public.supportos_binds;
begin
 perform pg_advisory_xact_lock(71532843);
 state:=public.supportos_mfa_session_state(actor,sid);
 ctx:=public.supportos_rbac_context(actor);
 if state->>'status' is distinct from 'approved' or ctx->>'status' is distinct from 'active'
  or not coalesce((ctx->'permissions') ?& array['binds.read','knowledge.write'],false)
 then raise exception using errcode='42501',message='Нет права изменять общие бинды'; end if;
 if item_id is null or item_id !~ '^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,199}$' or expected is null or archived is null
 then raise exception 'Некорректная версия бинда'; end if;
 select b.* into before_row from public.supportos_binds b where b.id=item_id for update;
 if not found then raise exception using errcode='40001',message='Бинд уже удалён. Обновите дерево'; end if;
 if before_row.owner_id is not null then raise exception using errcode='42501',message='Личный бинд здесь недоступен'; end if;
 if before_row.updated_at is distinct from expected then raise exception using errcode='40001',message='Бинд изменён другим сотрудником. Обновите дерево'; end if;
 if coalesce(before_row.archived,false)=archived then raise exception using errcode='40001',message='Состояние бинда уже изменено. Обновите дерево'; end if;
 update public.supportos_binds b set archived=supportos_shared_bind_archive.archived,updated_at=clock_timestamp() where b.id=item_id returning b.* into after_row;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data)
 values(actor,(select email from public.supportos_users where id=actor),case when archived then 'library.bind.archive' else 'library.bind.restore' end,item_id,to_jsonb(before_row),to_jsonb(after_row));
 return to_jsonb(after_row);
end $$;
revoke all on function public.supportos_shared_bind_archive(uuid,uuid,text,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.supportos_shared_bind_archive(uuid,uuid,text,timestamptz,boolean) to service_role;

-- ===== 20261015054816_bind_tree_order.sql =====
alter table public.supportos_binds add column if not exists order_index integer not null default 0;
create index if not exists supportos_binds_location_order_idx on public.supportos_binds(owner_id,category_id,folder_id,order_index,id);

-- Transfer only location/order. Concurrent text edits are never overwritten by a drag.
create function public.supportos_bind_transfer(actor uuid,sid uuid,payload jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; state jsonb; destination text; folder text; before_id text; category_owner uuid; folder_owner uuid;
 source public.supportos_binds; target public.supportos_binds; copied public.supportos_binds; source_id text; source_ids text[]; moved_ids text[]:='{}'; affected text[]:='{}';
 replacements jsonb:='{}'; entry jsonb; can_write boolean; private_destination boolean; branch_owner uuid; siblings text[]; sequence_ids text[]; item text; slot integer; position integer; stamp timestamptz:=clock_timestamp();
begin
 perform pg_advisory_xact_lock(71532843);
 state:=public.supportos_mfa_session_state(actor,sid);ctx:=public.supportos_rbac_context(actor);
 if state->>'status' is distinct from 'approved' or ctx->>'status' is distinct from 'active' or not coalesce((ctx->'permissions') ? 'binds.read',false)
 then raise exception using errcode='42501',message='Нет доступа к переносу биндов'; end if;
 can_write:=coalesce((ctx->'permissions') ? 'knowledge.write',false);
 if jsonb_typeof(payload) is distinct from 'object' or jsonb_typeof(payload->'sources') is distinct from 'array' or jsonb_array_length(payload->'sources') not between 1 and 100 or octet_length(payload::text)>40000 then raise exception 'Выберите от 1 до 100 биндов'; end if;
 destination:=payload->>'categoryId';folder:=nullif(payload->>'folderId','');before_id:=nullif(payload->>'beforeId','');
 select c.owner_id into category_owner from public.supportos_categories c where c.id=destination;
 if not found or (category_owner is not null and category_owner<>actor) then raise exception using errcode='42501',message='Раздел назначения недоступен'; end if;
 if folder is not null then
  select f.owner_id into folder_owner from public.supportos_folders f where f.id=folder and f.category_id=destination;
  if not found or (folder_owner is not null and folder_owner<>actor) then raise exception using errcode='42501',message='Папка назначения недоступна'; end if;
 end if;
 private_destination:=category_owner is not null or folder_owner is not null;
 select array_agg(e->>'id') into source_ids from jsonb_array_elements(payload->'sources') e;
 if exists(select 1 from unnest(source_ids) i where i is null or i !~ '^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,199}$') or cardinality(source_ids)<>(select count(distinct i) from unnest(source_ids) i) or before_id=any(source_ids) then raise exception 'Некорректный список биндов'; end if;
 if before_id is not null then
  select b.* into target from public.supportos_binds b where b.id=before_id;
  if not found or target.archived or (target.owner_id is not null and target.owner_id<>actor) then raise exception using errcode='42501',message='Бинд назначения недоступен'; end if;
  if target.category_id<>destination or target.folder_id is distinct from folder then raise exception using errcode='40001',message='Расположение назначения изменилось. Обновите дерево'; end if;
  private_destination:=private_destination or target.owner_id is not null;
 end if;
 for entry in select value from jsonb_array_elements(payload->'sources') loop
  source_id:=entry->>'id';
  select b.* into source from public.supportos_binds b where b.id=source_id for update;
  if not found or source.archived then raise exception using errcode='40001',message='Бинд больше недоступен. Обновите дерево'; end if;
  if source.owner_id is not null and source.owner_id<>actor then raise exception using errcode='42501',message='Нельзя перемещать чужие бинды'; end if;
  if source.category_id is distinct from entry->>'categoryId' or source.folder_id is distinct from nullif(entry->>'folderId','') then raise exception using errcode='40001',message='Бинд уже перемещён другим сотрудником. Обновите дерево'; end if;
  if source.owner_id is null and (not can_write or private_destination) then
   select b.* into copied from public.supportos_binds b where b.owner_id=actor and b.source_bind_id=source.id and not b.archived order by b.updated_at desc,b.id limit 1 for update;
   if not found then
    copied:=jsonb_populate_record(null::public.supportos_binds,to_jsonb(source)||jsonb_build_object('id','bind-'||gen_random_uuid(),'slug','personal-'||gen_random_uuid(),'owner_id',actor,'source_bind_id',source.id,'source_hash',source.updated_at::text,'created_at',stamp,'updated_at',stamp));
    insert into public.supportos_binds select copied.*;
   end if;
   replacements:=replacements||jsonb_build_object(source.id,copied.id);source:=copied;
  end if;
  moved_ids:=array_append(moved_ids,source.id);
  update public.supportos_binds b set category_id=destination,folder_id=folder,updated_at=stamp where b.id=source.id;
 end loop;
 -- Reorder each ownership branch independently; personal moves never write shared siblings.
 for branch_owner in select distinct b.owner_id from public.supportos_binds b where b.id=any(moved_ids) loop
  select coalesce(array_agg(b.id order by b.order_index,
   coalesce((select t->>'title' from jsonb_array_elements(b.translations) t where t->>'language'='en' limit 1),(select t->>'title' from jsonb_array_elements(b.translations) t where t->>'language'='ru' limit 1),b.slug),b.id),'{}') into siblings
   from public.supportos_binds b where b.owner_id is not distinct from branch_owner and b.category_id=destination and b.folder_id is not distinct from folder and not b.archived and not b.id=any(moved_ids);
  slot:=coalesce(array_position(siblings,before_id),cardinality(siblings)+1);
  select array_agg(i order by ord) into sequence_ids from unnest(moved_ids) with ordinality a(i,ord) join public.supportos_binds b on b.id=a.i where b.owner_id is not distinct from branch_owner;
  sequence_ids:=coalesce(siblings[1:slot-1],'{}')||sequence_ids||coalesce(siblings[slot:cardinality(siblings)],'{}');
  position:=0;
  foreach item in array sequence_ids loop
   position:=position+1;
   update public.supportos_binds b set order_index=position,updated_at=stamp where b.id=item and b.order_index is distinct from position;
  end loop;
  affected:=affected||sequence_ids;
 end loop;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data) values(actor,(select email from public.supportos_users where id=actor),'library.bind.transfer',source_ids[1],payload,jsonb_build_object('ids',moved_ids,'replacements',replacements));
 return jsonb_build_object('binds',(select jsonb_agg(to_jsonb(b) order by b.order_index,b.id) from public.supportos_binds b where b.id=any(affected)),'replacements',replacements);
end $$;
revoke all on function public.supportos_bind_transfer(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.supportos_bind_transfer(uuid,uuid,jsonb) to service_role;

-- ===== 20261111185421_chatwoot_agent_routing.sql =====
create table public.supportos_chatwoot_presence (
  user_id uuid primary key references auth.users(id) on delete cascade,
  chatwoot_agent_id bigint not null unique,
  accepting boolean not null default false,
  heartbeat_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.supportos_chatwoot_presence enable row level security;
revoke all on public.supportos_chatwoot_presence from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_chatwoot_presence to service_role;

create table public.supportos_chatwoot_routing (
  conversation_id bigint primary key,
  chatwoot_agent_id bigint not null,
  status text not null default 'routing' check (status in ('routing','assigned','failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.supportos_chatwoot_routing enable row level security;
revoke all on public.supportos_chatwoot_routing from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_chatwoot_routing to service_role;

create table public.supportos_chatwoot_router_state (
  id text primary key check (id = 'main'),
  last_agent_id bigint,
  updated_at timestamptz not null default now()
);
alter table public.supportos_chatwoot_router_state enable row level security;
revoke all on public.supportos_chatwoot_router_state from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_chatwoot_router_state to service_role;
insert into public.supportos_chatwoot_router_state(id) values ('main') on conflict do nothing;

create or replace function public.supportos_chatwoot_claim_route(p_conversation_id bigint, p_agent_ids bigint[])
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  chosen_agent bigint;
  previous_agent bigint;
  route_state text;
  route_updated timestamptz;
begin
  if p_conversation_id is null or coalesce(array_length(p_agent_ids, 1), 0) = 0 then
    return null;
  end if;
  perform pg_advisory_xact_lock(87120, 1);
  select status, updated_at into route_state, route_updated
    from public.supportos_chatwoot_routing where conversation_id = p_conversation_id;
  if route_state = 'assigned' or (route_state = 'routing' and route_updated > now() - interval '60 seconds') then
    return null;
  end if;
  select last_agent_id into previous_agent from public.supportos_chatwoot_router_state where id = 'main' for update;
  select candidate into chosen_agent
    from unnest(p_agent_ids) as candidate
    order by (previous_agent is null or candidate > previous_agent) desc, candidate
    limit 1;
  if chosen_agent is null then return null; end if;
  insert into public.supportos_chatwoot_routing(conversation_id, chatwoot_agent_id, status, created_at, updated_at)
    values (p_conversation_id, chosen_agent, 'routing', now(), now())
    on conflict (conversation_id) do update
      set chatwoot_agent_id = excluded.chatwoot_agent_id, status = 'routing', updated_at = now();
  update public.supportos_chatwoot_router_state
    set last_agent_id = chosen_agent, updated_at = now() where id = 'main';
  return chosen_agent;
end;
$$;
revoke all on function public.supportos_chatwoot_claim_route(bigint, bigint[]) from public, anon, authenticated;
grant execute on function public.supportos_chatwoot_claim_route(bigint, bigint[]) to service_role;

-- ===== 20261112120000_chatwoot_widget_settings.sql =====
create table if not exists public.supportos_chatwoot_widget_settings (
  inbox_id bigint primary key,
  widget_position text not null default 'right' check (widget_position in ('left', 'right')),
  widget_type text not null default 'standard' check (widget_type in ('standard', 'expanded_bubble')),
  widget_locale text not null default 'ru' check (widget_locale in ('ru', 'en', 'de', 'pt', 'el')),
  launcher_title text not null default '' check (char_length(launcher_title) <= 80),
  updated_at timestamptz not null default now()
);

alter table public.supportos_chatwoot_widget_settings enable row level security;
revoke all on public.supportos_chatwoot_widget_settings from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_chatwoot_widget_settings to service_role;

create table if not exists public.supportos_chatwoot_agent_limits (
  chatwoot_agent_id bigint primary key,
  max_active_chats integer not null default 4 check (max_active_chats between 1 and 50),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.supportos_chatwoot_agent_limits enable row level security;
revoke all on public.supportos_chatwoot_agent_limits from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_chatwoot_agent_limits to service_role;

alter table public.supportos_chatwoot_router_state
  add column if not exists last_run_at timestamptz;

create or replace function public.supportos_chatwoot_acquire_router_lease(p_min_interval_seconds integer default 4)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  previous_run timestamptz;
begin
  perform pg_advisory_xact_lock(87120, 1);
  select last_run_at into previous_run
    from public.supportos_chatwoot_router_state where id = 'main' for update;
  if previous_run is not null and previous_run > now() - make_interval(secs => greatest(1, least(30, p_min_interval_seconds))) then
    return false;
  end if;
  update public.supportos_chatwoot_router_state set last_run_at = now(), updated_at = now() where id = 'main';
  return true;
end;
$$;
revoke all on function public.supportos_chatwoot_acquire_router_lease(integer) from public, anon, authenticated;
grant execute on function public.supportos_chatwoot_acquire_router_lease(integer) to service_role;

create or replace function public.supportos_chatwoot_claim_route_with_capacity(
  p_conversation_id bigint,
  p_agent_ids bigint[],
  p_active_counts jsonb,
  p_capacities jsonb
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  chosen_agent bigint;
  previous_agent bigint;
  route_state text;
  route_updated timestamptz;
begin
  if p_conversation_id is null or coalesce(array_length(p_agent_ids, 1), 0) = 0 then
    return null;
  end if;
  perform pg_advisory_xact_lock(87120, 1);
  select status, updated_at into route_state, route_updated
    from public.supportos_chatwoot_routing where conversation_id = p_conversation_id;
  if route_state = 'assigned' or (route_state = 'routing' and route_updated > now() - interval '60 seconds') then
    return null;
  end if;
  select last_agent_id into previous_agent from public.supportos_chatwoot_router_state where id = 'main' for update;
  select candidate into chosen_agent
    from unnest(p_agent_ids) as candidate
    where coalesce((p_active_counts ->> candidate::text)::integer, 0)
        + (select count(*)::integer
           from public.supportos_chatwoot_routing r
           where r.chatwoot_agent_id = candidate
             and ((r.status = 'routing' and r.updated_at > now() - interval '60 seconds')
               or (r.status = 'assigned' and r.updated_at > now() - interval '10 seconds'))) <
      coalesce((p_capacities ->> candidate::text)::integer, 0)
    order by (previous_agent is null or candidate > previous_agent) desc, candidate
    limit 1;
  if chosen_agent is null then return null; end if;
  insert into public.supportos_chatwoot_routing(conversation_id, chatwoot_agent_id, status, created_at, updated_at)
    values (p_conversation_id, chosen_agent, 'routing', now(), now())
    on conflict (conversation_id) do update
      set chatwoot_agent_id = excluded.chatwoot_agent_id, status = 'routing', updated_at = now();
  update public.supportos_chatwoot_router_state
    set last_agent_id = chosen_agent, updated_at = now() where id = 'main';
  return chosen_agent;
end;
$$;
revoke all on function public.supportos_chatwoot_claim_route_with_capacity(bigint, bigint[], jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.supportos_chatwoot_claim_route_with_capacity(bigint, bigint[], jsonb, jsonb) to service_role;

-- ===== 20261119045353_chatwoot_webhooks_realtime.sql =====
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create table if not exists public.supportos_chatwoot_webhook_config (
  id text primary key check (id = 'main'),
  signing_secret text not null check (char_length(signing_secret) between 16 and 512),
  updated_by uuid references public.supportos_users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.supportos_chatwoot_webhook_config enable row level security;
revoke all on public.supportos_chatwoot_webhook_config from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_chatwoot_webhook_config to service_role;

create table if not exists public.supportos_chatwoot_webhook_events (
  delivery_id text primary key check (char_length(delivery_id) between 16 and 128),
  event_type text not null check (char_length(event_type) between 1 and 80),
  account_id bigint not null,
  inbox_id bigint,
  conversation_id bigint,
  received_at timestamptz not null default now()
);
alter table public.supportos_chatwoot_webhook_events enable row level security;
revoke all on public.supportos_chatwoot_webhook_events from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_chatwoot_webhook_events to service_role;
create index if not exists supportos_chatwoot_webhook_events_received_idx
  on public.supportos_chatwoot_webhook_events(received_at desc);

create or replace function private.supportos_can_receive_chatwoot_updates()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.supportos_users u
    join public.supportos_user_roles ur on ur.user_id = u.id
    join public.supportos_role_permissions rp on rp.role_id = ur.role_id
    where u.id = (select auth.uid())
      and u.status = 'active'
      and rp.permission_id in ('work', 'monitor.read')
  );
$$;
revoke all on function private.supportos_can_receive_chatwoot_updates() from public, anon, authenticated;
grant execute on function private.supportos_can_receive_chatwoot_updates() to authenticated;

drop policy if exists supportos_chatwoot_updates_read on realtime.messages;
create policy supportos_chatwoot_updates_read
  on realtime.messages
  for select
  to authenticated
  using (
    extension = 'broadcast'
    and realtime.topic() = 'chatwoot:updates'
    and private.supportos_can_receive_chatwoot_updates()
  );

create or replace function private.broadcast_supportos_chatwoot_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    '{"changed":true}'::jsonb,
    'chatwoot_event',
    'chatwoot:updates',
    true
  );
  return new;
end;
$$;
revoke all on function private.broadcast_supportos_chatwoot_event() from public, anon, authenticated;

drop trigger if exists supportos_chatwoot_event_broadcast on public.supportos_chatwoot_webhook_events;
create trigger supportos_chatwoot_event_broadcast
  after insert on public.supportos_chatwoot_webhook_events
  for each row execute function private.broadcast_supportos_chatwoot_event();

-- ===== 20261119045359_chatwoot_atomic_router_leases.sql =====
alter table public.supportos_chatwoot_router_state
  add column if not exists router_lease_token uuid,
  add column if not exists router_lease_until timestamptz,
  add column if not exists last_inbox_id bigint;

alter table public.supportos_chatwoot_routing
  alter column chatwoot_agent_id drop not null,
  add column if not exists operation_token uuid,
  add column if not exists operation_expires_at timestamptz,
  add column if not exists operation_previous_agent_id bigint;

create index if not exists supportos_chatwoot_routing_capacity_idx
  on public.supportos_chatwoot_routing(chatwoot_agent_id, updated_at)
  where status in ('routing', 'assigned');
create index if not exists supportos_chatwoot_routing_previous_agent_idx
  on public.supportos_chatwoot_routing(operation_previous_agent_id)
  where status = 'routing' and operation_previous_agent_id is not null;

create or replace function public.supportos_chatwoot_acquire_router_lease(
  p_lease_token uuid, p_min_interval_seconds integer, p_lease_seconds integer
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if p_lease_token is null then return false; end if;
  perform pg_advisory_xact_lock(87120, 1);
  update public.supportos_chatwoot_router_state
  set router_lease_token = p_lease_token,
      router_lease_until = clock_timestamp() + make_interval(secs => greatest(15, least(90, p_lease_seconds))),
      last_run_at = clock_timestamp()
  where id = 'main'
    and (router_lease_until is null or router_lease_until <= clock_timestamp())
    and (last_run_at is null or last_run_at <= clock_timestamp() - make_interval(secs => greatest(1, least(30, p_min_interval_seconds))));
  return found;
end;
$$;

create or replace function public.supportos_chatwoot_release_router_lease(p_lease_token uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  update public.supportos_chatwoot_router_state
    set router_lease_token = null, router_lease_until = null
    where id = 'main' and router_lease_token = p_lease_token;
  return found;
end;
$$;

-- The same reservation path handles auto-routing and manual changes.
-- A manual operation bypasses capacity but still blocks other changes to this chat.
create or replace function public.supportos_chatwoot_reserve_conversation(
  p_operation_token uuid,
  p_conversation_id bigint,
  p_agent_ids bigint[],
  p_active_counts jsonb,
  p_lease_token uuid
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  chosen bigint;
  previous_agent bigint;
  original_assignee bigint;
  snapshot_start timestamptz;
  current_time_at timestamptz;
begin
  if p_operation_token is null or p_conversation_id is null or p_conversation_id <= 0 then
    return jsonb_build_object('reserved', false);
  end if;
  perform pg_advisory_xact_lock(87120, 1);
  current_time_at := clock_timestamp();

  if exists (select 1 from public.supportos_chatwoot_routing
      where conversation_id = p_conversation_id and status = 'routing'
      and coalesce(operation_expires_at, updated_at + interval '60 seconds') > current_time_at) then
    return jsonb_build_object('reserved', false);
  end if;
  select case when status = 'assigned' then chatwoot_agent_id else operation_previous_agent_id end
    into original_assignee
    from public.supportos_chatwoot_routing where conversation_id = p_conversation_id;

  if p_lease_token is not null then
    select last_agent_id, last_run_at into previous_agent, snapshot_start
      from public.supportos_chatwoot_router_state
      where id = 'main' and router_lease_token = p_lease_token
        and router_lease_until > current_time_at + interval '10 seconds'
      for update;
    if not found then return jsonb_build_object('reserved', false); end if;

    select candidate.agent_id into chosen
      from unnest(p_agent_ids) as candidate(agent_id)
      join public.supportos_chatwoot_presence presence on presence.chatwoot_agent_id = candidate.agent_id
      join public.supportos_users member on member.id = presence.user_id and member.status = 'active'
      left join public.supportos_chatwoot_agent_limits limits on limits.chatwoot_agent_id = candidate.agent_id
      where presence.accepting and presence.heartbeat_at >= current_time_at - interval '90 seconds'
        and (p_active_counts ->> candidate.agent_id::text) ~ '^[0-9]{1,9}$'
        and (p_active_counts ->> candidate.agent_id::text)::integer
          + (select count(*) from public.supportos_chatwoot_routing r
             where r.conversation_id <> p_conversation_id
             and ((r.status = 'routing'
               and (r.chatwoot_agent_id = candidate.agent_id or r.operation_previous_agent_id = candidate.agent_id)
               and coalesce(r.operation_expires_at, r.updated_at + interval '60 seconds') > current_time_at)
               or (r.status = 'assigned' and r.chatwoot_agent_id = candidate.agent_id and r.updated_at >= snapshot_start)))
          < coalesce(limits.max_active_chats, 4)
      order by (previous_agent is null or candidate.agent_id > previous_agent) desc, candidate.agent_id
      limit 1;
    if chosen is null then return jsonb_build_object('reserved', false); end if;
    update public.supportos_chatwoot_router_state set last_agent_id = chosen where id = 'main';
  else
    chosen := p_agent_ids[1];
  end if;

  insert into public.supportos_chatwoot_routing (
    conversation_id, chatwoot_agent_id, status, updated_at, operation_token, operation_expires_at, operation_previous_agent_id
  ) values (
    p_conversation_id, chosen, 'routing', current_time_at, p_operation_token, current_time_at + interval '45 seconds', original_assignee
  )
  on conflict (conversation_id) do update set
    chatwoot_agent_id = excluded.chatwoot_agent_id,
    status = excluded.status,
    updated_at = excluded.updated_at,
    operation_token = excluded.operation_token,
    operation_expires_at = excluded.operation_expires_at,
    operation_previous_agent_id = excluded.operation_previous_agent_id;
  return jsonb_build_object('reserved', true, 'agentId', chosen, 'previousAgentId', original_assignee);
end;
$$;

create or replace function public.supportos_chatwoot_finish_conversation_operation(
  p_conversation_id bigint, p_operation_token uuid, p_assignee_id bigint
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(87120, 1);
  update public.supportos_chatwoot_routing
    set status = case when p_assignee_id is null then 'failed' else 'assigned' end,
        chatwoot_agent_id = p_assignee_id,
        updated_at = clock_timestamp(),
        operation_token = null,
        operation_expires_at = null,
        operation_previous_agent_id = null
    where conversation_id = p_conversation_id and operation_token = p_operation_token;
  return found;
end;
$$;

revoke all on function public.supportos_chatwoot_acquire_router_lease(uuid, integer, integer),
  public.supportos_chatwoot_release_router_lease(uuid),
  public.supportos_chatwoot_reserve_conversation(uuid, bigint, bigint[], jsonb, uuid),
  public.supportos_chatwoot_finish_conversation_operation(bigint, uuid, bigint) from public, anon, authenticated;
grant execute on function public.supportos_chatwoot_acquire_router_lease(uuid, integer, integer),
  public.supportos_chatwoot_release_router_lease(uuid),
  public.supportos_chatwoot_reserve_conversation(uuid, bigint, bigint[], jsonb, uuid),
  public.supportos_chatwoot_finish_conversation_operation(bigint, uuid, bigint) to service_role;

create table public.supportos_chatwoot_operations (
  id text primary key check (id = 'main'),
  settings jsonb not null default '{"agents":{},"inboxes":{}}'
    check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) <= 262144),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
insert into public.supportos_chatwoot_operations(id) values ('main');
alter table public.supportos_chatwoot_operations enable row level security;
revoke all on public.supportos_chatwoot_operations from public, anon, authenticated;
grant select, update on public.supportos_chatwoot_operations to service_role;

-- ===== 20261119045403_chatwoot_supervision.sql =====
create table public.supportos_chatwoot_supervision (
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id bigint not null check (account_id > 0),
  conversation_id bigint not null check (conversation_id > 0),
  created_at timestamptz not null default now(),
  primary key (user_id, account_id, conversation_id)
);

alter table public.supportos_chatwoot_supervision enable row level security;
revoke all on public.supportos_chatwoot_supervision from public, anon, authenticated;
grant select, insert, delete on public.supportos_chatwoot_supervision to service_role;

create function public.supportos_chatwoot_set_supervision(
  p_user_id uuid, p_account_id bigint, p_conversation_id bigint, p_enabled boolean
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(
    'supportos:supervision:' || p_user_id::text || ':' || p_account_id::text, 0
  ));
  if p_enabled then
    if exists (select 1 from public.supportos_chatwoot_supervision
      where user_id = p_user_id and account_id = p_account_id and conversation_id = p_conversation_id)
    then return true; end if;
    if (select count(*) from public.supportos_chatwoot_supervision
      where user_id = p_user_id and account_id = p_account_id) >= 100
    then return false; end if;
    insert into public.supportos_chatwoot_supervision (user_id, account_id, conversation_id)
      values (p_user_id, p_account_id, p_conversation_id);
  else
    delete from public.supportos_chatwoot_supervision
      where user_id = p_user_id and account_id = p_account_id and conversation_id = p_conversation_id;
  end if;
  return true;
end;
$$;

revoke execute on function public.supportos_chatwoot_set_supervision(uuid, bigint, bigint, boolean) from public, anon, authenticated;
grant execute on function public.supportos_chatwoot_set_supervision(uuid, bigint, bigint, boolean) to service_role;

-- ===== 20261119045408_chatwoot_coaching_notes.sql =====
create table public.supportos_chatwoot_coaching_notes (
  id uuid primary key,
  account_id bigint not null check (account_id > 0),
  conversation_id bigint not null check (conversation_id > 0),
  author_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  author_name text,
  content text not null check (char_length(btrim(content)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index supportos_chatwoot_coaching_author_idx
  on public.supportos_chatwoot_coaching_notes (author_id, account_id, conversation_id, created_at desc, id desc);
create index supportos_chatwoot_coaching_recipient_idx
  on public.supportos_chatwoot_coaching_notes (recipient_id, account_id, conversation_id, created_at desc, id desc);

alter table public.supportos_chatwoot_coaching_notes enable row level security;
revoke all on public.supportos_chatwoot_coaching_notes from public, anon, authenticated;
grant select, insert on public.supportos_chatwoot_coaching_notes to service_role;

create function public.supportos_chatwoot_send_coaching_note(
  p_id uuid, p_account_id bigint, p_conversation_id bigint, p_author_id uuid, p_recipient_email text, p_content text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  recipient uuid;
  author_name text;
  saved public.supportos_chatwoot_coaching_notes;
begin
  select u.display_name into author_name
  from public.supportos_users u where u.id = p_author_id and u.status = 'active';
  if not found then return null; end if;

  select u.id into strict recipient
  from public.supportos_users u
  where lower(u.email) = lower(p_recipient_email) and u.status = 'active'
    and exists (
      select 1 from public.supportos_user_roles ur
      join public.supportos_role_permissions rp on rp.role_id = ur.role_id
      where ur.user_id = u.id and rp.permission_id = 'work'
    );

  insert into public.supportos_chatwoot_coaching_notes (
    id, account_id, conversation_id, author_id, recipient_id, author_name, content
  ) values (p_id, p_account_id, p_conversation_id, p_author_id, recipient, author_name, p_content)
  on conflict (id) do nothing
  returning * into saved;
  if not found then
    select n.* into saved
    from public.supportos_chatwoot_coaching_notes n
    where n.id = p_id and n.account_id = p_account_id and n.conversation_id = p_conversation_id
      and n.author_id = p_author_id and n.recipient_id = recipient and n.content = p_content;
  end if;
  if saved.id is null then return null; end if;
  return jsonb_build_object('id', saved.id, 'author_name', saved.author_name, 'content', saved.content, 'created_at', saved.created_at);
exception when no_data_found or too_many_rows then
  return null;
end;
$$;
revoke execute on function public.supportos_chatwoot_send_coaching_note(uuid, bigint, bigint, uuid, text, text) from public, anon, authenticated;
grant execute on function public.supportos_chatwoot_send_coaching_note(uuid, bigint, bigint, uuid, text, text) to service_role;

create policy supportos_chatwoot_coaching_read
  on realtime.messages for select to authenticated
  using (
    extension = 'broadcast'
    and realtime.topic() = 'chatwoot:coaching:' || (select auth.uid())::text
    and private.supportos_can_receive_chatwoot_updates()
  );

create function private.broadcast_supportos_chatwoot_coaching_note()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{"changed":true}'::jsonb, 'coaching_note', 'chatwoot:coaching:' || new.recipient_id::text, true);
  if new.author_id <> new.recipient_id then
    perform realtime.send('{"changed":true}'::jsonb, 'coaching_note', 'chatwoot:coaching:' || new.author_id::text, true);
  end if;
  return new;
end;
$$;
revoke all on function private.broadcast_supportos_chatwoot_coaching_note() from public, anon, authenticated;
create trigger supportos_chatwoot_coaching_broadcast
  after insert on public.supportos_chatwoot_coaching_notes
  for each row execute function private.broadcast_supportos_chatwoot_coaching_note();

-- ===== 20261119222248_shared_mailboxes.sql =====
create table public.supportos_mailboxes (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider = 'gmail'),
  address text not null check (address = lower(address) and length(address) between 3 and 254),
  encrypted_token text not null,
  connected_by uuid references public.supportos_users(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (provider, address)
);

create table public.supportos_mailbox_members (
  mailbox_id uuid not null references public.supportos_mailboxes(id) on delete cascade,
  user_id uuid not null references public.supportos_users(id) on delete cascade,
  granted_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (mailbox_id, user_id)
);

create index supportos_mailbox_members_user_idx on public.supportos_mailbox_members (user_id, mailbox_id);
create index supportos_mailbox_members_granted_by_idx on public.supportos_mailbox_members (granted_by);
create index supportos_mailboxes_connected_by_idx on public.supportos_mailboxes (connected_by);

alter table public.supportos_mailboxes enable row level security;
alter table public.supportos_mailbox_members enable row level security;
revoke all on public.supportos_mailboxes, public.supportos_mailbox_members from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_mailboxes, public.supportos_mailbox_members to service_role;

create function public.supportos_connect_gmail_mailbox(mail_address text, sealed_token text, actor uuid)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  insert into public.supportos_mailboxes (provider, address, encrypted_token, connected_by)
  values ('gmail', mail_address, sealed_token, actor)
  on conflict (provider, address) do update
    set encrypted_token = excluded.encrypted_token,
        connected_by = excluded.connected_by,
        updated_at = now()
  returning id;
$$;

revoke all on function public.supportos_connect_gmail_mailbox(text, text, uuid) from public, anon, authenticated;
grant execute on function public.supportos_connect_gmail_mailbox(text, text, uuid) to service_role;

-- ===== 20261120054123_shared_mail_templates.sql =====
create table public.supportos_mail_templates (
  id uuid primary key default gen_random_uuid(),
  mailbox_id uuid not null references public.supportos_mailboxes(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120 and title = btrim(title) and title !~ E'[\\r\\n]'),
  subject text not null default '' check (char_length(subject) <= 500 and subject !~ E'[\\r\\n]'),
  body text not null check (char_length(body) <= 200000 and body ~ '[^[:space:]]'),
  revision integer not null default 1 check (revision > 0)
);

create unique index supportos_mail_templates_mailbox_title_idx
  on public.supportos_mail_templates (mailbox_id, lower(title));

alter table public.supportos_mail_templates enable row level security;
revoke all on public.supportos_mail_templates from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_mail_templates to service_role;

-- ===== 20261120055203_personal_mail_templates.sql =====
alter table public.supportos_mail_templates
  alter column mailbox_id drop not null,
  add column owner_id uuid references public.supportos_users(id) on delete cascade,
  add constraint supportos_mail_templates_owner_check
    check ((mailbox_id is null) <> (owner_id is null));

create unique index supportos_mail_templates_owner_title_idx
  on public.supportos_mail_templates (owner_id, lower(title))
  where owner_id is not null;

-- ===== 20261120225320_html_mail_templates.sql =====
alter table public.supportos_mail_templates
  add column html text check (char_length(html) between 1 and 220000),
  add column layout jsonb check (layout is null or (html is not null and jsonb_typeof(layout) = 'object'));

-- ===== 20261124100123_chatwoot_disconnect_handoff.sql =====
alter table public.supportos_chatwoot_presence
  add column offline_since timestamptz,
  add column handoff_since timestamptz,
  add column handoff_checked_at timestamptz;

-- Old sessions are not evidence of a newly disconnected SupportOS agent.
update public.supportos_chatwoot_presence
set accepting = false, offline_since = now(), updated_at = now()
where heartbeat_at <= now() - interval '90 seconds';

alter table public.supportos_chatwoot_router_state
  add column schedule_key text not null
  default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

create index supportos_chatwoot_presence_expiry_idx
  on public.supportos_chatwoot_presence (heartbeat_at) where offline_since is null;

-- Check the old heartbeat before refreshing it, including when a browser
-- reconnects before the next recovery job.
create function public.supportos_chatwoot_record_presence(
  p_user_id uuid, p_agent_id bigint, p_accepting boolean
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  current_presence public.supportos_chatwoot_presence;
  observed_at timestamptz;
  disconnected boolean;
  same_agent boolean;
  pending_since timestamptz;
begin
  if p_agent_id is not null then
    insert into public.supportos_chatwoot_presence (user_id, chatwoot_agent_id, heartbeat_at)
    values (p_user_id, p_agent_id, clock_timestamp())
    on conflict (user_id) do nothing;
  end if;

  select * into current_presence
    from public.supportos_chatwoot_presence where user_id = p_user_id for update;
  if not found then return null; end if;

  observed_at := clock_timestamp();
  same_agent := p_agent_id is null or p_agent_id = current_presence.chatwoot_agent_id;
  disconnected := current_presence.offline_since is not null
    or current_presence.heartbeat_at <= observed_at - interval '90 seconds';
  if same_agent then
    pending_since := current_presence.handoff_since;
    if disconnected and current_presence.offline_since is null then
      pending_since := coalesce(pending_since, observed_at);
    end if;
  end if;

  update public.supportos_chatwoot_presence
  set chatwoot_agent_id = coalesce(p_agent_id, current_presence.chatwoot_agent_id),
      heartbeat_at = observed_at,
      accepting = pending_since is null and coalesce(p_accepting,
        same_agent and not disconnected and current_presence.accepting),
      offline_since = null,
      handoff_since = pending_since,
      handoff_checked_at = case when pending_since = current_presence.handoff_since then current_presence.handoff_checked_at end,
      updated_at = case when p_accepting is not null or disconnected or not same_agent then observed_at else current_presence.updated_at end
  where user_id = p_user_id
  returning * into current_presence;
  return to_jsonb(current_presence);
end;
$$;

-- All workers take the router lease before scanning. Rotate the pending agents
-- so a transient failure for one of them cannot stall the others.
create function public.supportos_chatwoot_expire_presence(p_lease_token uuid)
returns table(user_id uuid, chatwoot_agent_id bigint, handoff_since timestamptz)
language plpgsql security invoker set search_path = '' as $$
declare checked_at timestamptz := clock_timestamp();
begin
  if not exists (
    select 1 from public.supportos_chatwoot_router_state
    where id = 'main' and router_lease_token = p_lease_token and router_lease_until > checked_at
  ) then return; end if;

  update public.supportos_chatwoot_presence p
  set accepting = false, offline_since = checked_at, updated_at = checked_at,
      handoff_since = coalesce(p.handoff_since, checked_at)
  where p.offline_since is null and p.heartbeat_at <= checked_at - interval '90 seconds';

  return query
    with pending as (
      select p.user_id from public.supportos_chatwoot_presence p
      where p.handoff_since is not null
      order by p.handoff_checked_at nulls first, p.handoff_since, p.user_id
      limit 6
    )
    update public.supportos_chatwoot_presence p
    set handoff_checked_at = checked_at
    from pending where p.user_id = pending.user_id
    returning p.user_id, p.chatwoot_agent_id, p.handoff_since;
end;
$$;

create function public.supportos_chatwoot_reserve_handoff(
  p_lease_token uuid, p_user_id uuid, p_agent_id bigint, p_handoff_since timestamptz,
  p_conversation_id bigint, p_operation_token uuid
) returns jsonb language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(87120, 1);
  if not exists (
    select 1 from public.supportos_chatwoot_router_state
    where id = 'main' and router_lease_token = p_lease_token
      and router_lease_until > clock_timestamp() + interval '10 seconds'
  ) or not exists (
    select 1 from public.supportos_chatwoot_presence
    where user_id = p_user_id and chatwoot_agent_id = p_agent_id
      and handoff_since = p_handoff_since and not accepting
  ) then return jsonb_build_object('reserved', false); end if;

  return public.supportos_chatwoot_reserve_conversation(
    p_operation_token, p_conversation_id, array[null::bigint], '{}'::jsonb, null
  );
end;
$$;

create function public.supportos_chatwoot_complete_handoff(
  p_lease_token uuid, p_user_id uuid, p_agent_id bigint, p_handoff_since timestamptz
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  update public.supportos_chatwoot_presence
  set handoff_since = null, handoff_checked_at = null
  where user_id = p_user_id and chatwoot_agent_id = p_agent_id and handoff_since = p_handoff_since
    and exists (
      select 1 from public.supportos_chatwoot_router_state
      where id = 'main' and router_lease_token = p_lease_token and router_lease_until > clock_timestamp()
    );
  return found;
end;
$$;

revoke all on function public.supportos_chatwoot_record_presence(uuid, bigint, boolean),
  public.supportos_chatwoot_expire_presence(uuid),
  public.supportos_chatwoot_reserve_handoff(uuid, uuid, bigint, timestamptz, bigint, uuid),
  public.supportos_chatwoot_complete_handoff(uuid, uuid, bigint, timestamptz)
  from public, anon, authenticated;
grant execute on function public.supportos_chatwoot_record_presence(uuid, bigint, boolean),
  public.supportos_chatwoot_expire_presence(uuid),
  public.supportos_chatwoot_reserve_handoff(uuid, uuid, bigint, timestamptz, bigint, uuid),
  public.supportos_chatwoot_complete_handoff(uuid, uuid, bigint, timestamptz)
  to service_role;

-- ===== 20261124100150_chatwoot_handoff_scheduler_extensions.sql =====
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- ===== 20261124100212_restrict_chatwoot_handoff_scheduler.sql =====
revoke all on schema net from public, anon, authenticated;
revoke all on all tables in schema net from public, anon, authenticated;
revoke all on all functions in schema net from public, anon, authenticated;

-- ===== 20261124100329_chatwoot_handoff_http_extension.sql =====
create extension if not exists http with schema extensions;

-- ===== 20261125200728_chatwoot_agent_capacity_range.sql =====
alter table public.supportos_chatwoot_agent_limits
  drop constraint supportos_chatwoot_agent_limits_max_active_chats_check,
  add constraint supportos_chatwoot_agent_limits_max_active_chats_check
    check (max_active_chats between 1 and 250);

-- ===== 20261125211116_chatwoot_inbox_operator_groups.sql =====
alter table public.supportos_chatwoot_widget_settings
  add column operator_team_ids bigint[] not null default '{}',
  add column direct_operator_ids bigint[] not null default '{}',
  add column group_member_ids bigint[] not null default '{}';

create index supportos_chatwoot_widget_settings_operator_teams_idx
  on public.supportos_chatwoot_widget_settings using gin (operator_team_ids);

-- ===== 20261125211944_chatwoot_route_update_broadcast.sql =====
create function private.broadcast_supportos_chatwoot_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    '{"changed":true}'::jsonb,
    'chat_assignment_changed',
    'chatwoot:coaching:' || recipient.user_id::text,
    true
  )
  from public.supportos_chatwoot_presence recipient
  where recipient.chatwoot_agent_id in (old.operation_previous_agent_id, new.chatwoot_agent_id);
  return new;
exception when others then
  raise warning 'SupportOS assignment broadcast failed (%)', sqlstate;
  return new;
end;
$$;

revoke all on function private.broadcast_supportos_chatwoot_assignment() from public, anon, authenticated;

create trigger supportos_chatwoot_assignment_broadcast
  after update of status, chatwoot_agent_id on public.supportos_chatwoot_routing
  for each row
  when (old.status = 'routing' and new.status in ('assigned', 'failed')
    and old.operation_previous_agent_id is distinct from new.chatwoot_agent_id)
  execute function private.broadcast_supportos_chatwoot_assignment();

-- ===== 20261126064502_chatwoot_personal_profiles.sql =====
create table public.supportos_chatwoot_personal_profiles (
  user_id uuid not null references auth.users(id) on delete cascade,
  account_key text not null check (length(account_key) = 64),
  sealed_token text not null check (length(sealed_token) between 38 and 720),
  primary key (user_id, account_key)
);

alter table public.supportos_chatwoot_personal_profiles enable row level security;
revoke all on public.supportos_chatwoot_personal_profiles from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_chatwoot_personal_profiles to service_role;

-- ===== 20261126080134_chatwoot_balance_active_load.sql =====
create or replace function public.supportos_chatwoot_reserve_conversation(
  p_operation_token uuid,
  p_conversation_id bigint,
  p_agent_ids bigint[],
  p_active_counts jsonb,
  p_lease_token uuid
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  chosen bigint;
  previous_agent bigint;
  original_assignee bigint;
  snapshot_start timestamptz;
  current_time_at timestamptz;
begin
  if p_operation_token is null or p_conversation_id is null or p_conversation_id <= 0 then
    return jsonb_build_object('reserved', false);
  end if;
  perform pg_advisory_xact_lock(87120, 1);
  current_time_at := clock_timestamp();

  if exists (select 1 from public.supportos_chatwoot_routing
      where conversation_id = p_conversation_id and status = 'routing'
      and coalesce(operation_expires_at, updated_at + interval '60 seconds') > current_time_at) then
    return jsonb_build_object('reserved', false);
  end if;
  select case when status = 'assigned' then chatwoot_agent_id else operation_previous_agent_id end
    into original_assignee
    from public.supportos_chatwoot_routing where conversation_id = p_conversation_id;

  if p_lease_token is not null then
    select last_agent_id, last_run_at into previous_agent, snapshot_start
      from public.supportos_chatwoot_router_state
      where id = 'main' and router_lease_token = p_lease_token
        and router_lease_until > current_time_at + interval '10 seconds'
      for update;
    if not found then return jsonb_build_object('reserved', false); end if;

    select candidate.agent_id into chosen
      from unnest(p_agent_ids) as candidate(agent_id)
      join public.supportos_chatwoot_presence presence on presence.chatwoot_agent_id = candidate.agent_id
      join public.supportos_users member on member.id = presence.user_id and member.status = 'active'
      left join public.supportos_chatwoot_agent_limits limits on limits.chatwoot_agent_id = candidate.agent_id
      cross join lateral (
        select case when (p_active_counts ->> candidate.agent_id::text) ~ '^[0-9]{1,9}$'
                    then (p_active_counts ->> candidate.agent_id::text)::integer end + count(*) as active_count
        from public.supportos_chatwoot_routing r
        where r.conversation_id <> p_conversation_id
          and ((r.status = 'routing'
            and (r.chatwoot_agent_id = candidate.agent_id or r.operation_previous_agent_id = candidate.agent_id)
            and coalesce(r.operation_expires_at, r.updated_at + interval '60 seconds') > current_time_at)
            or (r.status = 'assigned' and r.chatwoot_agent_id = candidate.agent_id and r.updated_at >= snapshot_start))
      ) workload
      where presence.accepting and presence.heartbeat_at >= current_time_at - interval '90 seconds'
        and workload.active_count < coalesce(limits.max_active_chats, 4)
      order by workload.active_count, (previous_agent is null or candidate.agent_id > previous_agent) desc, candidate.agent_id
      limit 1;
    if chosen is null then return jsonb_build_object('reserved', false); end if;
    update public.supportos_chatwoot_router_state set last_agent_id = chosen where id = 'main';
  else
    chosen := p_agent_ids[1];
  end if;

  insert into public.supportos_chatwoot_routing (
    conversation_id, chatwoot_agent_id, status, updated_at, operation_token, operation_expires_at, operation_previous_agent_id
  ) values (
    p_conversation_id, chosen, 'routing', current_time_at, p_operation_token, current_time_at + interval '45 seconds', original_assignee
  )
  on conflict (conversation_id) do update set
    chatwoot_agent_id = excluded.chatwoot_agent_id,
    status = excluded.status,
    updated_at = excluded.updated_at,
    operation_token = excluded.operation_token,
    operation_expires_at = excluded.operation_expires_at,
    operation_previous_agent_id = excluded.operation_previous_agent_id;
  return jsonb_build_object('reserved', true, 'agentId', chosen, 'previousAgentId', original_assignee);
end;
$$;

-- ===== 20261126115719_mail_sender_attribution.sql =====
create table public.supportos_mail_senders (
  mailbox_id uuid not null references public.supportos_mailboxes(id) on delete cascade,
  gmail_message_id text not null check (char_length(gmail_message_id) between 1 and 1600 and gmail_message_id ~ '^[a-zA-Z0-9_-]+$'),
  sender_id uuid references public.supportos_users(id) on delete set null,
  sender_name text not null check (char_length(sender_name) between 1 and 320),
  primary key (mailbox_id, gmail_message_id)
);

create index supportos_mail_senders_sender_idx on public.supportos_mail_senders (sender_id);

alter table public.supportos_mail_senders enable row level security;
revoke all on public.supportos_mail_senders from public, anon, authenticated, service_role;
grant select, insert on public.supportos_mail_senders to service_role;

-- ===== 20261127160457_staff_invitation_template.sql =====
create table public.supportos_staff_invitation_settings (
  singleton boolean primary key default true check (singleton),
  sender_id uuid references public.supportos_mailboxes(id) on delete set null,
  template jsonb not null default '{}'::jsonb check (jsonb_typeof(template) = 'object'),
  revision integer not null default 1 check (revision > 0)
);

insert into public.supportos_staff_invitation_settings default values;

create table public.supportos_staff_invitation_deliveries (
  user_id uuid primary key references auth.users(id) on delete cascade,
  attempted_at timestamptz not null default now(),
  sent_at timestamptz
);

alter table public.supportos_staff_invitation_settings enable row level security;
alter table public.supportos_staff_invitation_deliveries enable row level security;
revoke all on public.supportos_staff_invitation_settings, public.supportos_staff_invitation_deliveries from public, anon, authenticated;
grant select, update on public.supportos_staff_invitation_settings to service_role;
grant select, insert, update on public.supportos_staff_invitation_deliveries to service_role;

create function public.supportos_claim_staff_invitation(target uuid)
returns boolean language sql security invoker set search_path = '' as $$
  with claimed as (
    insert into public.supportos_staff_invitation_deliveries (user_id)
    values (target)
    on conflict (user_id) do update set attempted_at = now()
    where public.supportos_staff_invitation_deliveries.attempted_at < now() - interval '1 minute'
    returning 1
  )
  select exists (select 1 from claimed)
$$;
revoke all on function public.supportos_claim_staff_invitation(uuid) from public, anon, authenticated;
grant execute on function public.supportos_claim_staff_invitation(uuid) to service_role;

-- ===== 20261127210256_mail_mailbox_icons.sql =====
alter table public.supportos_mailboxes
  add column icon jsonb,
  add constraint supportos_mailboxes_icon_shape check (
    icon is null or (jsonb_typeof(icon) = 'object' and octet_length(icon::text) <= 8000)
  );

create function public.supportos_connect_gmail_mailbox_with_icon(
  mail_address text, sealed_token text, actor uuid, mail_icon jsonb
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  insert into public.supportos_mailboxes (provider, address, encrypted_token, connected_by, icon)
  values ('gmail', mail_address, sealed_token, actor, mail_icon)
  on conflict (provider, address) do update
    set encrypted_token = excluded.encrypted_token,
        connected_by = excluded.connected_by,
        icon = excluded.icon,
        updated_at = now()
  returning id;
$$;

revoke all on function public.supportos_connect_gmail_mailbox_with_icon(text, text, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.supportos_connect_gmail_mailbox_with_icon(text, text, uuid, jsonb)
  to service_role;

-- ===== 20261201084100_team_announcements.sql =====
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

-- ===== 20261201112352_chatwoot_vip_profiles.sql =====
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

-- ===== 20261201112832_chatwoot_vip_profile_credentials.sql =====
alter table public.supportos_chatwoot_vip_profiles
  add column sealed_token text check (char_length(sealed_token) between 58 and 720);

grant update (sealed_token) on public.supportos_chatwoot_vip_profiles to service_role;

-- ===== 20261201120502_chatwoot_vip_chat_identity.sql =====
drop index public.supportos_chatwoot_vip_current_operator_idx;
create index supportos_chatwoot_vip_active_owner_idx
  on public.supportos_chatwoot_vip_profiles (account_key, operator_user_id) where enabled;

alter table public.supportos_chatwoot_vip_profiles
  add column ready boolean not null default true,
  add column locked_at timestamptz,
  add column edit_token uuid,
  add column edit_until timestamptz;
grant update (ready, locked_at, edit_token, edit_until) on public.supportos_chatwoot_vip_profiles to service_role;

-- Legacy profiles may already appear in Chatwoot history.
update public.supportos_chatwoot_vip_profiles set locked_at = now();

create table public.supportos_chatwoot_vip_chat_identity (
  account_key text not null,
  operator_user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id bigint not null check (conversation_id > 0),
  vip_agent_id bigint,
  primary key (account_key, operator_user_id, conversation_id),
  foreign key (account_key, vip_agent_id)
    references public.supportos_chatwoot_vip_profiles (account_key, vip_agent_id)
);
create index supportos_chatwoot_vip_chat_owner_idx on public.supportos_chatwoot_vip_chat_identity (operator_user_id);
create index supportos_chatwoot_vip_chat_alias_idx on public.supportos_chatwoot_vip_chat_identity (account_key, vip_agent_id);
alter table public.supportos_chatwoot_vip_chat_identity enable row level security;
revoke all on public.supportos_chatwoot_vip_chat_identity from public, anon, authenticated, service_role;
grant select, insert on public.supportos_chatwoot_vip_chat_identity to service_role;

create function public.supportos_choose_vip_chat_identity(
  p_account text, p_operator uuid, p_conversation bigint, p_vip_agent bigint
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  insert into public.supportos_chatwoot_vip_chat_identity
    (account_key, operator_user_id, conversation_id, vip_agent_id)
  values (p_account, p_operator, p_conversation, p_vip_agent)
  on conflict do nothing;
  if not found then
    return exists (
      select 1 from public.supportos_chatwoot_vip_chat_identity
      where account_key = p_account and operator_user_id = p_operator and conversation_id = p_conversation
        and vip_agent_id is not distinct from p_vip_agent
    );
  end if;
  if p_vip_agent is not null then
    update public.supportos_chatwoot_vip_profiles
      set locked_at = coalesce(locked_at, now())
      where account_key = p_account and operator_user_id = p_operator
        and vip_agent_id = p_vip_agent and enabled and ready
        and (edit_until is null or edit_until < now());
    if not found then
      raise check_violation using message = 'VIP profile unavailable or being edited';
    end if;
  end if;
  return true;
end;
$$;
revoke all on function public.supportos_choose_vip_chat_identity(text, uuid, bigint, bigint) from public, anon, authenticated;
grant execute on function public.supportos_choose_vip_chat_identity(text, uuid, bigint, bigint) to service_role;

-- ===== 20261202162113_archive_chatwoot_account_3_cutover.sql =====
-- Run only after the production Chatwoot API is paused and in-flight requests have drained.
-- Archive the current account's unscoped state before changing CHATWOOT_* credentials.
-- For rollback, pause chat traffic again and restore the archived rows before resuming the old account.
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


-- ===== 20261202225000_drop_agent_monitor.sql =====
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

-- ===== 20261202230000_ai_rate_limit.sql =====
-- Per-user limit on AI generation requests. Each call counts against a
-- one-minute and a one-hour window; the server answers 429 when either is full.
create table public.supportos_ai_rate_windows (
  user_id uuid not null references auth.users(id) on delete cascade,
  window_kind text not null check (window_kind in ('minute', 'hour')),
  window_start timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  primary key (user_id, window_kind, window_start)
);

alter table public.supportos_ai_rate_windows enable row level security;
revoke all on public.supportos_ai_rate_windows from public, anon, authenticated, service_role;

create function public.supportos_ai_take_quota(actor uuid, per_minute integer, per_hour integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  minute_start timestamptz := date_trunc('minute', now());
  hour_start timestamptz := date_trunc('hour', now());
  minute_used integer;
  hour_used integer;
begin
  if actor is null or per_minute < 1 or per_hour < 1 then
    raise exception 'Invalid AI quota request';
  end if;

  -- Drop this user's finished windows so the table stays small.
  delete from public.supportos_ai_rate_windows
  where user_id = actor and window_start < hour_start - interval '1 hour';

  insert into public.supportos_ai_rate_windows as w (user_id, window_kind, window_start, request_count)
  values (actor, 'minute', minute_start, 1)
  on conflict (user_id, window_kind, window_start)
  do update set request_count = w.request_count + 1
  returning request_count into minute_used;

  insert into public.supportos_ai_rate_windows as w (user_id, window_kind, window_start, request_count)
  values (actor, 'hour', hour_start, 1)
  on conflict (user_id, window_kind, window_start)
  do update set request_count = w.request_count + 1
  returning request_count into hour_used;

  if hour_used > per_hour then
    -- A refused request does not use up quota.
    update public.supportos_ai_rate_windows set request_count = request_count - 1
    where user_id = actor and ((window_kind = 'minute' and window_start = minute_start) or (window_kind = 'hour' and window_start = hour_start));
    return jsonb_build_object('allowed', false, 'retry_after', ceil(extract(epoch from hour_start + interval '1 hour' - now()))::integer);
  end if;
  if minute_used > per_minute then
    update public.supportos_ai_rate_windows set request_count = request_count - 1
    where user_id = actor and ((window_kind = 'minute' and window_start = minute_start) or (window_kind = 'hour' and window_start = hour_start));
    return jsonb_build_object('allowed', false, 'retry_after', ceil(extract(epoch from minute_start + interval '1 minute' - now()))::integer);
  end if;
  return jsonb_build_object('allowed', true, 'retry_after', 0);
end;
$$;

revoke all on function public.supportos_ai_take_quota(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.supportos_ai_take_quota(uuid, integer, integer) to service_role;

-- ===== 20261204114653_mail_thread_states.sql =====
-- Who works on a mail thread and where it stands. Gmail stays the source of
-- the messages; SupportOS only keeps the queue state next to the thread id.
create table public.supportos_mail_threads (
  mailbox_id uuid not null references public.supportos_mailboxes(id) on delete cascade,
  gmail_thread_id text not null check (char_length(gmail_thread_id) between 1 and 1600 and gmail_thread_id ~ '^[a-zA-Z0-9_-]+$'),
  status text not null default 'open' check (status in ('open', 'pending', 'closed')),
  assignee_id uuid references public.supportos_users(id) on delete set null,
  assigned_at timestamptz,
  updated_by uuid references public.supportos_users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (mailbox_id, gmail_thread_id)
);

create index supportos_mail_threads_assignee_idx on public.supportos_mail_threads (assignee_id, status);
create index supportos_mail_threads_updated_by_idx on public.supportos_mail_threads (updated_by);

alter table public.supportos_mail_threads enable row level security;
revoke all on public.supportos_mail_threads from public, anon, authenticated, service_role;
grant select, insert, update on public.supportos_mail_threads to service_role;

-- One atomic step for "take", "transfer" and "change status". With
-- check_expected the change applies only while the assignee is still the one
-- the agent saw, so two agents cannot both take the same letter.
create function public.supportos_mail_update_thread(
  mail_box uuid,
  thread_id text,
  actor uuid,
  change_assignee boolean,
  new_assignee uuid,
  new_status text,
  check_expected boolean,
  expected_assignee uuid
)
returns table (status text, assignee_id uuid, conflict boolean)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_row public.supportos_mail_threads;
begin
  if new_status is not null and new_status not in ('open', 'pending', 'closed') then
    raise exception 'invalid mail thread status' using errcode = '22023';
  end if;
  insert into public.supportos_mail_threads (mailbox_id, gmail_thread_id, updated_by)
  values (mail_box, thread_id, actor)
  on conflict do nothing;
  select * into current_row
  from public.supportos_mail_threads t
  where t.mailbox_id = mail_box and t.gmail_thread_id = thread_id
  for update;
  if check_expected and current_row.assignee_id is distinct from expected_assignee then
    return query select current_row.status, current_row.assignee_id, true;
    return;
  end if;
  update public.supportos_mail_threads t
  set assignee_id = case when change_assignee then new_assignee else t.assignee_id end,
      assigned_at = case
        when change_assignee and new_assignee is distinct from t.assignee_id then now()
        else t.assigned_at end,
      status = coalesce(new_status, t.status),
      updated_by = actor,
      updated_at = now()
  where t.mailbox_id = mail_box and t.gmail_thread_id = thread_id
  returning t.status, t.assignee_id into current_row.status, current_row.assignee_id;
  return query select current_row.status, current_row.assignee_id, false;
end;
$$;

revoke all on function public.supportos_mail_update_thread(uuid, text, uuid, boolean, uuid, text, boolean, uuid) from public, anon, authenticated;
grant execute on function public.supportos_mail_update_thread(uuid, text, uuid, boolean, uuid, text, boolean, uuid) to service_role;

-- ===== 20261204115916_tickets.sql =====
-- Built-in tickets: an agent hands a player's request from a chat or a letter
-- to the team that resolves it (VIP for account closure, and so on).
create table public.supportos_ticket_teams (
  id text primary key check (id ~ '^[a-z][a-z0-9_-]{1,39}$'),
  name text not null check (char_length(name) between 1 and 80),
  created_at timestamptz not null default now()
);

create table public.supportos_ticket_team_members (
  team_id text not null references public.supportos_ticket_teams(id) on delete cascade,
  user_id uuid not null references public.supportos_users(id) on delete cascade,
  added_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

create index supportos_ticket_team_members_user_idx on public.supportos_ticket_team_members (user_id, team_id);
create index supportos_ticket_team_members_added_by_idx on public.supportos_ticket_team_members (added_by);

create table public.supportos_tickets (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity unique,
  type text not null check (type ~ '^[a-z][a-z0-9_]{1,39}$'),
  team_id text not null references public.supportos_ticket_teams(id),
  status text not null default 'new' check (status in ('new', 'in_progress', 'need_info', 'resolved', 'rejected', 'closed')),
  priority text not null default 'normal' check (priority in ('normal', 'high', 'urgent')),
  title text not null check (char_length(title) between 1 and 200),
  details text not null default '' check (char_length(details) <= 8000),
  fields jsonb not null default '{}'::jsonb check (jsonb_typeof(fields) = 'object' and pg_column_size(fields) <= 16000),
  player jsonb not null default '{}'::jsonb check (jsonb_typeof(player) = 'object' and pg_column_size(player) <= 4000),
  source_kind text not null default 'manual' check (source_kind in ('chat', 'mail', 'manual')),
  source jsonb not null default '{}'::jsonb check (jsonb_typeof(source) = 'object' and pg_column_size(source) <= 4000),
  author_id uuid references public.supportos_users(id) on delete set null,
  assignee_id uuid references public.supportos_users(id) on delete set null,
  resolution text not null default '' check (char_length(resolution) <= 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index supportos_tickets_team_status_idx on public.supportos_tickets (team_id, status, created_at desc);
create index supportos_tickets_author_idx on public.supportos_tickets (author_id, created_at desc);
create index supportos_tickets_assignee_idx on public.supportos_tickets (assignee_id, status);
create index supportos_tickets_player_login_idx on public.supportos_tickets ((lower(player->>'login'))) where player ? 'login';
create index supportos_tickets_player_email_idx on public.supportos_tickets ((lower(player->>'email'))) where player ? 'email';

create table public.supportos_ticket_events (
  id bigint generated always as identity primary key,
  ticket_id uuid not null references public.supportos_tickets(id) on delete cascade,
  actor_id uuid references public.supportos_users(id) on delete set null,
  kind text not null check (kind in ('created', 'status', 'assignee', 'priority', 'comment')),
  body text not null default '' check (char_length(body) <= 4000),
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  created_at timestamptz not null default now()
);

create index supportos_ticket_events_ticket_idx on public.supportos_ticket_events (ticket_id, id);
create index supportos_ticket_events_actor_idx on public.supportos_ticket_events (actor_id);

alter table public.supportos_ticket_teams enable row level security;
alter table public.supportos_ticket_team_members enable row level security;
alter table public.supportos_tickets enable row level security;
alter table public.supportos_ticket_events enable row level security;
revoke all on public.supportos_ticket_teams, public.supportos_ticket_team_members,
  public.supportos_tickets, public.supportos_ticket_events from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.supportos_ticket_teams, public.supportos_ticket_team_members to service_role;
grant select, insert, update on public.supportos_tickets to service_role;
grant select, insert on public.supportos_ticket_events to service_role;

insert into public.supportos_ticket_teams (id, name) values
  ('vip', 'VIP-команда'),
  ('finance', 'Финансы'),
  ('risk', 'Риск и верификация'),
  ('tech', 'Технический отдел');

-- ===== 20261204130442_mail_access_groups.sql =====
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

-- ===== 20261204190212_mail_departments.sql =====
-- Departments (Support, VIP and so on) group the shared mailboxes for everyone:
-- an agent sees the departments of the mailboxes they can open.
create table public.supportos_mail_departments (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  color smallint not null default 0 check (color between 0 and 31),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index supportos_mail_departments_name_idx on public.supportos_mail_departments (lower(btrim(name)));

alter table public.supportos_mailboxes
  add column department_id uuid references public.supportos_mail_departments(id) on delete set null;

create index supportos_mailboxes_department_idx on public.supportos_mailboxes (department_id);

alter table public.supportos_mail_departments enable row level security;
revoke all on public.supportos_mail_departments from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.supportos_mail_departments to service_role;

-- One department and its exact set of mailboxes, saved together.
create function public.supportos_mail_save_department(
  department uuid, department_name text, department_color smallint, mailbox_ids uuid[]
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved uuid;
begin
  insert into public.supportos_mail_departments as d (id, name, color)
  values (coalesce(department, gen_random_uuid()), btrim(department_name), department_color)
  on conflict (id) do update
    set name = excluded.name, color = excluded.color, updated_at = now()
  returning d.id into saved;
  update public.supportos_mailboxes
    set department_id = null
    where department_id = saved and not (id = any(mailbox_ids));
  update public.supportos_mailboxes
    set department_id = saved
    where id = any(mailbox_ids);
  return saved;
end;
$$;

revoke all on function public.supportos_mail_save_department(uuid, text, smallint, uuid[])
  from public, anon, authenticated;
grant execute on function public.supportos_mail_save_department(uuid, text, smallint, uuid[])
  to service_role;

-- ===== 20261204222228_granular_permissions.sql =====
-- Separate permissions for chats, mail and tickets instead of one 'work', and
-- permissions for actions that the code used to grant by role name.
-- Every existing role keeps exactly what it could do before.
with added as (
 insert into public.supportos_permissions(id,name,description,creator_only) values
 ('chats.use','Чаты','Рабочее место чатов и очередь диалогов',false),
 ('chats.manage','Управление чатами','Проекты, маршрутизация и ответы во всех диалогах',false),
 ('chats.quality','Контроль качества чатов','Заметки по диалогам и настройка маршрутизации',false),
 ('mail.use','Рабочая почта','Ящики, к которым выдан доступ',false),
 ('mail.manage','Управление почтой','Все ящики, подключение ящиков и выдача доступа',false),
 ('mail.folders.manage','Папки и ярлыки почты','Создание и изменение папок и ярлыков',false),
 ('tickets.use','Тикеты','Создание тикетов и работа в очередях своих команд',false),
 ('tickets.manage','Управление тикетами','Все очереди, типы тикетов и команды',false),
 ('team.notices','Объявления команде','Публикация объявлений для всех сотрудников',false)
 on conflict(id) do nothing returning id
),
had as (
 select r.id role_id,
  exists(select 1 from public.supportos_role_permissions x where x.role_id=r.id and x.permission_id='work') work,
  exists(select 1 from public.supportos_role_permissions x where x.role_id=r.id and x.permission_id='users.manage') users_manage
 from public.supportos_roles r
)
insert into public.supportos_role_permissions(role_id,permission_id)
select h.role_id,a.id from had h cross join added a
where h.role_id='creator'
 or (h.work and a.id in ('chats.use','mail.use','tickets.use'))
 -- Granted by the role names admin/creator or by users.manage before.
 or (h.work and h.role_id='admin' and a.id in ('chats.manage','chats.quality','mail.folders.manage','team.notices'))
 or (h.users_manage and a.id in ('mail.manage','tickets.manage'))
 or (h.work and h.role_id='qc' and a.id in ('chats.quality','team.notices'))
on conflict do nothing;

-- ===== 20261204231618_mail_push.sql =====
-- Gmail push (Pub/Sub): when the mailbox's watch ends, on which topic, and when
-- Gmail last reported a change. The mail screens re-read a mailbox after a push.
alter table public.supportos_mailboxes
  add column watch_expires_at timestamptz,
  add column watch_topic text check (watch_topic is null or char_length(watch_topic) <= 300),
  add column pushed_at timestamptz;

create index supportos_mailboxes_pushed_at_idx on public.supportos_mailboxes (pushed_at desc nulls last);

-- ===== 20261205131519_mail_history_probe.sql =====
alter table public.supportos_mailboxes
  add column if not exists history_id text check (history_id is null or history_id ~ '^[0-9]{1,30}$');
comment on column public.supportos_mailboxes.history_id is 'Last Gmail historyId seen by the fast change probe; a different value means the mailbox changed.';

-- ===== 20261205160447_mail_user_settings.sql =====
create table public.supportos_mail_user_settings (
  user_id uuid primary key references public.supportos_users(id) on delete cascade,
  show_images boolean not null default true,
  updated_at timestamptz not null default now()
);
comment on table public.supportos_mail_user_settings is 'Personal mail reading settings; images in letters are shown unless the agent turned them off.';
alter table public.supportos_mail_user_settings enable row level security;
revoke all on public.supportos_mail_user_settings from public, anon, authenticated, service_role;
grant select, insert, update on public.supportos_mail_user_settings to service_role;

-- ===== 20261205170000_staff_permission_overrides_and_profile.sql =====
-- Individual permissions on top of roles: a grant adds a permission from the
-- catalogue, a deny removes one the roles give. Effective permissions are
-- (role permissions + grants) - denies, computed in one place.
create table public.supportos_user_permissions (
 user_id uuid not null references public.supportos_users(id) on delete cascade,
 permission_id text not null references public.supportos_permissions(id) on delete cascade,
 effect text not null check (effect in ('grant','deny')),
 granted_by uuid references public.supportos_users(id) on delete set null,
 created_at timestamptz not null default now(),
 primary key (user_id, permission_id)
);
create index supportos_user_permissions_permission_idx on public.supportos_user_permissions(permission_id);
create index supportos_user_permissions_granted_by_idx on public.supportos_user_permissions(granted_by);
alter table public.supportos_user_permissions enable row level security;
revoke all on public.supportos_user_permissions from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_user_permissions to service_role;

create or replace function supportos_private.effective_permissions(subject uuid)
returns setof text language sql stable set search_path to '' as $$
 select x.permission_id from (
  select rp.permission_id from public.supportos_user_roles ur
   join public.supportos_role_permissions rp on rp.role_id=ur.role_id where ur.user_id=subject
  union
  select g.permission_id from public.supportos_user_permissions g where g.user_id=subject and g.effect='grant'
 ) x
 where not exists(select 1 from public.supportos_user_permissions d where d.user_id=subject and d.permission_id=x.permission_id and d.effect='deny');
$$;
revoke all on function supportos_private.effective_permissions(uuid) from public, anon, authenticated;
grant execute on function supportos_private.effective_permissions(uuid) to service_role;

create or replace function public.supportos_rbac_context(subject uuid)
returns jsonb language sql stable set search_path to '' as $$
 select jsonb_build_object('status',u.status,'display_name',u.display_name,'email',u.email,'version',u.version,
 'roles',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name) order by r.id)
  from public.supportos_user_roles ur join public.supportos_roles r on r.id=ur.role_id where ur.user_id=u.id),'[]'::jsonb),
 'overrides',jsonb_build_object(
  'grant',coalesce((select jsonb_agg(p.permission_id order by p.permission_id) from public.supportos_user_permissions p where p.user_id=u.id and p.effect='grant'),'[]'::jsonb),
  'deny',coalesce((select jsonb_agg(p.permission_id order by p.permission_id) from public.supportos_user_permissions p where p.user_id=u.id and p.effect='deny'),'[]'::jsonb)),
 'permissions',case when u.status='active' then coalesce((select jsonb_agg(x order by x) from supportos_private.effective_permissions(u.id) x),'[]'::jsonb) else '[]'::jsonb end)
 from public.supportos_users u where u.id=subject;
$$;

create or replace function public.supportos_access(permission text)
returns boolean language sql stable security definer set search_path to '' as $$
 select exists(select 1 from public.supportos_users u
  where u.id=auth.uid() and u.status='active'
  and exists(select 1 from supportos_private.effective_permissions(u.id) e
   where e=case permission when 'read' then 'binds.read' when 'write' then 'knowledge.write' else permission end));
$$;

create or replace function public.supportos_chatwoot_send_coaching_note(p_id uuid, p_account_id bigint, p_conversation_id bigint, p_author_id uuid, p_recipient_email text, p_content text)
returns jsonb language plpgsql set search_path to '' as $function$
declare
  recipient uuid;
  author_name text;
  saved public.supportos_chatwoot_coaching_notes;
begin
  select u.display_name into author_name
  from public.supportos_users u where u.id = p_author_id and u.status = 'active';
  if not found then return null; end if;

  select u.id into strict recipient
  from public.supportos_users u
  where lower(u.email) = lower(p_recipient_email) and u.status = 'active'
    and exists (select 1 from supportos_private.effective_permissions(u.id) e where e = 'work');

  insert into public.supportos_chatwoot_coaching_notes (
    id, account_id, conversation_id, author_id, recipient_id, author_name, content
  ) values (p_id, p_account_id, p_conversation_id, p_author_id, recipient, author_name, p_content)
  on conflict (id) do nothing
  returning * into saved;
  if not found then
    select n.* into saved
    from public.supportos_chatwoot_coaching_notes n
    where n.id = p_id and n.account_id = p_account_id and n.conversation_id = p_conversation_id
      and n.author_id = p_author_id and n.recipient_id = recipient and n.content = p_content;
  end if;
  if saved.id is null then return null; end if;
  return jsonb_build_object('id', saved.id, 'author_name', saved.author_name, 'content', saved.content, 'created_at', saved.created_at);
exception when no_data_found or too_many_rows then
  return null;
end;
$function$;

create or replace function supportos_private.critical_allowed(actor uuid, sid uuid, operation text, target text)
returns boolean language plpgsql set search_path to '' as $function$
declare ctx jsonb; state jsonb;
begin
 state:=public.supportos_mfa_session_state(actor,sid);
 if state->>'status' is distinct from 'approved' then return false; end if;
 if operation not in ('user.password','user.delete','user.mfa.reset','user.sessions.revoke','user.create','user.update','role.save','role.delete') and state->>'mfaEnabled' is distinct from 'true' then return false; end if;
 ctx:=public.supportos_rbac_context(actor);
 if ctx->>'status' is distinct from 'active' then return false; end if;
 if operation='sessions.revoke_others' then return target=actor::text and (ctx->'permissions') ? 'work';
 elsif operation in ('user.update','user.password','user.delete','user.mfa.reset','user.sessions.revoke') then
  return (ctx->'permissions') ? 'users.manage' and target<>actor::text
   and exists(select 1 from public.supportos_users where id::text=target)
   and not exists(select 1 from public.supportos_user_roles where user_id::text=target and role_id='creator')
   and (operation='user.update' or exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator')
    or not exists(select 1 from supportos_private.effective_permissions(target::uuid) e
     where not (ctx->'permissions') ? e));
 elsif operation='user.create' then return (ctx->'permissions') ? 'users.manage';
 elsif operation in ('role.save','role.delete') then
  return (ctx->'permissions') ? 'roles.manage' and target ~ '^[a-z][a-z0-9_]{1,39}$' and target<>'creator'
   and not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=target);
 end if;
 return false;
end $function$;

create or replace function public.supportos_rbac_change(actor uuid, operation text, payload jsonb)
returns jsonb language plpgsql set search_path to '' as $function$
declare ctx jsonb; owner boolean; old_data jsonb; new_data jsonb; target uuid; role_key text; selected jsonb;
 target_status text; expected integer; grants jsonb; denies jsonb;
begin
 -- Serialize access changes and re-check actor after obtaining the lock.
 perform pg_advisory_xact_lock(71532841);
 ctx:=public.supportos_rbac_context(actor);
 if ctx is null or ctx->>'status'<>'active' then raise exception using errcode='42501',message='Нет доступа'; end if;
 select exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator') into owner;
 if operation='user.update' then
  if not (ctx->'permissions') ? 'users.manage' then raise exception using errcode='42501',message='Нет права управления пользователями'; end if;
  target:=(payload->>'id')::uuid; expected:=(payload->>'version')::integer;
  if target=actor then raise exception using errcode='42501',message='Свою роль и статус изменить нельзя'; end if;
  old_data:=public.supportos_rbac_context(target);
  if old_data is null then raise exception 'Пользователь не найден'; end if;
  if expected is null or (old_data->>'version')::integer<>expected then raise exception using errcode='40001',message='Данные изменились. Обновите список'; end if;
  if exists(select 1 from public.supportos_user_roles where user_id=target and role_id='creator') then raise exception using errcode='42501',message='Аккаунт Creator защищён'; end if;
  selected:=payload->'roles'; target_status:=payload->>'status';
  if jsonb_typeof(selected) is distinct from 'array' or target_status is null or target_status not in ('active','disabled','pending') then raise exception 'Некорректные роли или статус'; end if;
  if jsonb_array_length(selected)>30 or (target_status='active' and jsonb_array_length(selected)=0) then raise exception 'Активному аккаунту нужна роль'; end if;
  if exists(select 1 from jsonb_array_elements(selected) x where jsonb_typeof(x)<>'string') or
   exists(select 1 from jsonb_array_elements_text(selected) x where not exists(select 1 from public.supportos_roles r where r.id=x.value)) then raise exception 'Неизвестная роль'; end if;
  if not owner and (selected ? 'creator' or exists(select 1 from public.supportos_role_permissions rp
   where selected ? rp.role_id and not (ctx->'permissions') ? rp.permission_id)) then raise exception using errcode='42501',message='Нельзя выдать права выше собственных'; end if;
  if not owner and exists(select 1 from supportos_private.effective_permissions(target) e
    where not (ctx->'permissions') ? e) then raise exception using errcode='42501',message='Нельзя изменять пользователя с более высокими правами'; end if;
  if jsonb_typeof(payload->'display_name') is distinct from 'string' or length(payload->>'display_name')>120 then raise exception 'Некорректное имя'; end if;
  -- Individual permissions are optional: without "overrides" they stay as they are.
  if payload ? 'overrides' then
   grants:=payload->'overrides'->'grant'; denies:=payload->'overrides'->'deny';
   if jsonb_typeof(payload->'overrides') is distinct from 'object' or jsonb_typeof(grants) is distinct from 'array' or jsonb_typeof(denies) is distinct from 'array'
    or jsonb_array_length(grants)+jsonb_array_length(denies)>60 then raise exception 'Некорректные индивидуальные права'; end if;
   if exists(select 1 from jsonb_array_elements(grants||denies) x where jsonb_typeof(x)<>'string')
    or exists(select 1 from jsonb_array_elements_text(grants||denies) x where not exists(select 1 from public.supportos_permissions p where p.id=x.value))
   then raise exception 'Неизвестное разрешение'; end if;
   if exists(select 1 from jsonb_array_elements_text(grants) x where denies ? x.value) then raise exception 'Разрешение нельзя одновременно выдать и запретить'; end if;
   if exists(select 1 from public.supportos_permissions where grants ? id and creator_only) then raise exception using errcode='42501',message='Технические права доступны только роли Creator'; end if;
   if not owner and exists(select 1 from jsonb_array_elements_text(grants||denies) x where not (ctx->'permissions') ? x.value) then raise exception using errcode='42501',message='Нельзя выдать права выше собственных'; end if;
  end if;
  update public.supportos_users set status=target_status,display_name=payload->>'display_name',version=version+1,updated_at=now() where id=target;
  delete from public.supportos_user_roles where user_id=target and not selected ? role_id;
  insert into public.supportos_user_roles(user_id,role_id,assigned_by) select target,value,actor from jsonb_array_elements_text(selected) on conflict do nothing;
  if payload ? 'overrides' then
   delete from public.supportos_user_permissions p where p.user_id=target
    and not ((p.effect='grant' and grants ? p.permission_id) or (p.effect='deny' and denies ? p.permission_id));
   insert into public.supportos_user_permissions(user_id,permission_id,effect,granted_by)
    select target,x.value,'grant',actor from jsonb_array_elements_text(grants) x
    union all select target,x.value,'deny',actor from jsonb_array_elements_text(denies) x
   on conflict (user_id,permission_id) do update set effect=excluded.effect,granted_by=excluded.granted_by,created_at=now()
    where supportos_user_permissions.effect<>excluded.effect;
  end if;
  new_data:=public.supportos_rbac_context(target);
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data) values(actor,(select email from public.supportos_users where id=actor),operation,target::text,old_data,new_data);
  return new_data;
 elsif operation in ('role.save','role.delete') then
  if not (ctx->'permissions') ? 'roles.manage' then raise exception using errcode='42501',message='Нет права управления ролями'; end if;
  role_key:=payload->>'id';
  if role_key is null or role_key !~ '^[a-z][a-z0-9_]{1,39}$' or role_key='creator' then raise exception using errcode='42501',message='Некорректная или защищённая роль'; end if;
  if exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=role_key) then raise exception using errcode='42501',message='Нельзя менять собственную роль'; end if;
  select to_jsonb(r)||jsonb_build_object('permissions',coalesce((select jsonb_agg(permission_id order by permission_id) from public.supportos_role_permissions where role_id=role_key),'[]'::jsonb)) into old_data from public.supportos_roles r where id=role_key;
  expected:=(payload->>'version')::integer;
  if (old_data is not null and (expected is null or expected<>(old_data->>'version')::integer)) or (old_data is null and coalesce(expected,0)<>0) then raise exception using errcode='40001',message='Роль изменена. Обновите список'; end if;
  if not owner and exists(select 1 from public.supportos_role_permissions where role_id=role_key and not (ctx->'permissions') ? permission_id) then raise exception using errcode='42501',message='Роль содержит более высокие права'; end if;
  if operation='role.delete' then
   if old_data is null or (old_data->>'is_system')::boolean or exists(select 1 from public.supportos_user_roles where role_id=role_key) then raise exception 'Удалить можно только неиспользуемую пользовательскую роль'; end if;
   delete from public.supportos_roles where id=role_key; new_data:=null;
  else
   selected:=payload->'permissions';
   if jsonb_typeof(selected) is distinct from 'array' or jsonb_array_length(selected)>50 then raise exception 'Некорректные разрешения'; end if;
   if exists(select 1 from jsonb_array_elements(selected) x where jsonb_typeof(x)<>'string') or exists(select 1 from jsonb_array_elements_text(selected) x where not exists(select 1 from public.supportos_permissions p where p.id=x.value)) then raise exception 'Неизвестное разрешение'; end if;
   if exists(select 1 from public.supportos_permissions where selected ? id and creator_only) then raise exception using errcode='42501',message='Технические права доступны только роли Creator'; end if;
   if not owner and exists(select 1 from jsonb_array_elements_text(selected) x where not (ctx->'permissions') ? x.value) then raise exception using errcode='42501',message='Нельзя выдать права выше собственных'; end if;
   if jsonb_typeof(payload->'name') is distinct from 'string' or length(trim(payload->>'name')) not between 1 and 80 or length(coalesce(payload->>'description',''))>500 then raise exception 'Некорректное название роли'; end if;
   insert into public.supportos_roles(id,name,description) values(role_key,trim(payload->>'name'),coalesce(payload->>'description',''))
   on conflict(id) do update set name=excluded.name,description=excluded.description,version=supportos_roles.version+1,updated_at=now();
   delete from public.supportos_role_permissions where role_id=role_key and not selected ? permission_id;
   insert into public.supportos_role_permissions(role_id,permission_id) select role_key,value from jsonb_array_elements_text(selected) on conflict do nothing;
   select to_jsonb(r)||jsonb_build_object('permissions',selected) into new_data from public.supportos_roles r where id=role_key;
  end if;
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data) values(actor,(select email from public.supportos_users where id=actor),operation,role_key,old_data,new_data);
  return jsonb_build_object('ok',true);
 end if;
 raise exception 'Неизвестная операция';
end $function$;

-- The users list shows who has individual permissions.
create or replace function public.supportos_rbac_list_users(search_text text, page_number integer, status_filter text, role_filter text)
returns jsonb language sql stable set search_path to '' as $function$
 with matching as (
  select u.* from public.supportos_users u where
   (u.email ilike '%'||left(coalesce(search_text,''),120)||'%' or u.display_name ilike '%'||left(coalesce(search_text,''),120)||'%')
   and (coalesce(status_filter,'')='' or u.status=status_filter)
   and (coalesce(role_filter,'')='' or exists(select 1 from public.supportos_user_roles ur where ur.user_id=u.id and ur.role_id=role_filter))
 ), page as (
  select * from matching order by email,id limit 50 offset greatest(0,page_number-1)*50
 ) select jsonb_build_object('total',(select count(*) from matching),'users',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object(
   'roles',coalesce((select jsonb_agg(role_id order by role_id) from public.supportos_user_roles where user_id=p.id),'[]'::jsonb),
   'overrides',(select count(*) from public.supportos_user_permissions where user_id=p.id)) order by p.email,p.id) from page p),'[]'::jsonb));
$function$;

-- When each letter was sent, for profile statistics. Earlier letters have no time.
alter table public.supportos_mail_senders add column if not exists sent_at timestamptz default now();
create index if not exists supportos_mail_senders_sender_idx on public.supportos_mail_senders(sender_id, sent_at desc);
-- Statistics and recent activity for an employee profile. The server decides
-- what the viewer may see and passes it as scope; every figure here is limited
-- to that scope (mailboxes and ticket queues the viewer can open).
create or replace function public.supportos_staff_profile(subject uuid, viewer uuid, scope jsonb)
returns jsonb language plpgsql stable set search_path to '' as $function$
declare
 mail_scope text:=coalesce(scope->>'mail','none');
 ticket_scope text:=coalesce(scope->>'tickets','none');
 boxes uuid[]; teams text[]; result jsonb:='{}'::jsonb; since timestamptz:=now()-interval '30 days';
begin
 if not exists(select 1 from public.supportos_users where id=subject) then return null; end if;
 if mail_scope in ('all','own') then
  boxes:=case when mail_scope='all' then array(select id from public.supportos_mailboxes)
   else array(select distinct mailbox_id from public.supportos_mailbox_access where user_id=viewer) end;
  result:=result||jsonb_build_object('mail',jsonb_build_object(
   'sent',(select count(*) from public.supportos_mail_senders s where s.sender_id=subject and s.mailbox_id=any(boxes)),
   'sent30',(select count(*) from public.supportos_mail_senders s where s.sender_id=subject and s.mailbox_id=any(boxes) and s.sent_at>=since),
   'open',(select count(*) from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=any(boxes) and t.status='open'),
   'pending',(select count(*) from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=any(boxes) and t.status='pending'),
   'closed',(select count(*) from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=any(boxes) and t.status='closed'),
   'mailboxes',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'address',m.address,'department',d.name,
     'access',exists(select 1 from public.supportos_mailbox_access a where a.mailbox_id=m.id and a.user_id=subject),
     'sent',(select count(*) from public.supportos_mail_senders s where s.sender_id=subject and s.mailbox_id=m.id),
     'assigned',(select count(*) from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=m.id and t.status<>'closed'))
     order by m.address)
    from public.supportos_mailboxes m left join public.supportos_mail_departments d on d.id=m.department_id
    where m.id=any(boxes) and (exists(select 1 from public.supportos_mailbox_access a where a.mailbox_id=m.id and a.user_id=subject)
     or exists(select 1 from public.supportos_mail_senders s where s.sender_id=subject and s.mailbox_id=m.id)
     or exists(select 1 from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=m.id))),'[]'::jsonb)));
 end if;
 if ticket_scope in ('all','teams') then
  teams:=case when ticket_scope='all' then array(select id from public.supportos_ticket_teams)
   else array(select team_id from public.supportos_ticket_team_members where user_id=viewer) end;
  result:=result||jsonb_build_object('tickets',(
   with visible as (select * from public.supportos_tickets k where k.team_id=any(teams) or k.author_id=viewer or k.assignee_id=viewer)
   select jsonb_build_object(
    'created',(select count(*) from visible where author_id=subject),
    'created30',(select count(*) from visible where author_id=subject and created_at>=since),
    'active',(select count(*) from visible where assignee_id=subject and status in ('new','in_progress','need_info')),
    'resolved',(select count(*) from visible where assignee_id=subject and status in ('resolved','closed')),
    'resolved30',(select count(*) from visible where assignee_id=subject and status in ('resolved','closed') and resolved_at>=since),
    'recent',coalesce((select jsonb_agg(r) from (select v.id,v.number,v.title,v.status,v.priority,v.team_id team,v.updated_at,
      case when v.assignee_id=subject then 'assignee' else 'author' end as relation
     from visible v where v.author_id=subject or v.assignee_id=subject order by v.updated_at desc limit 8) r),'[]'::jsonb))));
 end if;
 if coalesce((scope->>'binds')::boolean,false) then
  result:=result||jsonb_build_object('binds',jsonb_build_object(
   'personal',(select count(*) from public.supportos_binds b where b.owner_id=subject and not b.archived),
   'proposals',(select count(*) from public.supportos_bind_proposals p where p.author_id=subject),
   'shared',(select count(*) from public.supportos_bind_shares s where s.owner_id=subject)));
 end if;
 -- One timeline from the sources the viewer may see.
 result:=result||jsonb_build_object('activity',coalesce((select jsonb_agg(e order by e.at desc) from (
  select * from (
   select 'ticket' kind, ev.created_at at, ev.kind action, jsonb_build_object('id',k.id,'number',k.number,'title',k.title,'status',ev.data->>'status') detail
    from public.supportos_ticket_events ev join public.supportos_tickets k on k.id=ev.ticket_id
    where ticket_scope in ('all','teams') and ev.actor_id=subject and (k.team_id=any(teams) or k.author_id=viewer or k.assignee_id=viewer)
    order by ev.created_at desc limit 40) a
  union all select * from (
   select 'mail', t.updated_at, t.status, jsonb_build_object('mailbox',m.address)
    from public.supportos_mail_threads t join public.supportos_mailboxes m on m.id=t.mailbox_id
    where mail_scope in ('all','own') and t.updated_by=subject and t.mailbox_id=any(boxes) and t.updated_at is not null
    order by t.updated_at desc limit 40) b
  union all select * from (
   select 'access', x.created_at, x.action, jsonb_build_object('actor',coalesce(nullif(au.display_name,''),x.actor_label),
     'target',coalesce(nullif(tu.display_name,''),tu.email,x.target_id),'self',x.target_id=subject::text)
    from public.supportos_access_audit x
    left join public.supportos_users au on au.id=x.actor_id
    left join public.supportos_users tu on tu.id::text=x.target_id
    where coalesce((scope->>'audit')::boolean,false) and (x.actor_id=subject or x.target_id=subject::text) and x.action not like 'bind.%'
    order by x.created_at desc limit 40) c
  union all select * from (
   select 'login', l.created_at, l.event_type, jsonb_build_object('browser',l.browser,'os',l.os)
    from public.supportos_login_events l
    where coalesce((scope->>'logins')::boolean,false) and l.user_id=subject
    order by l.created_at desc limit 20) d
  order by 2 desc limit 60) e),'[]'::jsonb));
 return result;
end $function$;
revoke all on function public.supportos_staff_profile(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.supportos_staff_profile(uuid,uuid,jsonb) to service_role;

-- ===== 20261205180000_creator_edits_all_accounts.sql =====
-- Creator can edit every account: other Creators (roles, status, permissions, password,
-- 2FA, sessions, deletion) and their own name, roles and individual permissions.
-- A Creator cannot remove their own Creator role or disable themselves.
create or replace function supportos_private.critical_allowed(actor uuid, sid uuid, operation text, target text)
returns boolean language plpgsql set search_path to '' as $function$
declare ctx jsonb; state jsonb;
begin
 state:=public.supportos_mfa_session_state(actor,sid);
 if state->>'status' is distinct from 'approved' then return false; end if;
 if operation not in ('user.password','user.delete','user.mfa.reset','user.sessions.revoke','user.create','user.update','role.save','role.delete') and state->>'mfaEnabled' is distinct from 'true' then return false; end if;
 ctx:=public.supportos_rbac_context(actor);
 if ctx->>'status' is distinct from 'active' then return false; end if;
 if operation='sessions.revoke_others' then return target=actor::text and (ctx->'permissions') ? 'work';
 elsif operation in ('user.update','user.password','user.delete','user.mfa.reset','user.sessions.revoke') then
  if exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator') then
   return (ctx->'permissions') ? 'users.manage'
    and exists(select 1 from public.supportos_users where id::text=target)
    and (target<>actor::text or operation='user.update');
  end if;
  return (ctx->'permissions') ? 'users.manage' and target<>actor::text
   and exists(select 1 from public.supportos_users where id::text=target)
   and not exists(select 1 from public.supportos_user_roles where user_id::text=target and role_id='creator')
   and (operation='user.update' or exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator')
    or not exists(select 1 from supportos_private.effective_permissions(target::uuid) e
     where not (ctx->'permissions') ? e));
 elsif operation='user.create' then return (ctx->'permissions') ? 'users.manage';
 elsif operation in ('role.save','role.delete') then
  return (ctx->'permissions') ? 'roles.manage' and target ~ '^[a-z][a-z0-9_]{1,39}$' and target<>'creator'
   and not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=target);
 end if;
 return false;
end $function$;

create or replace function public.supportos_rbac_change(actor uuid, operation text, payload jsonb)
returns jsonb language plpgsql set search_path to '' as $function$
declare ctx jsonb; owner boolean; old_data jsonb; new_data jsonb; target uuid; role_key text; selected jsonb;
 target_status text; expected integer; grants jsonb; denies jsonb;
begin
 -- Serialize access changes and re-check actor after obtaining the lock.
 perform pg_advisory_xact_lock(71532841);
 ctx:=public.supportos_rbac_context(actor);
 if ctx is null or ctx->>'status'<>'active' then raise exception using errcode='42501',message='Нет доступа'; end if;
 select exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator') into owner;
 if operation='user.update' then
  if not (ctx->'permissions') ? 'users.manage' then raise exception using errcode='42501',message='Нет права управления пользователями'; end if;
  target:=(payload->>'id')::uuid; expected:=(payload->>'version')::integer;
  if target=actor and not owner then raise exception using errcode='42501',message='Свою роль и статус изменить нельзя'; end if;
  old_data:=public.supportos_rbac_context(target);
  if old_data is null then raise exception 'Пользователь не найден'; end if;
  if expected is null or (old_data->>'version')::integer<>expected then raise exception using errcode='40001',message='Данные изменились. Обновите список'; end if;
  if not owner and exists(select 1 from public.supportos_user_roles where user_id=target and role_id='creator') then raise exception using errcode='42501',message='Аккаунт Creator защищён'; end if;
  selected:=payload->'roles'; target_status:=payload->>'status';
  if jsonb_typeof(selected) is distinct from 'array' or target_status is null or target_status not in ('active','disabled','pending') then raise exception 'Некорректные роли или статус'; end if;
  if jsonb_array_length(selected)>30 or (target_status='active' and jsonb_array_length(selected)=0) then raise exception 'Активному аккаунту нужна роль'; end if;
  if exists(select 1 from jsonb_array_elements(selected) x where jsonb_typeof(x)<>'string') or
   exists(select 1 from jsonb_array_elements_text(selected) x where not exists(select 1 from public.supportos_roles r where r.id=x.value)) then raise exception 'Неизвестная роль'; end if;
  if not owner and (selected ? 'creator' or exists(select 1 from public.supportos_role_permissions rp
   where selected ? rp.role_id and not (ctx->'permissions') ? rp.permission_id)) then raise exception using errcode='42501',message='Нельзя выдать права выше собственных'; end if;
  if not owner and exists(select 1 from supportos_private.effective_permissions(target) e
    where not (ctx->'permissions') ? e) then raise exception using errcode='42501',message='Нельзя изменять пользователя с более высокими правами'; end if;
  -- A Creator editing themselves keeps the Creator role and an active account, so the team never loses its last Creator.
  if target=actor and (not selected ? 'creator' or target_status<>'active') then raise exception using errcode='42501',message='Нельзя снять с себя роль Creator или отключить свой аккаунт'; end if;
  if jsonb_typeof(payload->'display_name') is distinct from 'string' or length(payload->>'display_name')>120 then raise exception 'Некорректное имя'; end if;
  -- Individual permissions are optional: without "overrides" they stay as they are.
  if payload ? 'overrides' then
   grants:=payload->'overrides'->'grant'; denies:=payload->'overrides'->'deny';
   if jsonb_typeof(payload->'overrides') is distinct from 'object' or jsonb_typeof(grants) is distinct from 'array' or jsonb_typeof(denies) is distinct from 'array'
    or jsonb_array_length(grants)+jsonb_array_length(denies)>60 then raise exception 'Некорректные индивидуальные права'; end if;
   if exists(select 1 from jsonb_array_elements(grants||denies) x where jsonb_typeof(x)<>'string')
    or exists(select 1 from jsonb_array_elements_text(grants||denies) x where not exists(select 1 from public.supportos_permissions p where p.id=x.value))
   then raise exception 'Неизвестное разрешение'; end if;
   if exists(select 1 from jsonb_array_elements_text(grants) x where denies ? x.value) then raise exception 'Разрешение нельзя одновременно выдать и запретить'; end if;
   if exists(select 1 from public.supportos_permissions where grants ? id and creator_only) then raise exception using errcode='42501',message='Технические права доступны только роли Creator'; end if;
   if not owner and exists(select 1 from jsonb_array_elements_text(grants||denies) x where not (ctx->'permissions') ? x.value) then raise exception using errcode='42501',message='Нельзя выдать права выше собственных'; end if;
  end if;
  update public.supportos_users set status=target_status,display_name=payload->>'display_name',version=version+1,updated_at=now() where id=target;
  delete from public.supportos_user_roles where user_id=target and not selected ? role_id;
  insert into public.supportos_user_roles(user_id,role_id,assigned_by) select target,value,actor from jsonb_array_elements_text(selected) on conflict do nothing;
  if payload ? 'overrides' then
   delete from public.supportos_user_permissions p where p.user_id=target
    and not ((p.effect='grant' and grants ? p.permission_id) or (p.effect='deny' and denies ? p.permission_id));
   insert into public.supportos_user_permissions(user_id,permission_id,effect,granted_by)
    select target,x.value,'grant',actor from jsonb_array_elements_text(grants) x
    union all select target,x.value,'deny',actor from jsonb_array_elements_text(denies) x
   on conflict (user_id,permission_id) do update set effect=excluded.effect,granted_by=excluded.granted_by,created_at=now()
    where supportos_user_permissions.effect<>excluded.effect;
  end if;
  new_data:=public.supportos_rbac_context(target);
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data) values(actor,(select email from public.supportos_users where id=actor),operation,target::text,old_data,new_data);
  return new_data;
 elsif operation in ('role.save','role.delete') then
  if not (ctx->'permissions') ? 'roles.manage' then raise exception using errcode='42501',message='Нет права управления ролями'; end if;
  role_key:=payload->>'id';
  if role_key is null or role_key !~ '^[a-z][a-z0-9_]{1,39}$' or role_key='creator' then raise exception using errcode='42501',message='Некорректная или защищённая роль'; end if;
  if exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=role_key) then raise exception using errcode='42501',message='Нельзя менять собственную роль'; end if;
  select to_jsonb(r)||jsonb_build_object('permissions',coalesce((select jsonb_agg(permission_id order by permission_id) from public.supportos_role_permissions where role_id=role_key),'[]'::jsonb)) into old_data from public.supportos_roles r where id=role_key;
  expected:=(payload->>'version')::integer;
  if (old_data is not null and (expected is null or expected<>(old_data->>'version')::integer)) or (old_data is null and coalesce(expected,0)<>0) then raise exception using errcode='40001',message='Роль изменена. Обновите список'; end if;
  if not owner and exists(select 1 from public.supportos_role_permissions where role_id=role_key and not (ctx->'permissions') ? permission_id) then raise exception using errcode='42501',message='Роль содержит более высокие права'; end if;
  if operation='role.delete' then
   if old_data is null or (old_data->>'is_system')::boolean or exists(select 1 from public.supportos_user_roles where role_id=role_key) then raise exception 'Удалить можно только неиспользуемую пользовательскую роль'; end if;
   delete from public.supportos_roles where id=role_key; new_data:=null;
  else
   selected:=payload->'permissions';
   if jsonb_typeof(selected) is distinct from 'array' or jsonb_array_length(selected)>50 then raise exception 'Некорректные разрешения'; end if;
   if exists(select 1 from jsonb_array_elements(selected) x where jsonb_typeof(x)<>'string') or exists(select 1 from jsonb_array_elements_text(selected) x where not exists(select 1 from public.supportos_permissions p where p.id=x.value)) then raise exception 'Неизвестное разрешение'; end if;
   if exists(select 1 from public.supportos_permissions where selected ? id and creator_only) then raise exception using errcode='42501',message='Технические права доступны только роли Creator'; end if;
   if not owner and exists(select 1 from jsonb_array_elements_text(selected) x where not (ctx->'permissions') ? x.value) then raise exception using errcode='42501',message='Нельзя выдать права выше собственных'; end if;
   if jsonb_typeof(payload->'name') is distinct from 'string' or length(trim(payload->>'name')) not between 1 and 80 or length(coalesce(payload->>'description',''))>500 then raise exception 'Некорректное название роли'; end if;
   insert into public.supportos_roles(id,name,description) values(role_key,trim(payload->>'name'),coalesce(payload->>'description',''))
   on conflict(id) do update set name=excluded.name,description=excluded.description,version=supportos_roles.version+1,updated_at=now();
   delete from public.supportos_role_permissions where role_id=role_key and not selected ? permission_id;
   insert into public.supportos_role_permissions(role_id,permission_id) select role_key,value from jsonb_array_elements_text(selected) on conflict do nothing;
   select to_jsonb(r)||jsonb_build_object('permissions',selected) into new_data from public.supportos_roles r where id=role_key;
  end if;
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data) values(actor,(select email from public.supportos_users where id=actor),operation,role_key,old_data,new_data);
  return jsonb_build_object('ok',true);
 end if;
 raise exception 'Неизвестная операция';
end $function$;


-- ===== 20261205181000_login_history_device_ip_source.sql =====
-- Sign-in history shows whether the sign-in came from a computer, phone or tablet,
-- the SupportOS page it came from, and the IP address. Only new sign-ins carry
-- these fields; older rows keep the IP fingerprint alone.
alter table public.supportos_login_events
  add column if not exists ip inet,
  add column if not exists device text check (device is null or device in ('desktop','mobile','tablet')),
  add column if not exists source text check (source is null or (length(source)<=300 and source ~ '^https?://'));

-- Same fixed vocabulary as before, plus the device type.
create or replace function supportos_private.security_device(agent text) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select jsonb_build_object('browser',case
    when agent ~ 'Edg(/|A/|iOS/)' then 'Edge' when agent ~ 'OPR/' then 'Opera'
    when agent ~ '(Firefox|FxiOS)/' then 'Firefox' when agent ~ '(Chrome|CriOS)/' then 'Chrome'
    when agent ~ 'Safari/' then 'Safari' end,
    'os',case when agent ~ 'Android' then 'Android' when agent ~ '(iPhone|iPad|iPod)' then 'iOS'
    when agent ~ 'Windows' then 'Windows' when agent ~ '(Macintosh|Mac OS X)' then 'macOS'
    when agent ~ 'Linux' then 'Linux' end,
    'device',case when coalesce(agent,'')='' then null
    when agent ~ '(iPad|Tablet)' or (agent ~ 'Android' and agent !~ 'Mobile') then 'tablet'
    when agent ~ '(Mobi|iPhone|iPod|Android)' then 'mobile' else 'desktop' end);
$$;

drop function if exists public.supportos_record_mfa_login(uuid,uuid,text,text);
create function public.supportos_record_mfa_login(subject uuid, sid uuid, ip_digest text, agent text,
  ip_address text default null, source_url text default null)
returns jsonb language plpgsql set search_path to '' as $function$
declare device jsonb;
begin
 if public.supportos_mfa_session_state(subject,sid)->>'status' is distinct from 'approved' then return jsonb_build_object('error','invalid_session'); end if;
 device:=supportos_private.security_device(left(agent,512));
 insert into public.supportos_login_events(user_id,session_id,event_type,event_ref,ip_hash,browser,os,device,ip,source)
 values(subject,sid,'login_approved','mfa-login:'||sid,ip_digest,device->>'browser',device->>'os',device->>'device',
  case when ip_address ~ '^[0-9a-fA-F:.]{2,45}$' then ip_address::inet end,
  case when source_url ~ '^https?://' and length(source_url)<=300 then source_url end)
 on conflict do nothing;
 return jsonb_build_object('ok',true);
end $function$;
revoke all on function public.supportos_record_mfa_login(uuid,uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.supportos_record_mfa_login(uuid,uuid,text,text,text,text) to service_role;

create or replace function supportos_private.record_login_decision()
returns trigger language plpgsql set search_path to '' as $function$
declare device jsonb;
begin
  if old.status='pending' and new.status in ('approved','rejected') then
    device:=supportos_private.security_device(new.user_agent);
    insert into public.supportos_login_events(user_id,session_id,event_type,ip_hash,browser,os,device,telegram_result,event_ref)
    values(new.user_id,new.session_id,case when new.status='approved' then 'login_approved' else 'login_rejected' end,
      case when new.ip_hash ~ '^[a-f0-9]{64}$' then new.ip_hash end,device->>'browser',device->>'os',device->>'device',
      coalesce(new.telegram_result,'not_confirmed'),'login:'||new.id)
    on conflict(event_ref,event_type) do nothing;
  end if;
  return null;
end $function$;

create or replace function public.supportos_login_history(actor uuid, actor_session uuid, target uuid default null, before_id bigint default null)
returns jsonb language plpgsql set search_path to '' as $function$
declare subject uuid:=coalesce(target,actor); ctx jsonb; result jsonb; cursor text;
begin
  if (public.supportos_tg_login_state(actor,actor_session)->>'status') is distinct from 'approved' then
    return jsonb_build_object('error','invalid_session');
  end if;
  ctx:=public.supportos_rbac_context(actor);
  if (ctx->>'status') is distinct from 'active' or not (
    (subject=actor and coalesce(ctx->'permissions' ? 'work',false)) or coalesce(ctx->'permissions' ? 'users.manage',false)
  ) then return jsonb_build_object('error','forbidden'); end if;
  if before_id is not null and before_id<=0 then return jsonb_build_object('error','invalid_cursor'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id::text,'user_id',e.user_id,'session_id',e.session_id,
    'event_type',e.event_type,'created_at',e.created_at,'ip_hash',e.ip_hash,'browser',e.browser,'os',e.os,
    'telegram_result',e.telegram_result,'ip',host(e.ip),'device',e.device,'source',e.source) order by e.id desc),'[]'::jsonb) into result
  from (select * from public.supportos_login_events where user_id=subject and (before_id is null or id<before_id) order by id desc limit 50) e;
  if jsonb_array_length(result)=50 and exists(select 1 from public.supportos_login_events
    where user_id=subject and id<(result->49->>'id')::bigint) then cursor:=result->49->>'id'; end if;
  return jsonb_build_object('events',result,'nextCursor',cursor);
end $function$;

-- ===== 20261205190000_own_profile_and_avatar.sql =====
-- Everyone can change their own name and avatar in My account.
-- Avatars live in a public Storage bucket under <user id>/<random id>.<ext>;
-- the server uploads them with the service key, so browsers get no write access.
alter table public.supportos_users
  add column if not exists avatar_path text
  check (avatar_path is null or avatar_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|png|jpeg)$');

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('avatars','avatars',true,262144,array['image/webp','image/png','image/jpeg'])
on conflict (id) do update set public=true,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

-- Access context also carries the avatar, so every screen that knows a user can show it.
create or replace function public.supportos_rbac_context(subject uuid)
returns jsonb language sql stable set search_path to '' as $$
 select jsonb_build_object('status',u.status,'display_name',u.display_name,'email',u.email,'version',u.version,
 'avatar_path',u.avatar_path,
 'roles',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name) order by r.id)
  from public.supportos_user_roles ur join public.supportos_roles r on r.id=ur.role_id where ur.user_id=u.id),'[]'::jsonb),
 'overrides',jsonb_build_object(
  'grant',coalesce((select jsonb_agg(p.permission_id order by p.permission_id) from public.supportos_user_permissions p where p.user_id=u.id and p.effect='grant'),'[]'::jsonb),
  'deny',coalesce((select jsonb_agg(p.permission_id order by p.permission_id) from public.supportos_user_permissions p where p.user_id=u.id and p.effect='deny'),'[]'::jsonb)),
 'permissions',case when u.status='active' then coalesce((select jsonb_agg(x order by x) from supportos_private.effective_permissions(u.id) x),'[]'::jsonb) else '[]'::jsonb end)
 from public.supportos_users u where u.id=subject;
$$;

-- Own name and avatar. "avatar" is optional: absent keeps the current one, null removes it.
-- Returns the previous avatar path so the server can delete the old file.
create or replace function public.supportos_update_own_profile(subject uuid, payload jsonb)
returns jsonb language plpgsql set search_path to '' as $function$
declare old_row public.supportos_users; name text; avatar text;
begin
 select * into old_row from public.supportos_users where id=subject for update;
 if not found or old_row.status<>'active' then raise exception using errcode='42501',message='Нет доступа'; end if;
 if jsonb_typeof(payload) is distinct from 'object' then raise exception 'Некорректные данные профиля'; end if;
 name:=coalesce(trim(payload->>'display_name'),old_row.display_name);
 if payload ? 'display_name' and (jsonb_typeof(payload->'display_name') is distinct from 'string' or length(name) not between 1 and 120) then
  raise exception 'Имя должно содержать от 1 до 120 символов'; end if;
 avatar:=case when payload ? 'avatar' then payload->>'avatar' else old_row.avatar_path end;
 if avatar is not null and avatar !~ ('^'||subject::text||'/[0-9a-f-]{36}\.(webp|png|jpeg)$') then raise exception 'Некорректный аватар'; end if;
 update public.supportos_users set display_name=name,avatar_path=avatar,version=version+1,updated_at=now() where id=subject;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data)
 values(subject,old_row.email,'profile.update',subject::text,
  jsonb_build_object('display_name',old_row.display_name,'avatar',old_row.avatar_path is not null),
  jsonb_build_object('display_name',name,'avatar',avatar is not null));
 return jsonb_build_object('display_name',name,'avatar_path',avatar,'previous_avatar',
  case when old_row.avatar_path is distinct from avatar then old_row.avatar_path end);
end $function$;
revoke all on function public.supportos_update_own_profile(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.supportos_update_own_profile(uuid,jsonb) to service_role;

-- ===== 20261205201321_profile_history_login_ip_source.sql =====
-- Sign-in entries in an employee profile's history carry the device type,
-- and for administrators also the IP address and the page the sign-in came from.
create or replace function public.supportos_staff_profile(subject uuid, viewer uuid, scope jsonb)
returns jsonb language plpgsql stable set search_path to '' as $function$
declare
 mail_scope text:=coalesce(scope->>'mail','none');
 ticket_scope text:=coalesce(scope->>'tickets','none');
 boxes uuid[]; teams text[]; result jsonb:='{}'::jsonb; since timestamptz:=now()-interval '30 days';
begin
 if not exists(select 1 from public.supportos_users where id=subject) then return null; end if;
 if mail_scope in ('all','own') then
  boxes:=case when mail_scope='all' then array(select id from public.supportos_mailboxes)
   else array(select distinct mailbox_id from public.supportos_mailbox_access where user_id=viewer) end;
  result:=result||jsonb_build_object('mail',jsonb_build_object(
   'sent',(select count(*) from public.supportos_mail_senders s where s.sender_id=subject and s.mailbox_id=any(boxes)),
   'sent30',(select count(*) from public.supportos_mail_senders s where s.sender_id=subject and s.mailbox_id=any(boxes) and s.sent_at>=since),
   'open',(select count(*) from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=any(boxes) and t.status='open'),
   'pending',(select count(*) from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=any(boxes) and t.status='pending'),
   'closed',(select count(*) from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=any(boxes) and t.status='closed'),
   'mailboxes',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'address',m.address,'department',d.name,
     'access',exists(select 1 from public.supportos_mailbox_access a where a.mailbox_id=m.id and a.user_id=subject),
     'sent',(select count(*) from public.supportos_mail_senders s where s.sender_id=subject and s.mailbox_id=m.id),
     'assigned',(select count(*) from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=m.id and t.status<>'closed'))
     order by m.address)
    from public.supportos_mailboxes m left join public.supportos_mail_departments d on d.id=m.department_id
    where m.id=any(boxes) and (exists(select 1 from public.supportos_mailbox_access a where a.mailbox_id=m.id and a.user_id=subject)
     or exists(select 1 from public.supportos_mail_senders s where s.sender_id=subject and s.mailbox_id=m.id)
     or exists(select 1 from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=m.id))),'[]'::jsonb)));
 end if;
 if ticket_scope in ('all','teams') then
  teams:=case when ticket_scope='all' then array(select id from public.supportos_ticket_teams)
   else array(select team_id from public.supportos_ticket_team_members where user_id=viewer) end;
  result:=result||jsonb_build_object('tickets',(
   with visible as (select * from public.supportos_tickets k where k.team_id=any(teams) or k.author_id=viewer or k.assignee_id=viewer)
   select jsonb_build_object(
    'created',(select count(*) from visible where author_id=subject),
    'created30',(select count(*) from visible where author_id=subject and created_at>=since),
    'active',(select count(*) from visible where assignee_id=subject and status in ('new','in_progress','need_info')),
    'resolved',(select count(*) from visible where assignee_id=subject and status in ('resolved','closed')),
    'resolved30',(select count(*) from visible where assignee_id=subject and status in ('resolved','closed') and resolved_at>=since),
    'recent',coalesce((select jsonb_agg(r) from (select v.id,v.number,v.title,v.status,v.priority,v.team_id team,v.updated_at,
      case when v.assignee_id=subject then 'assignee' else 'author' end as relation
     from visible v where v.author_id=subject or v.assignee_id=subject order by v.updated_at desc limit 8) r),'[]'::jsonb))));
 end if;
 if coalesce((scope->>'binds')::boolean,false) then
  result:=result||jsonb_build_object('binds',jsonb_build_object(
   'personal',(select count(*) from public.supportos_binds b where b.owner_id=subject and not b.archived),
   'proposals',(select count(*) from public.supportos_bind_proposals p where p.author_id=subject),
   'shared',(select count(*) from public.supportos_bind_shares s where s.owner_id=subject)));
 end if;
 -- One timeline from the sources the viewer may see.
 result:=result||jsonb_build_object('activity',coalesce((select jsonb_agg(e order by e.at desc) from (
  select * from (
   select 'ticket' kind, ev.created_at at, ev.kind action, jsonb_build_object('id',k.id,'number',k.number,'title',k.title,'status',ev.data->>'status') detail
    from public.supportos_ticket_events ev join public.supportos_tickets k on k.id=ev.ticket_id
    where ticket_scope in ('all','teams') and ev.actor_id=subject and (k.team_id=any(teams) or k.author_id=viewer or k.assignee_id=viewer)
    order by ev.created_at desc limit 40) a
  union all select * from (
   select 'mail', t.updated_at, t.status, jsonb_build_object('mailbox',m.address)
    from public.supportos_mail_threads t join public.supportos_mailboxes m on m.id=t.mailbox_id
    where mail_scope in ('all','own') and t.updated_by=subject and t.mailbox_id=any(boxes) and t.updated_at is not null
    order by t.updated_at desc limit 40) b
  union all select * from (
   select 'access', x.created_at, x.action, jsonb_build_object('actor',coalesce(nullif(au.display_name,''),x.actor_label),
     'target',coalesce(nullif(tu.display_name,''),tu.email,x.target_id),'self',x.target_id=subject::text)
    from public.supportos_access_audit x
    left join public.supportos_users au on au.id=x.actor_id
    left join public.supportos_users tu on tu.id::text=x.target_id
    where coalesce((scope->>'audit')::boolean,false) and (x.actor_id=subject or x.target_id=subject::text) and x.action not like 'bind.%'
    order by x.created_at desc limit 40) c
  union all select * from (
   select 'login', l.created_at, l.event_type,
     jsonb_build_object('browser',l.browser,'os',l.os,'device',l.device)
     -- The address and the page of a sign-in are for administrators only.
     ||case when coalesce((scope->>'audit')::boolean,false)
       then jsonb_strip_nulls(jsonb_build_object('ip',host(l.ip),'source',l.source)) else '{}'::jsonb end
    from public.supportos_login_events l
    where coalesce((scope->>'logins')::boolean,false) and l.user_id=subject
    order by l.created_at desc limit 20) d
  order by 2 desc limit 60) e),'[]'::jsonb));
 return result;
end $function$;
revoke all on function public.supportos_staff_profile(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.supportos_staff_profile(uuid,uuid,jsonb) to service_role;

-- ===== 20261205210655_ticket_sla_and_attachments.sql =====
-- SLA for tickets: each priority has a time for the team's first reaction and
-- for the resolution. The clock runs around the clock and stops while the team
-- waits for the author ("need_info"); the pause is added to the resolve deadline.
alter table public.supportos_tickets
  add column if not exists first_response_at timestamptz,
  add column if not exists response_due_at timestamptz,
  add column if not exists resolve_due_at timestamptz,
  add column if not exists sla_paused_at timestamptz;

-- Existing open tickets get deadlines from the same table the server uses
-- (shared/ticket-types.js: ticketSla), counted from their creation.
update public.supportos_tickets t
set response_due_at = t.created_at + make_interval(mins => s.response),
    resolve_due_at = t.created_at + make_interval(mins => s.resolve),
    sla_paused_at = case when t.status = 'need_info' then now() end
from (values ('normal', 240, 1440), ('high', 60, 480), ('urgent', 15, 120)) as s(priority, response, resolve)
where s.priority = t.priority and t.response_due_at is null;

-- A ticket that someone already took or answered has had its first reaction.
update public.supportos_tickets t
set first_response_at = coalesce(
  (select min(e.created_at) from public.supportos_ticket_events e
   where e.ticket_id = t.id and e.kind <> 'created' and e.actor_id is distinct from t.author_id),
  case when t.assignee_id is not null or t.status <> 'new' then t.updated_at end)
where t.first_response_at is null;

create index if not exists supportos_tickets_resolve_due_idx
  on public.supportos_tickets (resolve_due_at) where status in ('new', 'in_progress', 'need_info');

-- Files attached to a ticket. They live in the private "ticket-attachments"
-- bucket under <ticket id>/<attachment id>; browsers get a short signed link
-- from the server after the ticket access check.
create table if not exists public.supportos_ticket_attachments (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.supportos_tickets(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  mime text not null check (char_length(mime) between 3 and 120),
  size integer not null check (size between 1 and 2621440),
  path text not null unique check (path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$'),
  uploaded_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists supportos_ticket_attachments_ticket_idx on public.supportos_ticket_attachments (ticket_id, created_at);
create index if not exists supportos_ticket_attachments_uploaded_by_idx on public.supportos_ticket_attachments (uploaded_by);

alter table public.supportos_ticket_attachments enable row level security;
revoke all on public.supportos_ticket_attachments from public, anon, authenticated, service_role;
grant select, insert on public.supportos_ticket_attachments to service_role;

alter table public.supportos_ticket_events drop constraint if exists supportos_ticket_events_kind_check;
alter table public.supportos_ticket_events add constraint supportos_ticket_events_kind_check
  check (kind in ('created', 'status', 'assignee', 'priority', 'comment', 'attachment'));

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets(id, name, public, file_size_limit)
    values ('ticket-attachments', 'ticket-attachments', false, 2621440)
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;
  end if;
end $$;

-- ===== 20261205212332_login_report.sql =====
-- Sign-ins of all staff in one report for administrators: who, when, the
-- device, the IP address and the page the sign-in came from.
create or replace function public.supportos_login_report(actor uuid, actor_session uuid, subject uuid default null, before_id bigint default null)
returns jsonb language plpgsql set search_path to '' as $function$
declare ctx jsonb; result jsonb; cursor text;
begin
  if (public.supportos_tg_login_state(actor,actor_session)->>'status') is distinct from 'approved' then
    return jsonb_build_object('error','invalid_session');
  end if;
  ctx:=public.supportos_rbac_context(actor);
  if (ctx->>'status') is distinct from 'active' or not coalesce(ctx->'permissions' ? 'users.manage',false) then
    return jsonb_build_object('error','forbidden');
  end if;
  if before_id is not null and before_id<=0 then return jsonb_build_object('error','invalid_cursor'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id::text,'user_id',e.user_id,
    'name',coalesce(nullif(u.display_name,''),split_part(u.email,'@',1)),'email',u.email,
    'event_type',e.event_type,'created_at',e.created_at,'browser',e.browser,'os',e.os,
    'ip',host(e.ip),'device',e.device,'source',e.source) order by e.id desc),'[]'::jsonb) into result
  from (select * from public.supportos_login_events
        where (subject is null or user_id=subject) and (before_id is null or id<before_id)
        order by id desc limit 50) e
  left join public.supportos_users u on u.id=e.user_id;
  if jsonb_array_length(result)=50 and exists(select 1 from public.supportos_login_events
    where (subject is null or user_id=subject) and id<(result->49->>'id')::bigint) then cursor:=result->49->>'id'; end if;
  return jsonb_build_object('events',result,'nextCursor',cursor);
end $function$;
revoke all on function public.supportos_login_report(uuid,uuid,uuid,bigint) from public, anon, authenticated;
grant execute on function public.supportos_login_report(uuid,uuid,uuid,bigint) to service_role;

-- ===== 20261205220000_role_hierarchy.sql =====
-- Role hierarchy: Support < Shift < QC < Admin < Creator. Staff manage only
-- people whose highest role is below their own, assign only roles below their
-- own and edit only roles below their own. Creator keeps full access.
alter table public.supportos_roles add column if not exists level smallint not null default 0
 check (level between 0 and 100);
update public.supportos_roles set level=case id when 'support' then 10 when 'shift' then 20
 when 'qc' then 30 when 'admin' then 40 when 'creator' then 100 else level end
 where id in ('support','shift','qc','admin','creator');

-- The highest level among a person's roles; 0 without roles.
create or replace function supportos_private.role_level(subject uuid)
returns integer language sql stable set search_path to '' as $function$
 select coalesce(max(r.level),0)::integer from public.supportos_user_roles ur
  join public.supportos_roles r on r.id=ur.role_id where ur.user_id=subject
$function$;
revoke all on function supportos_private.role_level(uuid) from public, anon, authenticated;

create or replace function supportos_private.critical_allowed(actor uuid, sid uuid, operation text, target text)
returns boolean language plpgsql set search_path to '' as $function$
declare ctx jsonb; state jsonb;
begin
 state:=public.supportos_mfa_session_state(actor,sid);
 if state->>'status' is distinct from 'approved' then return false; end if;
 if operation not in ('user.password','user.delete','user.mfa.reset','user.sessions.revoke','user.create','user.update','role.save','role.delete') and state->>'mfaEnabled' is distinct from 'true' then return false; end if;
 ctx:=public.supportos_rbac_context(actor);
 if ctx->>'status' is distinct from 'active' then return false; end if;
 if operation='sessions.revoke_others' then return target=actor::text and (ctx->'permissions') ? 'work';
 elsif operation in ('user.update','user.password','user.delete','user.mfa.reset','user.sessions.revoke') then
  if exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator') then
   return (ctx->'permissions') ? 'users.manage'
    and exists(select 1 from public.supportos_users where id::text=target)
    and (target<>actor::text or operation='user.update');
  end if;
  -- Everyone else manages only staff whose highest role is below their own.
  return (ctx->'permissions') ? 'users.manage' and target<>actor::text
   and exists(select 1 from public.supportos_users where id::text=target)
   and supportos_private.role_level(target::uuid)<supportos_private.role_level(actor);
 elsif operation='user.create' then return (ctx->'permissions') ? 'users.manage';
 elsif operation in ('role.save','role.delete') then
  return (ctx->'permissions') ? 'roles.manage' and target ~ '^[a-z][a-z0-9_]{1,39}$' and target<>'creator'
   and not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=target)
   and (exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator')
    or coalesce((select level from public.supportos_roles where id=target),0)<supportos_private.role_level(actor));
 end if;
 return false;
end $function$;

create or replace function public.supportos_rbac_change(actor uuid, operation text, payload jsonb)
returns jsonb language plpgsql set search_path to '' as $function$
declare ctx jsonb; owner boolean; old_data jsonb; new_data jsonb; target uuid; role_key text; selected jsonb;
 target_status text; expected integer; grants jsonb; denies jsonb; new_level integer;
begin
 -- Serialize access changes and re-check actor after obtaining the lock.
 perform pg_advisory_xact_lock(71532841);
 ctx:=public.supportos_rbac_context(actor);
 if ctx is null or ctx->>'status'<>'active' then raise exception using errcode='42501',message='Нет доступа'; end if;
 select exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator') into owner;
 if operation='user.update' then
  if not (ctx->'permissions') ? 'users.manage' then raise exception using errcode='42501',message='Нет права управления пользователями'; end if;
  target:=(payload->>'id')::uuid; expected:=(payload->>'version')::integer;
  if target=actor and not owner then raise exception using errcode='42501',message='Свою роль и статус изменить нельзя'; end if;
  old_data:=public.supportos_rbac_context(target);
  if old_data is null then raise exception 'Пользователь не найден'; end if;
  if expected is null or (old_data->>'version')::integer<>expected then raise exception using errcode='40001',message='Данные изменились. Обновите список'; end if;
  if not owner and supportos_private.role_level(target)>=supportos_private.role_level(actor) then raise exception using errcode='42501',message='Можно изменять только сотрудников с ролью ниже вашей'; end if;
  selected:=payload->'roles'; target_status:=payload->>'status';
  if jsonb_typeof(selected) is distinct from 'array' or target_status is null or target_status not in ('active','disabled','pending') then raise exception 'Некорректные роли или статус'; end if;
  if jsonb_array_length(selected)>30 or (target_status='active' and jsonb_array_length(selected)=0) then raise exception 'Активному аккаунту нужна роль'; end if;
  if exists(select 1 from jsonb_array_elements(selected) x where jsonb_typeof(x)<>'string') or
   exists(select 1 from jsonb_array_elements_text(selected) x where not exists(select 1 from public.supportos_roles r where r.id=x.value)) then raise exception 'Неизвестная роль'; end if;
  if not owner and (selected ? 'creator' or exists(select 1 from public.supportos_roles r
   where selected ? r.id and r.level>=supportos_private.role_level(actor))) then raise exception using errcode='42501',message='Можно выдавать только роли ниже вашей'; end if;
  if not owner and exists(select 1 from public.supportos_role_permissions rp
   where selected ? rp.role_id and not (ctx->'permissions') ? rp.permission_id) then raise exception using errcode='42501',message='Нельзя выдать права выше собственных'; end if;
  -- A Creator editing themselves keeps the Creator role and an active account, so the team never loses its last Creator.
  if target=actor and (not selected ? 'creator' or target_status<>'active') then raise exception using errcode='42501',message='Нельзя снять с себя роль Creator или отключить свой аккаунт'; end if;
  if jsonb_typeof(payload->'display_name') is distinct from 'string' or length(payload->>'display_name')>120 then raise exception 'Некорректное имя'; end if;
  -- Individual permissions are optional: without "overrides" they stay as they are.
  if payload ? 'overrides' then
   grants:=payload->'overrides'->'grant'; denies:=payload->'overrides'->'deny';
   if jsonb_typeof(payload->'overrides') is distinct from 'object' or jsonb_typeof(grants) is distinct from 'array' or jsonb_typeof(denies) is distinct from 'array'
    or jsonb_array_length(grants)+jsonb_array_length(denies)>60 then raise exception 'Некорректные индивидуальные права'; end if;
   if exists(select 1 from jsonb_array_elements(grants||denies) x where jsonb_typeof(x)<>'string')
    or exists(select 1 from jsonb_array_elements_text(grants||denies) x where not exists(select 1 from public.supportos_permissions p where p.id=x.value))
   then raise exception 'Неизвестное разрешение'; end if;
   if exists(select 1 from jsonb_array_elements_text(grants) x where denies ? x.value) then raise exception 'Разрешение нельзя одновременно выдать и запретить'; end if;
   if exists(select 1 from public.supportos_permissions where grants ? id and creator_only) then raise exception using errcode='42501',message='Технические права доступны только роли Creator'; end if;
   if not owner and exists(select 1 from jsonb_array_elements_text(grants||denies) x where not (ctx->'permissions') ? x.value) then raise exception using errcode='42501',message='Нельзя выдать права выше собственных'; end if;
  end if;
  update public.supportos_users set status=target_status,display_name=payload->>'display_name',version=version+1,updated_at=now() where id=target;
  delete from public.supportos_user_roles where user_id=target and not selected ? role_id;
  insert into public.supportos_user_roles(user_id,role_id,assigned_by) select target,value,actor from jsonb_array_elements_text(selected) on conflict do nothing;
  if payload ? 'overrides' then
   delete from public.supportos_user_permissions p where p.user_id=target
    and not ((p.effect='grant' and grants ? p.permission_id) or (p.effect='deny' and denies ? p.permission_id));
   insert into public.supportos_user_permissions(user_id,permission_id,effect,granted_by)
    select target,x.value,'grant',actor from jsonb_array_elements_text(grants) x
    union all select target,x.value,'deny',actor from jsonb_array_elements_text(denies) x
   on conflict (user_id,permission_id) do update set effect=excluded.effect,granted_by=excluded.granted_by,created_at=now()
    where supportos_user_permissions.effect<>excluded.effect;
  end if;
  new_data:=public.supportos_rbac_context(target);
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data) values(actor,(select email from public.supportos_users where id=actor),operation,target::text,old_data,new_data);
  return new_data;
 elsif operation in ('role.save','role.delete') then
  if not (ctx->'permissions') ? 'roles.manage' then raise exception using errcode='42501',message='Нет права управления ролями'; end if;
  role_key:=payload->>'id';
  if role_key is null or role_key !~ '^[a-z][a-z0-9_]{1,39}$' or role_key='creator' then raise exception using errcode='42501',message='Некорректная или защищённая роль'; end if;
  if exists(select 1 from public.supportos_user_roles where user_id=actor and role_id=role_key) then raise exception using errcode='42501',message='Нельзя менять собственную роль'; end if;
  select to_jsonb(r)||jsonb_build_object('permissions',coalesce((select jsonb_agg(permission_id order by permission_id) from public.supportos_role_permissions where role_id=role_key),'[]'::jsonb)) into old_data from public.supportos_roles r where id=role_key;
  expected:=(payload->>'version')::integer;
  if (old_data is not null and (expected is null or expected<>(old_data->>'version')::integer)) or (old_data is null and coalesce(expected,0)<>0) then raise exception using errcode='40001',message='Роль изменена. Обновите список'; end if;
  if not owner and exists(select 1 from public.supportos_role_permissions where role_id=role_key and not (ctx->'permissions') ? permission_id) then raise exception using errcode='42501',message='Роль содержит более высокие права'; end if;
  if not owner and coalesce((old_data->>'level')::integer,0)>=supportos_private.role_level(actor) then raise exception using errcode='42501',message='Можно менять только роли ниже вашей'; end if;
  if operation='role.delete' then
   if old_data is null or (old_data->>'is_system')::boolean or exists(select 1 from public.supportos_user_roles where role_id=role_key) then raise exception 'Удалить можно только неиспользуемую пользовательскую роль'; end if;
   delete from public.supportos_roles where id=role_key; new_data:=null;
  else
   selected:=payload->'permissions';
   if jsonb_typeof(selected) is distinct from 'array' or jsonb_array_length(selected)>50 then raise exception 'Некорректные разрешения'; end if;
   if exists(select 1 from jsonb_array_elements(selected) x where jsonb_typeof(x)<>'string') or exists(select 1 from jsonb_array_elements_text(selected) x where not exists(select 1 from public.supportos_permissions p where p.id=x.value)) then raise exception 'Неизвестное разрешение'; end if;
   if exists(select 1 from public.supportos_permissions where selected ? id and creator_only) then raise exception using errcode='42501',message='Технические права доступны только роли Creator'; end if;
   if not owner and exists(select 1 from jsonb_array_elements_text(selected) x where not (ctx->'permissions') ? x.value) then raise exception using errcode='42501',message='Нельзя выдать права выше собственных'; end if;
   if jsonb_typeof(payload->'name') is distinct from 'string' or length(trim(payload->>'name')) not between 1 and 80 or length(coalesce(payload->>'description',''))>500 then raise exception 'Некорректное название роли'; end if;
   -- The level places the role in the hierarchy; only Creator holds 100.
   new_level:=coalesce((payload->>'level')::integer,(old_data->>'level')::integer,0);
   if new_level not between 0 and 99 or (not owner and new_level>=supportos_private.role_level(actor)) then raise exception using errcode='42501',message='Уровень роли должен быть ниже вашего'; end if;
   insert into public.supportos_roles(id,name,description,level) values(role_key,trim(payload->>'name'),coalesce(payload->>'description',''),new_level)
   on conflict(id) do update set name=excluded.name,description=excluded.description,level=excluded.level,version=supportos_roles.version+1,updated_at=now();
   delete from public.supportos_role_permissions where role_id=role_key and not selected ? permission_id;
   insert into public.supportos_role_permissions(role_id,permission_id) select role_key,value from jsonb_array_elements_text(selected) on conflict do nothing;
   select to_jsonb(r)||jsonb_build_object('permissions',selected) into new_data from public.supportos_roles r where id=role_key;
  end if;
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data) values(actor,(select email from public.supportos_users where id=actor),operation,role_key,old_data,new_data);
  return jsonb_build_object('ok',true);
 end if;
 raise exception 'Неизвестная операция';
end $function$;

-- New accounts get only roles below the creator of the account.
create or replace function public.supportos_prepare_account_action(actor uuid, sid uuid, operation text, payload jsonb, request_id uuid, ip_digest text, agent text)
 returns jsonb language plpgsql set search_path to '' as $function$
declare target_id text; device jsonb; permit_digest text; result jsonb;
begin
 perform pg_advisory_xact_lock(71532841);
 if operation not in ('user.password','user.delete','user.mfa.reset','user.sessions.revoke','user.create','user.update','role.save','role.delete') or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>8192 then return jsonb_build_object('error','invalid'); end if;
 target_id:=supportos_private.critical_target(actor,operation,payload);
 if target_id is null or not coalesce(supportos_private.critical_allowed(actor,sid,operation,target_id),false) then return jsonb_build_object('error','forbidden'); end if;
 if operation='user.create' then
  if jsonb_typeof(payload->'roles') is distinct from 'array' or jsonb_array_length(payload->'roles') not between 1 and 30 then return jsonb_build_object('error','invalid'); end if;
  if exists(select 1 from jsonb_array_elements(payload->'roles') x where jsonb_typeof(x)<>'string')
   or exists(select 1 from jsonb_array_elements_text(payload->'roles') x where not exists(select 1 from public.supportos_roles r where r.id=x.value)) then return jsonb_build_object('error','invalid'); end if;
  if not exists(select 1 from public.supportos_user_roles where user_id=actor and role_id='creator')
   and (payload->'roles' ? 'creator'
    or exists(select 1 from public.supportos_roles r where payload->'roles' ? r.id and r.level>=supportos_private.role_level(actor))
    or exists(select 1 from public.supportos_role_permissions rp
    where payload->'roles' ? rp.role_id and not (public.supportos_rbac_context(actor)->'permissions') ? rp.permission_id))
  then return jsonb_build_object('error','forbidden'); end if;
 end if;
 device:=supportos_private.security_device(left(agent,512));
 permit_digest:=encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex');
 insert into public.supportos_telegram_critical_requests(id,actor_id,session_id,action,target,payload_hash,challenge_hash,permit_hash,ip_hash,browser,os,status)
 values(request_id,actor,sid,operation,target_id,encode(sha256(convert_to(payload::text,'UTF8')),'hex'),encode(sha256(convert_to(request_id::text,'UTF8')),'hex'),permit_digest,ip_digest,device->>'browser',device->>'os','approved');
 result:=public.supportos_critical_execute(actor,sid,operation,payload,request_id,permit_digest);
 if result ? 'error' then return result; end if;
 return jsonb_build_object('ok',true,'result',result);
exception when serialization_failure then return jsonb_build_object('error','conflict');
 when insufficient_privilege then return jsonb_build_object('error','forbidden');
 when raise_exception or invalid_text_representation or check_violation then return jsonb_build_object('error','invalid');
end $function$;

-- ===== 20261206064721_mail_folder_order.sql =====
-- Team-wide order of the Gmail folders in the mail sidebar (Inbox, Starred, Sent…).
-- Whoever has 'mail.folders.manage' (admin, Creator or a personal grant) changes it;
-- everyone sees the same order.
create table public.supportos_mail_team_settings (
  singleton boolean primary key default true check (singleton),
  folder_order text[] not null default '{}'::text[]
    check (cardinality(folder_order) <= 32),
  updated_by uuid references public.supportos_users(id) on delete set null,
  updated_at timestamptz not null default now()
);
comment on table public.supportos_mail_team_settings is 'Mail settings shared by the whole team; folder_order lists Gmail system folder ids top to bottom.';
insert into public.supportos_mail_team_settings default values;
create index supportos_mail_team_settings_updated_by_idx on public.supportos_mail_team_settings(updated_by);
alter table public.supportos_mail_team_settings enable row level security;
revoke all on public.supportos_mail_team_settings from public, anon, authenticated, service_role;
grant select, update on public.supportos_mail_team_settings to service_role;


-- ===== 20261206120000_unified_teams.sql =====
-- One team directory for the whole of SupportOS. A team is the same group of
-- people in tickets, in chats (a linked Chatwoot team) and in mail (mailboxes
-- given to the team). Members are added by hand, and a team can also take in
-- everyone with one role.
alter table public.supportos_ticket_teams rename to supportos_teams;
alter table public.supportos_ticket_team_members rename to supportos_team_members;
alter table public.supportos_teams rename constraint supportos_ticket_teams_pkey to supportos_teams_pkey;
alter table public.supportos_teams rename constraint supportos_ticket_teams_id_check to supportos_teams_id_check;
alter table public.supportos_teams rename constraint supportos_ticket_teams_name_check to supportos_teams_name_check;
alter table public.supportos_team_members rename constraint supportos_ticket_team_members_pkey to supportos_team_members_pkey;
alter table public.supportos_team_members rename constraint supportos_ticket_team_members_team_id_fkey to supportos_team_members_team_id_fkey;
alter table public.supportos_team_members rename constraint supportos_ticket_team_members_user_id_fkey to supportos_team_members_user_id_fkey;
alter table public.supportos_team_members rename constraint supportos_ticket_team_members_added_by_fkey to supportos_team_members_added_by_fkey;
alter index public.supportos_ticket_team_members_user_idx rename to supportos_team_members_user_idx;
alter index public.supportos_ticket_team_members_added_by_idx rename to supportos_team_members_added_by_idx;

alter table public.supportos_teams
  add column description text not null default '' check (char_length(description) <= 400),
  add column role_id text references public.supportos_roles(id) on delete set null,
  add column chatwoot_team_id bigint unique check (chatwoot_team_id > 0),
  add column created_by uuid references public.supportos_users(id) on delete set null,
  add column updated_at timestamptz not null default now();
create unique index supportos_teams_name_idx on public.supportos_teams (lower(btrim(name)));
create index supportos_teams_role_idx on public.supportos_teams (role_id);
create index supportos_teams_created_by_idx on public.supportos_teams (created_by);

-- Everyone in a team: added by hand, or active and holding the team's role.
create view public.supportos_team_membership with (security_invoker = true) as
  select m.team_id, m.user_id, 'manual'::text as source
  from public.supportos_team_members m
  union
  select t.id, r.user_id, 'role'::text
  from public.supportos_teams t
  join public.supportos_user_roles r on r.role_id = t.role_id
  join public.supportos_users u on u.id = r.user_id and u.status = 'active';

-- Mail access groups become teams. A group with the same name as a team joins it.
with mt as (
  select g.id as group_id,
    coalesce((select t.id from public.supportos_teams t where lower(btrim(t.name)) = lower(btrim(g.name))),
      'g' || replace(g.id::text, '-', '')) as team_id,
    g.name, g.created_by, g.created_at
  from public.supportos_mail_groups g
)
insert into public.supportos_teams (id, name, created_by, created_at)
  select team_id, name, created_by, created_at from mt
  on conflict (id) do nothing;
with mt as (
  select g.id as group_id,
    coalesce((select t.id from public.supportos_teams t where lower(btrim(t.name)) = lower(btrim(g.name))),
      'g' || replace(g.id::text, '-', '')) as team_id,
    g.name, g.created_by, g.created_at
  from public.supportos_mail_groups g
)
insert into public.supportos_team_members (team_id, user_id, added_by, created_at)
  select mt.team_id, gm.user_id, gm.added_by, gm.created_at
  from public.supportos_mail_group_members gm join mt on mt.group_id = gm.group_id
  on conflict do nothing;

create table public.supportos_mailbox_team_access (
  mailbox_id uuid not null references public.supportos_mailboxes(id) on delete cascade,
  team_id text not null references public.supportos_teams(id) on delete cascade,
  granted_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (mailbox_id, team_id)
);
create index supportos_mailbox_team_access_team_idx on public.supportos_mailbox_team_access (team_id, mailbox_id);
create index supportos_mailbox_team_access_granted_by_idx on public.supportos_mailbox_team_access (granted_by);
with mt as (
  select g.id as group_id,
    coalesce((select t.id from public.supportos_teams t where lower(btrim(t.name)) = lower(btrim(g.name))),
      'g' || replace(g.id::text, '-', '')) as team_id,
    g.name, g.created_by, g.created_at
  from public.supportos_mail_groups g
)
insert into public.supportos_mailbox_team_access (mailbox_id, team_id, granted_by, created_at)
  select a.mailbox_id, mt.team_id, a.granted_by, a.created_at
  from public.supportos_mailbox_group_access a join mt on mt.group_id = a.group_id
  on conflict do nothing;

-- Who can open a mailbox: direct access, or a team's access minus exclusions.
-- A direct grant always wins over an exclusion.
drop view public.supportos_mailbox_access;
create view public.supportos_mailbox_access with (security_invoker = true) as
  select m.mailbox_id, m.user_id, null::text as team_id
  from public.supportos_mailbox_members m
  union all
  select a.mailbox_id, tm.user_id, a.team_id
  from public.supportos_mailbox_team_access a
  join public.supportos_team_membership tm on tm.team_id = a.team_id
  where not exists (
    select 1 from public.supportos_mailbox_exclusions e
    where e.mailbox_id = a.mailbox_id and e.user_id = tm.user_id
  );

drop table public.supportos_mailbox_group_access, public.supportos_mail_group_members, public.supportos_mail_groups;

alter table public.supportos_mailbox_team_access enable row level security;
revoke all on public.supportos_mailbox_team_access, public.supportos_team_membership, public.supportos_mailbox_access
  from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_mailbox_team_access to service_role;
grant select on public.supportos_team_membership, public.supportos_mailbox_access to service_role;

-- The staff profile reads ticket teams from the shared directory.
create or replace function public.supportos_staff_profile(subject uuid, viewer uuid, scope jsonb)
returns jsonb language plpgsql stable set search_path to '' as $function$
declare
 mail_scope text:=coalesce(scope->>'mail','none');
 ticket_scope text:=coalesce(scope->>'tickets','none');
 boxes uuid[]; teams text[]; result jsonb:='{}'::jsonb; since timestamptz:=now()-interval '30 days';
begin
 if not exists(select 1 from public.supportos_users where id=subject) then return null; end if;
 if mail_scope in ('all','own') then
  boxes:=case when mail_scope='all' then array(select id from public.supportos_mailboxes)
   else array(select distinct mailbox_id from public.supportos_mailbox_access where user_id=viewer) end;
  result:=result||jsonb_build_object('mail',jsonb_build_object(
   'sent',(select count(*) from public.supportos_mail_senders s where s.sender_id=subject and s.mailbox_id=any(boxes)),
   'sent30',(select count(*) from public.supportos_mail_senders s where s.sender_id=subject and s.mailbox_id=any(boxes) and s.sent_at>=since),
   'open',(select count(*) from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=any(boxes) and t.status='open'),
   'pending',(select count(*) from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=any(boxes) and t.status='pending'),
   'closed',(select count(*) from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=any(boxes) and t.status='closed'),
   'mailboxes',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'address',m.address,'department',d.name,
     'access',exists(select 1 from public.supportos_mailbox_access a where a.mailbox_id=m.id and a.user_id=subject),
     'sent',(select count(*) from public.supportos_mail_senders s where s.sender_id=subject and s.mailbox_id=m.id),
     'assigned',(select count(*) from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=m.id and t.status<>'closed'))
     order by m.address)
    from public.supportos_mailboxes m left join public.supportos_mail_departments d on d.id=m.department_id
    where m.id=any(boxes) and (exists(select 1 from public.supportos_mailbox_access a where a.mailbox_id=m.id and a.user_id=subject)
     or exists(select 1 from public.supportos_mail_senders s where s.sender_id=subject and s.mailbox_id=m.id)
     or exists(select 1 from public.supportos_mail_threads t where t.assignee_id=subject and t.mailbox_id=m.id))),'[]'::jsonb)));
 end if;
 if ticket_scope in ('all','teams') then
  teams:=case when ticket_scope='all' then array(select id from public.supportos_teams)
   else array(select team_id from public.supportos_team_membership where user_id=viewer) end;
  result:=result||jsonb_build_object('tickets',(
   with visible as (select * from public.supportos_tickets k where k.team_id=any(teams) or k.author_id=viewer or k.assignee_id=viewer)
   select jsonb_build_object(
    'created',(select count(*) from visible where author_id=subject),
    'created30',(select count(*) from visible where author_id=subject and created_at>=since),
    'active',(select count(*) from visible where assignee_id=subject and status in ('new','in_progress','need_info')),
    'resolved',(select count(*) from visible where assignee_id=subject and status in ('resolved','closed')),
    'resolved30',(select count(*) from visible where assignee_id=subject and status in ('resolved','closed') and resolved_at>=since),
    'recent',coalesce((select jsonb_agg(r) from (select v.id,v.number,v.title,v.status,v.priority,v.team_id team,v.updated_at,
      case when v.assignee_id=subject then 'assignee' else 'author' end as relation
     from visible v where v.author_id=subject or v.assignee_id=subject order by v.updated_at desc limit 8) r),'[]'::jsonb))));
 end if;
 if coalesce((scope->>'binds')::boolean,false) then
  result:=result||jsonb_build_object('binds',jsonb_build_object(
   'personal',(select count(*) from public.supportos_binds b where b.owner_id=subject and not b.archived),
   'proposals',(select count(*) from public.supportos_bind_proposals p where p.author_id=subject),
   'shared',(select count(*) from public.supportos_bind_shares s where s.owner_id=subject)));
 end if;
 -- One timeline from the sources the viewer may see.
 result:=result||jsonb_build_object('activity',coalesce((select jsonb_agg(e order by e.at desc) from (
  select * from (
   select 'ticket' kind, ev.created_at at, ev.kind action, jsonb_build_object('id',k.id,'number',k.number,'title',k.title,'status',ev.data->>'status') detail
    from public.supportos_ticket_events ev join public.supportos_tickets k on k.id=ev.ticket_id
    where ticket_scope in ('all','teams') and ev.actor_id=subject and (k.team_id=any(teams) or k.author_id=viewer or k.assignee_id=viewer)
    order by ev.created_at desc limit 40) a
  union all select * from (
   select 'mail', t.updated_at, t.status, jsonb_build_object('mailbox',m.address)
    from public.supportos_mail_threads t join public.supportos_mailboxes m on m.id=t.mailbox_id
    where mail_scope in ('all','own') and t.updated_by=subject and t.mailbox_id=any(boxes) and t.updated_at is not null
    order by t.updated_at desc limit 40) b
  union all select * from (
   select 'access', x.created_at, x.action, jsonb_build_object('actor',coalesce(nullif(au.display_name,''),x.actor_label),
     'target',coalesce(nullif(tu.display_name,''),tu.email,x.target_id),'self',x.target_id=subject::text)
    from public.supportos_access_audit x
    left join public.supportos_users au on au.id=x.actor_id
    left join public.supportos_users tu on tu.id::text=x.target_id
    where coalesce((scope->>'audit')::boolean,false) and (x.actor_id=subject or x.target_id=subject::text) and x.action not like 'bind.%'
    order by x.created_at desc limit 40) c
  union all select * from (
   select 'login', l.created_at, l.event_type,
     jsonb_build_object('browser',l.browser,'os',l.os,'device',l.device)
     -- The address and the page of a sign-in are for administrators only.
     ||case when coalesce((scope->>'audit')::boolean,false)
       then jsonb_strip_nulls(jsonb_build_object('ip',host(l.ip),'source',l.source)) else '{}'::jsonb end
    from public.supportos_login_events l
    where coalesce((scope->>'logins')::boolean,false) and l.user_id=subject
    order by l.created_at desc limit 20) d
  order by 2 desc limit 60) e),'[]'::jsonb));
 return result;
end $function$;
revoke all on function public.supportos_staff_profile(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.supportos_staff_profile(uuid,uuid,jsonb) to service_role;

-- ===== 20261206180000_permission_names_ru.sql =====
-- Russian names for permissions that were still shown in English in "Роли и доступы".
update public.supportos_permissions set name = 'Проверка ответов ИИ' where id = 'ai.playground';
update public.supportos_permissions set name = 'Тесты ИИ' where id = 'ai.tests';
update public.supportos_permissions set name = 'Правила ответов ИИ' where id = 'ai.rules';
update public.supportos_permissions set name = 'Использование помощника ответа' where id = 'composer.use';
update public.supportos_permissions set name = 'Публикация материалов ИИ' where id = 'ai.publish';
update public.supportos_permissions set name = 'Общие инструкции ИИ' where id = 'ai.train';

-- ===== 20261207110000_ticket_delete.sql =====
-- Deleting a ticket for good. Roles admin and creator get the new permission
-- "tickets.delete"; it can also be granted or denied per employee like any other.
-- The ticket's history (supportos_ticket_events) and file records
-- (supportos_ticket_attachments) go with it through "on delete cascade";
-- the server removes the files from storage with the paths this function returns.
-- Chats and letters keep no link to a ticket, so nothing else points at it.

insert into public.supportos_permissions(id,name,description,creator_only) values
 ('tickets.delete','Удаление тикетов','Безвозвратное удаление тикета вместе с историей и файлами',false)
on conflict(id) do update set name=excluded.name, description=excluded.description;

insert into public.supportos_role_permissions(role_id,permission_id)
select r.id,'tickets.delete' from public.supportos_roles r where r.id in ('admin','creator')
on conflict do nothing;

create or replace function public.supportos_delete_ticket(p_actor uuid, p_ticket uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  t public.supportos_tickets;
  paths text[];
begin
  if not exists(select 1 from public.supportos_users u
    where u.id=p_actor and u.status='active'
      and exists(select 1 from supportos_private.effective_permissions(u.id) e where e='tickets.delete')) then
    raise exception using errcode='42501', message='Удалять тикеты может администратор.';
  end if;
  select * into t from public.supportos_tickets where id=p_ticket for update;
  if not found then return null; end if;
  select coalesce(array_agg(a.path order by a.created_at),'{}') into paths
    from public.supportos_ticket_attachments a where a.ticket_id=t.id;
  -- What was deleted stays readable in the admin audit log.
  insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data)
  values(p_actor,coalesce((select email from public.supportos_users where id=p_actor),''),'ticket.delete',t.id::text,
    jsonb_build_object('name','T-'||t.number||': '||t.title,'number',t.number,'title',t.title,'type',t.type,
      'team',t.team_id,'status',t.status,'priority',t.priority,'player',t.player,'source_kind',t.source_kind,
      'author_id',t.author_id,'assignee_id',t.assignee_id,'created_at',t.created_at,
      'attachments',coalesce(array_length(paths,1),0)));
  delete from public.supportos_tickets where id=t.id;
  return jsonb_build_object('number',t.number,'paths',to_jsonb(paths));
end $$;

revoke all on function public.supportos_delete_ticket(uuid,uuid) from public, anon, authenticated;
grant execute on function public.supportos_delete_ticket(uuid,uuid) to service_role;

-- ===== 20261207120000_role_level_service_grant.sql =====
-- Fix: saving staff roles and editing roles failed with "Нет права изменять эти доступы".
-- 20261205220000_role_hierarchy revoked role_level() from everyone but never granted it
-- to service_role, which the server uses. Postgres checks EXECUTE on every function
-- mentioned in a statement, so supportos_rbac_change() hit insufficient_privilege even
-- for Creator, and supportos_prepare_account_action() reported it as "forbidden".
grant execute on function supportos_private.role_level(uuid) to service_role;

-- ===== 20261207130000_team_roles_and_ticket_catalog.sql =====
-- 1. Roles KYC, Risk and VIP: for now they only open tickets. Each role is
--    linked to its team, so giving someone the role puts them on the team.
-- 2. A team joins chats only when it is switched on and its role allows chats.
-- 3. Ticket types (with their list fields) and macros move from the code into
--    directories edited in the admin panel.
-- Safe to run again.

insert into public.supportos_roles (id, name, description, is_system, level) values
  ('kyc', 'KYC', 'Тикеты команды KYC: верификация игроков', false, 10),
  ('risk', 'Risk', 'Тикеты команды Risk', false, 10),
  ('vip', 'VIP', 'Тикеты команды VIP', false, 10)
on conflict (id) do nothing;

insert into public.supportos_role_permissions (role_id, permission_id)
select r.id, p.id
from (values ('kyc'), ('risk'), ('vip')) as r(id)
cross join (values ('work'), ('tickets.use')) as p(id)
on conflict do nothing;

-- KYC takes player verification tickets from Risk.
insert into public.supportos_teams (id, name, description)
values ('kyc', 'KYC', 'Верификация игроков')
on conflict (id) do nothing;

-- A team already linked to another role keeps it.
update public.supportos_teams set role_id = id, updated_at = now()
where id in ('kyc', 'risk', 'vip') and role_id is null;

-- Teams that already have a chat team stay in chats; the others join when switched on.
alter table public.supportos_teams add column if not exists in_chats boolean not null default false;
update public.supportos_teams set in_chats = true where chatwoot_team_id is not null and not in_chats;

-- Ticket types: the team that gets them, the starting priority and the fields
-- the author fills in. A type in use is archived, never deleted.
create table if not exists public.supportos_ticket_types (
  id text primary key check (id ~ '^[a-z][a-z0-9_]{1,39}$'),
  name text not null check (char_length(name) between 1 and 80),
  team_id text not null references public.supportos_teams(id) on delete restrict,
  priority text not null default 'normal' check (priority in ('normal', 'high', 'urgent')),
  fields jsonb not null default '[]'::jsonb check (jsonb_typeof(fields) = 'array' and pg_column_size(fields) <= 16000),
  position integer not null default 0,
  archived boolean not null default false,
  updated_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists supportos_ticket_types_team_idx on public.supportos_ticket_types (team_id);
create index if not exists supportos_ticket_types_updated_by_idx on public.supportos_ticket_types (updated_by);

-- Macros: a status and a comment a team applies in one click. No teams means every team.
create table if not exists public.supportos_ticket_macros (
  id text primary key check (id ~ '^[a-z][a-z0-9_]{1,39}$'),
  name text not null check (char_length(name) between 1 and 80),
  status text not null check (status in ('new', 'in_progress', 'need_info', 'resolved', 'rejected', 'closed')),
  comment text not null default '' check (char_length(comment) <= 2000),
  teams text[],
  position integer not null default 0,
  archived boolean not null default false,
  updated_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists supportos_ticket_macros_updated_by_idx on public.supportos_ticket_macros (updated_by);

alter table public.supportos_ticket_types enable row level security;
alter table public.supportos_ticket_macros enable row level security;
revoke all on public.supportos_ticket_types, public.supportos_ticket_macros from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_ticket_types, public.supportos_ticket_macros to service_role;

-- What was in the code until now. Rows already edited in the admin panel stay.
insert into public.supportos_ticket_types (id, name, team_id, priority, fields, position) values
  ('account_closure', 'Закрытие аккаунта', 'vip', 'high', '[{"id":"reason","label":"Причина","kind":"select","required":true,"options":["Самоисключение / ответственная игра","Не устраивает сервис","Создаёт новый аккаунт","Другое"]},{"id":"balance","label":"Баланс на счёте","kind":"select","required":false,"options":["Нет баланса","Есть баланс, нужен вывод","Не уточнял(а)"]}]'::jsonb, 10),
  ('vip_request', 'Запрос для VIP-менеджера', 'vip', 'normal', '[]'::jsonb, 20),
  ('verification', 'Верификация', 'kyc', 'normal', '[{"id":"documents","label":"Документы получены","kind":"select","required":false,"options":["Да","Нет","Частично"]}]'::jsonb, 30),
  ('risk_check', 'Проверка Risk', 'risk', 'normal', '[{"id":"reason","label":"Причина","kind":"select","required":true,"options":["Мультиаккаунт","Подозрительные ставки","Подозрительный платёж","Другое"]}]'::jsonb, 40),
  ('payment', 'Платёж / вывод', 'finance', 'high', '[{"id":"amount","label":"Сумма и валюта","kind":"text","required":false,"options":[]},{"id":"transaction","label":"ID транзакции","kind":"text","required":false,"options":[]}]'::jsonb, 50),
  ('technical', 'Техническая проблема', 'tech', 'normal', '[{"id":"device","label":"Устройство / браузер","kind":"text","required":false,"options":[]}]'::jsonb, 60),
  ('other', 'Другое', 'vip', 'normal', '[]'::jsonb, 70)
on conflict (id) do nothing;

insert into public.supportos_ticket_macros (id, name, status, comment, teams, position) values
  ('ask_documents', 'Запросить документы', 'need_info', 'Попросите игрока прислать документы для верификации: фото документа, удостоверяющего личность, и подтверждение адреса (не старше 3 месяцев).', array['kyc', 'risk', 'vip'], 10),
  ('ask_details', 'Нужно уточнение', 'need_info', 'Уточните у игрока, пожалуйста: ', null, 20),
  ('ask_transaction', 'Запросить данные платежа', 'need_info', 'Попросите игрока прислать ID транзакции, сумму, дату и скриншот из банка или платёжной системы.', array['finance'], 30),
  ('in_progress', 'Взяли в работу', 'in_progress', 'Взяли в работу, вернёмся с ответом.', null, 40),
  ('escalated', 'Передано разработчикам', 'in_progress', 'Передали проблему разработчикам, срок ответа сообщим дополнительно.', array['tech'], 50),
  ('rejected', 'Отклонить', 'rejected', 'Запрос отклонён. Причина: ', null, 60)
on conflict (id) do nothing;

-- ===== 20261207210000_zammad_integration.sql =====
-- Zammad integration and team productivity.
-- 1. One Zammad connection: its address, a sealed API token and a sealed
--    webhook signing token. Only the server reads them.
-- 2. A copy of Zammad tickets, their messages and agents, kept fresh by the
--    webhook and by a catch-up sync. Statistics are counted from this copy.
-- 3. Zammad groups are linked to SupportOS teams.
-- 4. Permission team.stats opens the productivity page.
-- Safe to run again.

create table if not exists public.supportos_zammad_settings (
  id smallint primary key default 1 check (id = 1),
  base_url text check (base_url is null or base_url ~ '^https://[^/?#@]+$'),
  token_sealed text,
  webhook_secret_sealed text,
  sync_enabled boolean not null default true,
  last_sync_at timestamptz,
  sync_cursor timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 500),
  updated_by uuid references public.supportos_users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists supportos_zammad_settings_updated_by_idx on public.supportos_zammad_settings (updated_by);

create table if not exists public.supportos_zammad_groups (
  id integer primary key,
  name text not null default '',
  active boolean not null default true,
  team_id text references public.supportos_teams(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists supportos_zammad_groups_team_idx on public.supportos_zammad_groups (team_id);

-- Zammad people. An agent is matched to a SupportOS account by email.
create table if not exists public.supportos_zammad_users (
  id integer primary key,
  email text not null default '',
  name text not null default '',
  agent boolean not null default false,
  active boolean not null default true,
  user_id uuid references public.supportos_users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists supportos_zammad_users_user_idx on public.supportos_zammad_users (user_id);
create index if not exists supportos_zammad_users_email_idx on public.supportos_zammad_users (lower(email));

create table if not exists public.supportos_zammad_tickets (
  id integer primary key,
  number text not null,
  title text not null default '',
  state text not null default '',
  state_type text not null default '',
  priority_id integer,
  group_id integer,
  owner_id integer,
  customer_id integer,
  channel text not null default '',
  customer_name text not null default '',
  customer_email text not null default '',
  tags text[] not null default '{}',
  article_count integer not null default 0,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  first_response_at timestamptz,
  first_response_escalation_at timestamptz,
  close_at timestamptz,
  close_escalation_at timestamptz,
  escalation_at timestamptz,
  pending_time timestamptz,
  last_contact_customer_at timestamptz,
  last_contact_agent_at timestamptz,
  synced_at timestamptz not null default now()
);
create index if not exists supportos_zammad_tickets_updated_idx on public.supportos_zammad_tickets (updated_at desc);
create index if not exists supportos_zammad_tickets_created_idx on public.supportos_zammad_tickets (created_at);
create index if not exists supportos_zammad_tickets_close_idx on public.supportos_zammad_tickets (close_at);
create index if not exists supportos_zammad_tickets_owner_idx on public.supportos_zammad_tickets (owner_id, state_type);
create index if not exists supportos_zammad_tickets_group_idx on public.supportos_zammad_tickets (group_id);

create table if not exists public.supportos_zammad_articles (
  id integer primary key,
  ticket_id integer not null references public.supportos_zammad_tickets(id) on delete cascade,
  sender text not null default '',
  kind text not null default '',
  internal boolean not null default false,
  created_by_id integer,
  author text not null default '',
  body text not null default '' check (char_length(body) <= 20000),
  html boolean not null default false,
  created_at timestamptz not null
);
create index if not exists supportos_zammad_articles_ticket_idx on public.supportos_zammad_articles (ticket_id, created_at);
create index if not exists supportos_zammad_articles_author_idx on public.supportos_zammad_articles (created_by_id, created_at);
create index if not exists supportos_zammad_articles_created_idx on public.supportos_zammad_articles (created_at);

-- State and owner changes seen by the sync: reopenings and handovers.
create table if not exists public.supportos_zammad_events (
  id bigint generated always as identity primary key,
  ticket_id integer not null references public.supportos_zammad_tickets(id) on delete cascade,
  kind text not null check (kind in ('state', 'owner', 'reopen')),
  before text,
  after text,
  owner_id integer,
  at timestamptz not null default now()
);
create index if not exists supportos_zammad_events_ticket_idx on public.supportos_zammad_events (ticket_id);
create index if not exists supportos_zammad_events_at_idx on public.supportos_zammad_events (at, kind);

-- Webhook deliveries: a repeated delivery is ignored. The last ones are shown in the admin panel.
create table if not exists public.supportos_zammad_deliveries (
  id text primary key check (char_length(id) between 1 and 120),
  trigger_name text not null default '' check (char_length(trigger_name) <= 200),
  ticket_id integer,
  ok boolean not null default true,
  note text not null default '' check (char_length(note) <= 300),
  received_at timestamptz not null default now()
);
create index if not exists supportos_zammad_deliveries_received_idx on public.supportos_zammad_deliveries (received_at desc);

do $$ declare t text; begin
  foreach t in array array['supportos_zammad_settings', 'supportos_zammad_groups', 'supportos_zammad_users',
    'supportos_zammad_tickets', 'supportos_zammad_articles', 'supportos_zammad_events', 'supportos_zammad_deliveries'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
grant usage, select on sequence public.supportos_zammad_events_id_seq to service_role;

insert into public.supportos_permissions (id, name, description, creator_only)
values ('team.stats', 'Статистика команды', 'Продуктивность сотрудников и команд по тикетам', false)
on conflict (id) do nothing;

insert into public.supportos_role_permissions (role_id, permission_id)
select r.id, 'team.stats' from public.supportos_roles r where r.id in ('creator', 'admin', 'shift')
on conflict do nothing;


-- ===== 20261208231416_zammad_atomic_ticket_sync.sql =====
alter table public.supportos_zammad_tickets
  add column if not exists articles_synced_at timestamptz;

-- A ticket, its articles and any state/owner events are one snapshot.
-- Fetching from Zammad happens before this function acquires its lock.
create or replace function public.supportos_zammad_store_ticket(
  ticket_snapshot jsonb,
  article_snapshots jsonb
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  incoming public.supportos_zammad_tickets;
  previous public.supportos_zammad_tickets;
begin
  incoming := jsonb_populate_record(null::public.supportos_zammad_tickets, ticket_snapshot);
  perform pg_advisory_xact_lock(hashtext('supportos_zammad_tickets'), incoming.id);

  select * into previous from public.supportos_zammad_tickets where id = incoming.id;
  if previous.updated_at > incoming.updated_at then
    return false;
  end if;

  incoming.articles_synced_at := previous.articles_synced_at;
  if article_snapshots is not null then
    if jsonb_array_length(article_snapshots) <> incoming.article_count or exists (
      select 1 from jsonb_populate_recordset(null::public.supportos_zammad_articles, article_snapshots) article
      where article.ticket_id is distinct from incoming.id
    ) then
      raise exception 'Zammad article list does not match ticket' using errcode = '22023';
    end if;
    incoming.articles_synced_at := incoming.updated_at;
  end if;

  insert into public.supportos_zammad_tickets
  select (incoming).*
  on conflict (id) do update set
    number = excluded.number,
    title = excluded.title,
    state = excluded.state,
    state_type = excluded.state_type,
    priority_id = excluded.priority_id,
    group_id = excluded.group_id,
    owner_id = excluded.owner_id,
    customer_id = excluded.customer_id,
    channel = excluded.channel,
    customer_name = excluded.customer_name,
    customer_email = excluded.customer_email,
    tags = excluded.tags,
    article_count = excluded.article_count,
    created_at = excluded.created_at,
    updated_at = excluded.updated_at,
    first_response_at = excluded.first_response_at,
    first_response_escalation_at = excluded.first_response_escalation_at,
    close_at = excluded.close_at,
    close_escalation_at = excluded.close_escalation_at,
    escalation_at = excluded.escalation_at,
    pending_time = excluded.pending_time,
    last_contact_customer_at = excluded.last_contact_customer_at,
    last_contact_agent_at = excluded.last_contact_agent_at,
    synced_at = excluded.synced_at,
    articles_synced_at = excluded.articles_synced_at;

  if article_snapshots is not null then
    insert into public.supportos_zammad_articles
    select * from jsonb_populate_recordset(null::public.supportos_zammad_articles, article_snapshots)
    on conflict (id) do update set
      ticket_id = excluded.ticket_id,
      sender = excluded.sender,
      kind = excluded.kind,
      internal = excluded.internal,
      created_by_id = excluded.created_by_id,
      author = excluded.author,
      body = excluded.body,
      html = excluded.html,
      created_at = excluded.created_at;

    delete from public.supportos_zammad_articles article
    where article.ticket_id = incoming.id and not exists (
      select 1 from jsonb_to_recordset(article_snapshots) snapshot(id integer)
      where snapshot.id = article.id
    );
  end if;

  if previous.id is not null then
    if previous.state is distinct from incoming.state then
      insert into public.supportos_zammad_events (ticket_id, kind, before, after, owner_id, at)
      values (incoming.id, 'state', previous.state, incoming.state, incoming.owner_id, incoming.updated_at);
      if previous.state_type in ('closed', 'merged', 'removed') and incoming.state_type not in ('closed', 'merged', 'removed') then
        insert into public.supportos_zammad_events (ticket_id, kind, before, after, owner_id, at)
        values (incoming.id, 'reopen', previous.state, incoming.state, incoming.owner_id, incoming.updated_at);
      end if;
    end if;
    if previous.owner_id is distinct from incoming.owner_id then
      insert into public.supportos_zammad_events (ticket_id, kind, before, after, owner_id, at)
      values (incoming.id, 'owner', previous.owner_id::text, incoming.owner_id::text, incoming.owner_id, incoming.updated_at);
    end if;
  end if;
  return true;
end;
$$;

revoke all on function public.supportos_zammad_store_ticket(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.supportos_zammad_store_ticket(jsonb, jsonb) to service_role;

-- ===== 20261208232023_zammad_source_requests.sql =====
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

-- ===== 20261211130000_bonus_catalog.sql =====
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

-- ===== 20261214100000_bonus_catalog_editing.sql =====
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

-- ===== 20261214140000_bonus_slack_poll.sql =====
-- Slack polling for the bonus catalogue: the timer's secret lives only in Supabase Vault
-- (name bonus_slack_poll_secret). The server checks the timer's header against it here,
-- so the secret never has to be copied anywhere else.
create or replace function public.supportos_bonus_poll_secret_ok(p_secret text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(length(p_secret) >= 24, false) and exists (
    select 1 from vault.decrypted_secrets
    where name = 'bonus_slack_poll_secret' and decrypted_secret = p_secret
  );
$$;

revoke all on function public.supportos_bonus_poll_secret_ok(text) from public, anon, authenticated;
grant execute on function public.supportos_bonus_poll_secret_ok(text) to service_role;

-- ===== 20261215100000_bonus_templates.sql =====
-- Bonus catalogue: message templates for «Сформировать» (ready text for a player), moved from BonusHub.
-- kind picks the template section by the bonus: casino, vip, nodep or sport. project limits a template
-- to one project code; null means every project. Safe to run again.
create table if not exists public.supportos_bonus_templates (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('casino', 'vip', 'nodep', 'sport')),
  name text not null check (length(btrim(name)) between 1 and 120),
  body text not null default '' check (length(body) <= 8000),
  project text check (project is null or project ~ '^[A-Z0-9][A-Z0-9_-]{0,29}$'),
  position integer not null default 0,
  updated_by uuid,
  updated_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.supportos_bonus_templates enable row level security;
revoke all on public.supportos_bonus_templates from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_bonus_templates to service_role;

-- Starting templates from BonusHub.
insert into public.supportos_bonus_templates (id, kind, name, body, position) values
('4299c169-ebb2-57b3-b4b3-43d3ab06ad8a', 'casino', 'Казино 1 — классика', '🎉 Специальное предложение только сегодня!
{процент}% бонус до {макс}[ + {фс} FS].
💰 УСЛОВИЯ:
✔ Мин. депозит: {мин_деп}
Как получить?
1️⃣ Выберите бонус «{название}» в кассе.
2️⃣ Внесите депозит – бонус зачислится автоматически.
3️⃣ Активируйте его в разделе «Мои бонусы».', 0),
('f53400df-42fa-536c-80b6-df36facb43c8', 'casino', 'Казино 2 — с условиями', '🔥 Бонус на депозит: {процент}% до {макс}!
💰 УСЛОВИЯ:
✔ Мин. депозит: {мин_деп}
✔ Фриспины: {фс} FS[ (игра: {игра})]
✔ Отыгрыш: x{вейджер}
Как получить?
1️⃣ При пополнении выберите бонус «{название}».
2️⃣ Бонус появится в «Моих бонусах» — активируйте его.
3️⃣ Играйте и отыгрывайте! 🍀', 1),
('1e37ee75-ec19-5d9e-a4e9-969ff87e285c', 'casino', 'Казино 3 — коротко для чата', 'Для Вас доступен бонус «{название}»: {процент}% до {макс}. Мин. депозит — {мин_деп}. Выберите его в кассе при пополнении, и он появится в личном кабинете. Если нужна помощь с активацией, подскажу!', 2),
('e4b16086-0e68-5f48-aeab-4e491f9e8cdd', 'vip', 'VIP 1', '👑 Персональное предложение для VIP-игроков!
Бонус «{название}» — {процент}% до {макс}[ + {фс} FS].
💰 УСЛОВИЯ:
✔ Мин. депозит: {мин_деп}
✔ Отыгрыш: x{вейджер}
Как получить?
1️⃣ Выберите бонус в кассе при пополнении.
2️⃣ Активируйте его в разделе «Мои бонусы».
Приятной игры! 💎', 3),
('dcb193c1-747c-5240-a5fa-c82ff35d382b', 'vip', 'VIP 2 — коротко для чата', 'Хотел(а) рассказать Вам о предложении для VIP-пользователей: «{название}» — {процент}% до {макс}. Мин. депозит — {мин_деп}. Выберите бонус в кассе во время пополнения, и он появится в личном кабинете. Буду рад(а) помочь, если возникнут вопросы.', 4),
('e36fb737-216a-58a3-9b73-8f98dc6e603c', 'vip', 'VIP 3 — эксклюзив', '💎 Эксклюзивно для Вас, как для VIP-игрока!
«{название}»: {процент}% до {макс}[ + {фс} FS]
✔ Мин. депозит: {мин_деп}
[✔ Действует до: {срок}]
Чтобы получить, выберите бонус в кассе при пополнении и активируйте его в «Моих бонусах».
Ваш персональный менеджер всегда на связи! 🤝', 5),
('a1a76da2-b1dd-5734-9be0-e93fcc6a75a4', 'nodep', 'Бездеп 1', '🎁 Для Вас есть подарок — «{название}»: {фс} FS без депозита!
Бонус начисляется автоматически при входе в аккаунт, выбирать его нигде не нужно.
Если Вы его ещё не видите, пожалуйста, перезайдите в аккаунт (выйдите и войдите снова) — он появится в разделе «Мои бонусы». 🙌
[✔ Игра: {игра}]
[✔ Отыгрыш: x{вейджер}]
Приятной игры! 🍀', 6),
('87f3611d-333a-5051-b656-ca2e9f518a65', 'nodep', 'Бездеп 2 — коротко для чата', 'Для Вас доступен бонус «{название}»: {фс} FS без депозита. Он начисляется автоматически при входе в аккаунт. Если он не отобразился, перезайдите в аккаунт, и он появится в «Моих бонусах». Если не получится — напишите мне, помогу.', 7),
('89432006-e14a-55df-b1a9-a07f9e9becf9', 'sport', 'Спорт — Freebet', '⚽️ СПОРТИВНЫЙ ДРАЙВ: {процент}% FREEBET!
Забирай бонус до {макс} и делай прогноз на любимый спорт.
💰 УСЛОВИЯ:
✔ Мин. депозит: {мин_деп}
✔ Ставь на: 1-Х-2 (Победа или Ничья)
⚠️ ВАЖНО: Ставки типа Фора, Тотал (Б/М) и Чет/Нечет не учитываются.
КАК ИСПОЛЬЗОВАТЬ:
1️⃣ Выберите «{название}» при пополнении.
2️⃣ Сделайте первую ставку всей суммой FreeBet ОЧЕНЬ ВАЖНО!!!
3️⃣ При Cashout или частичном использовании бонус аннулируется.
Тип ставки и коэффициент — любые! Прогресс отыгрыша идет только через рынок 1-Х-2. 📈', 8),
('109fd4d7-2389-5510-bbef-5865e9e8bdd0', 'sport', 'Спорт — No Risk Bet', '🛡️ СТАВКА БЕЗ РИСКА: ВЕРНЕМ ВСЕ СРЕДСТВА!
{процент}% No Risk Bet up to {макс} — твоя страховка на первый прогноз!
💰 УСЛОВИЯ:
✔ Мин. депозит: {мин_деп}
✔ Если ставка проиграет — сумма вернется на ваш баланс!
КАК ЭТО РАБОТАЕТ:
1️⃣ Выбери бонус «{название}» в кассе и пополни счет.
2️⃣ Сделай первую ставку на всю сумму бонуса целиком.
3️⃣ Тип ставки и коэффициент — любые!
⚠️ ВАЖНО ПОМНИТЬ:
• При частичном использовании остаток бонуса сгорает.
• Функция Cashout аннулирует бонусную ставку.
• Возврат средств происходит только при проигрыше ставки.
Играй смело — мы подстрахуем! 🎯', 9),
('8a005269-a81a-5780-ae72-93e0205f4beb', 'sport', 'Спорт — Free Money Bet', '💸 FREE MONEY BET: ЗАБИРАЙ ВЕСЬ ВЫИГРЫШ!
{процент}% FMB up to {макс} — ставь за наш счет и забирай чистый кэш!
💰 УСЛОВИЯ:
✔ Мин. депозит: {мин_деп}
✔ Выигрыш зачисляется ПОЛНОСТЬЮ (ставка + прибыль).
✔ Тип ставки и коэффициент: Любые!
ИНСТРУКЦИЯ:
1️⃣ Активируй бонус «{название}» в кассе при пополнении.
2️⃣ Используй сумму FMB целиком для первой ставки.
3️⃣ Побеждай и забирай всю сумму на баланс!
⚠️ ВАЖНО:
• Не используй Cashout, иначе ставка аннулируется.
• Оставшаяся часть бонуса сгорает, если поставить только часть.
• В отличие от фрибета, сумма ставки не вычитается из выигрыша!
Максимальная выгода для твоего старта! 🚀', 10),
('df3f553e-ee1a-56dc-a1e4-1c5b6d113a79', 'sport', 'Спорт — правила отыгрыша (STD)', '⚖️ ПРАВИЛА ОТЫГРЫША БОНУСА (STD)
Ваша ставка сыграла? Теперь переведем бонус в реальные деньги!
💰 ПАРАМЕТРЫ СТАВОК:
[✔ Макс. ставка: {макс_ставка}]
✔ Ординар: коэф. от 2.0
✔ Экспресс: мин. 3 события, коэф. каждого от 1.5
⚠️ ЧТО НЕ ИДЕТ В ЗАЧЕТ:
• Рынки: Фора, Тотал (Б/М), Чет/Нечет.
• Virtual Sport (FIFA, NBA 2K, eSoccer и др.).
• Повторные ставки на одно и то же событие (только первая!).
• Ставки с использованием Cashout.
КАК ПРАВИЛЬНО ИГРАТЬ:
1️⃣ Ставьте только на разрешенные маркеты (например, 1-Х-2).
2️⃣ Соблюдайте минимальные коэффициенты.
3️⃣ Не превышайте максимальную сумму за одну ставку.
Следи за прогрессом в разделе «Мои бонусы»! 📈', 11)
on conflict (id) do nothing;

-- ===== 20261215101000_bonus_projects.sql =====
-- Bonus catalogue: the project list from BonusHub. code is what people write in Slack (ST, GZ…),
-- currency_table is the name of the calculator's currency table for the project's sums.
-- A project with bonuses is archived rather than deleted, so old codes stay valid. Safe to run again.
create table if not exists public.supportos_bonus_projects (
  code text primary key check (code ~ '^[A-Z0-9][A-Z0-9_-]{0,29}$'),
  name text not null check (length(btrim(name)) between 1 and 120),
  "group" text not null check ("group" in ('B2C', 'B2B')),
  currency_table text not null default '',
  archived boolean not null default false,
  updated_by uuid,
  updated_by_name text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.supportos_bonus_projects enable row level security;
revoke all on public.supportos_bonus_projects from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_bonus_projects to service_role;

insert into public.supportos_bonus_projects (code, name, "group", currency_table) values
  ('HX', 'Hexabet', 'B2C', 'Currency B2C'),
  ('BEF', 'Betflare', 'B2C', 'Currency B2C'),
  ('MR', 'Megarich', 'B2C', 'Currency B2C'),
  ('CAB', 'CasaBet', 'B2C', 'Currency B2C'),
  ('LOL', 'Lollyspins', 'B2C', 'Currency B2C'),
  ('COR', 'Corsaza', 'B2C', 'Currency B2C'),
  ('VW', 'Velwins', 'B2C', 'Currency B2C'),
  ('NS', 'Nikaspin', 'B2C', 'Currency B2C'),
  ('CC', 'Crixcasino', 'B2C', 'Currency B2C'),
  ('SPI', 'Spinko', 'B2C', 'Currency B2C'),
  ('DN', 'Dionyx', 'B2C', 'Currency B2C'),
  ('KIB', 'Kairosbet', 'B2C', 'Currency B2C'),
  ('RA', 'RioAce', 'B2C', 'Currency B2C'),
  ('ST', 'Stelario', 'B2C', 'Currency B2C'),
  ('WL', 'Winlegends', 'B2C', 'Currency B2C'),
  ('SA', 'Smokace', 'B2C', 'Currency B2C'),
  ('WD', 'Windetta', 'B2C', 'Currency B2C'),
  ('SPT', 'Spartibet', 'B2C', 'Currency B2C'),
  ('OW', 'Olymposwin', 'B2C', 'Currency B2C'),
  ('WSR', 'Winserra', 'B2C', 'Currency B2C'),
  ('SF', 'Spinfyre', 'B2C', 'Currency B2C'),
  ('CK', 'Casikora', 'B2C', 'Currency B2C'),
  ('VIS', 'Vibespins', 'B2C', 'Currency B2C'),
  ('STD', 'Spintado', 'B2C', 'Currency B2C'),
  ('RLZ', 'Rollizor', 'B2C', 'Currency B2C'),
  ('BN', 'Betnaro', 'B2C', 'Currency B2C'),
  ('SPM', 'Spinmills', 'B2C', 'Currency B2C'),
  ('WBD', 'Winbandits', 'B2C', 'Currency B2C'),
  ('STT', 'Spintitans', 'B2C', 'Currency B2C'),
  ('DB', 'Drellabet', 'B2C', 'Currency B2C'),
  ('GT', 'Grattiano', 'B2C', 'Currency B2C'),
  ('ES', 'Eclipspins', 'B2C', 'Currency B2C'),
  ('PS', 'PulsarSpins', 'B2C', 'Currency B2C'),
  ('MSG', 'Myspingo', 'B2C', 'Currency B2C'),
  ('ZE', 'ZeuzBet', 'B2C', 'Currency B2C'),
  ('WRG', 'WinRushGo', 'B2C', 'Currency B2C'),
  ('SPJ', 'Spindjinn', 'B2C', 'Currency B2C'),
  ('MW', 'Moroswin', 'B2C', 'Currency B2C'),
  ('SW', 'Spartanwin', 'B2C', 'Currency B2C'),
  ('ORW', 'Oroswin', 'B2C', 'Currency B2C'),
  ('ZNB', 'Zenosbet', 'B2C', 'Currency B2C'),
  ('RL', 'Rollino', 'B2B', 'Currency RL,CJ,JB,CB'),
  ('JB', 'Jettbet', 'B2B', 'Currency RL,CJ,JB,CB'),
  ('CJ', 'Casinojoy', 'B2B', 'Currency RL,CJ,JB,CB'),
  ('CB', 'Casperbets', 'B2B', 'Currency RL,CJ,JB,CB'),
  ('CL', 'CashLounge', 'B2B', 'Currency RL,CJ,JB,CB'),
  ('IG', 'Ignibet', 'B2B', 'Currency IG'),
  ('GZ', 'Gamblezen', 'B2B', 'Currency GZ, EC'),
  ('EC', 'Emperiacasino', 'B2B', 'Currency GZ, EC'),
  ('EG', 'Ego.games', 'B2B', 'Currency EG'),
  ('CS', 'CosmicSlot', 'B2B', 'Currency CS')
on conflict (code) do nothing;


-- ===== 20261215120000_bonus_admin.sql =====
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

-- ===== 20261215150000_mail_cases.sql =====
-- Every letter that reaches a connected mailbox becomes a mail case: a light
-- ticket the team works from the Tickets page. Gmail stays the source of the
-- messages; the case is the thread's queue row with what the list, the tags and
-- the analytics need. Safe to run more than once.

-- Shared tags the team sets up and puts on cases.
create table if not exists public.supportos_mail_tags (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 40 and name !~ '[[:cntrl:]]'),
  color smallint not null default 0 check (color between 0 and 7),
  created_by uuid references public.supportos_users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists supportos_mail_tags_name_idx on public.supportos_mail_tags (lower(btrim(name)));
create index if not exists supportos_mail_tags_created_by_idx on public.supportos_mail_tags (created_by);

alter table public.supportos_mail_tags enable row level security;
revoke all on public.supportos_mail_tags from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.supportos_mail_tags to service_role;

-- The queue row of a thread becomes the case.
alter table public.supportos_mail_threads
  add column if not exists case_number bigint generated by default as identity,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists subject text check (subject is null or char_length(subject) <= 500),
  add column if not exists player_email text check (player_email is null or char_length(player_email) <= 254),
  add column if not exists player_name text check (player_name is null or char_length(player_name) <= 200),
  add column if not exists snippet text check (snippet is null or char_length(snippet) <= 400),
  add column if not exists tag_ids uuid[] not null default '{}',
  add column if not exists first_inbound_at timestamptz,
  add column if not exists last_inbound_at timestamptz,
  add column if not exists inbound_count integer not null default 0,
  add column if not exists first_reply_at timestamptz,
  add column if not exists first_reply_by uuid references public.supportos_users(id) on delete set null,
  add column if not exists last_reply_at timestamptz,
  add column if not exists reply_count integer not null default 0,
  add column if not exists closed_at timestamptz,
  add column if not exists closed_by uuid references public.supportos_users(id) on delete set null;

create unique index if not exists supportos_mail_threads_case_number_idx on public.supportos_mail_threads (case_number);
create index if not exists supportos_mail_threads_cases_idx
  on public.supportos_mail_threads (mailbox_id, last_inbound_at desc) where first_inbound_at is not null;
create index if not exists supportos_mail_threads_case_created_idx
  on public.supportos_mail_threads (first_inbound_at) where first_inbound_at is not null;
create index if not exists supportos_mail_threads_tags_idx on public.supportos_mail_threads using gin (tag_ids);
create index if not exists supportos_mail_threads_first_reply_by_idx on public.supportos_mail_threads (first_reply_by);
create index if not exists supportos_mail_threads_closed_by_idx on public.supportos_mail_threads (closed_by);

-- When a case was closed and by whom, whatever screen closed it.
create or replace function public.supportos_mail_thread_closed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'closed' and (tg_op = 'INSERT' or old.status is distinct from 'closed') then
    new.closed_at := now();
    new.closed_by := new.updated_by;
  elsif new.status <> 'closed' then
    new.closed_at := null;
    new.closed_by := null;
  end if;
  return new;
end;
$$;

drop trigger if exists supportos_mail_thread_closed on public.supportos_mail_threads;
create trigger supportos_mail_thread_closed
  before insert or update of status on public.supportos_mail_threads
  for each row execute function public.supportos_mail_thread_closed();

-- Every message the case sync has seen: keeps the sync idempotent and gives
-- the analytics who answered and when.
create table if not exists public.supportos_mail_case_messages (
  mailbox_id uuid not null references public.supportos_mailboxes(id) on delete cascade,
  gmail_message_id text not null check (char_length(gmail_message_id) between 1 and 1600 and gmail_message_id ~ '^[a-zA-Z0-9_-]+$'),
  gmail_thread_id text not null check (char_length(gmail_thread_id) between 1 and 1600 and gmail_thread_id ~ '^[a-zA-Z0-9_-]+$'),
  direction text not null check (direction in ('in', 'out')),
  sent_at timestamptz not null,
  sender_id uuid references public.supportos_users(id) on delete set null,
  primary key (mailbox_id, gmail_message_id)
);
create index if not exists supportos_mail_case_messages_sent_idx on public.supportos_mail_case_messages (sent_at, direction);
create index if not exists supportos_mail_case_messages_thread_idx on public.supportos_mail_case_messages (mailbox_id, gmail_thread_id);
create index if not exists supportos_mail_case_messages_sender_idx on public.supportos_mail_case_messages (sender_id);

alter table public.supportos_mail_case_messages enable row level security;
revoke all on public.supportos_mail_case_messages from public, anon, authenticated, service_role;
grant select, insert, update on public.supportos_mail_case_messages to service_role;

-- Where the case sync stopped in each mailbox's Gmail history.
alter table public.supportos_mailboxes
  add column if not exists cases_history_id text check (cases_history_id is null or cases_history_id ~ '^[0-9]{1,30}$'),
  add column if not exists cases_synced_at timestamptz,
  add column if not exists cases_lock_until timestamptz;

-- One sync per mailbox at a time. Returns the cursor when this caller got the turn.
create or replace function public.supportos_mail_cases_claim(mail_box uuid, hold_seconds integer default 45)
returns table (claimed boolean, cursor text)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  found_cursor text;
begin
  update public.supportos_mailboxes m
  set cases_lock_until = now() + make_interval(secs => least(greatest(hold_seconds, 5), 120))
  where m.id = mail_box and (m.cases_lock_until is null or m.cases_lock_until < now())
  returning m.cases_history_id into found_cursor;
  if not found then
    return query select false, null::text;
    return;
  end if;
  return query select true, found_cursor;
end;
$$;

-- Records new messages, opens or reopens their cases, moves the cursor and
-- releases the turn. items: [{ id, threadId, direction, at, subject, email, name, snippet, sender }]
create or replace function public.supportos_mail_cases_ingest(mail_box uuid, items jsonb, new_cursor text)
returns table (gmail_thread_id text, case_number bigint, subject text, player_email text, player_name text, created boolean, reopened boolean)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item jsonb;
  item_at timestamptz;
  item_sender uuid;
  row_before public.supportos_mail_threads;
  row_after public.supportos_mail_threads;
  inserted boolean;
begin
  if new_cursor is not null and new_cursor !~ '^[0-9]{1,30}$' then
    raise exception 'invalid history cursor' using errcode = '22023';
  end if;
  for item in select value from jsonb_array_elements(coalesce(items, '[]'::jsonb)) order by (value->>'at')::timestamptz
  loop
    item_at := (item->>'at')::timestamptz;
    item_sender := nullif(item->>'sender', '')::uuid;
    insert into public.supportos_mail_case_messages (mailbox_id, gmail_message_id, gmail_thread_id, direction, sent_at, sender_id)
    values (mail_box, item->>'id', item->>'threadId', item->>'direction', item_at, item_sender)
    on conflict do nothing;
    get diagnostics inserted = row_count;
    if not inserted then
      -- A reply sent from SupportOS is recorded at once without its sender being known to the sync.
      if item_sender is not null then
        update public.supportos_mail_case_messages c set sender_id = item_sender
        where c.mailbox_id = mail_box and c.gmail_message_id = item->>'id' and c.sender_id is null;
      end if;
      continue;
    end if;

    select * into row_before from public.supportos_mail_threads t
    where t.mailbox_id = mail_box and t.gmail_thread_id = item->>'threadId' for update;

    if item->>'direction' = 'in' then
      if row_before.mailbox_id is null then
        insert into public.supportos_mail_threads (mailbox_id, gmail_thread_id, status, subject, player_email, player_name, snippet,
          first_inbound_at, last_inbound_at, inbound_count, updated_at)
        values (mail_box, item->>'threadId', 'open', left(item->>'subject', 500), left(lower(item->>'email'), 254),
          left(item->>'name', 200), left(item->>'snippet', 400), item_at, item_at, 1, now())
        returning * into row_after;
        return query select row_after.gmail_thread_id, row_after.case_number, row_after.subject, row_after.player_email, row_after.player_name, true, false;
      else
        update public.supportos_mail_threads t set
          first_inbound_at = coalesce(t.first_inbound_at, item_at),
          last_inbound_at = greatest(coalesce(t.last_inbound_at, item_at), item_at),
          inbound_count = t.inbound_count + 1,
          subject = coalesce(t.subject, left(item->>'subject', 500)),
          player_email = coalesce(t.player_email, left(lower(item->>'email'), 254)),
          player_name = coalesce(t.player_name, left(item->>'name', 200)),
          snippet = coalesce(left(item->>'snippet', 400), t.snippet),
          -- The player wrote again after the team answered or closed: back to work.
          status = case when t.status <> 'open' and item_at > t.updated_at then 'open' else t.status end,
          updated_at = case when t.status <> 'open' and item_at > t.updated_at then now() else t.updated_at end
        where t.mailbox_id = mail_box and t.gmail_thread_id = item->>'threadId'
        returning * into row_after;
        if row_before.first_inbound_at is null then
          return query select row_after.gmail_thread_id, row_after.case_number, row_after.subject, row_after.player_email, row_after.player_name, true, false;
        elsif row_before.status <> 'open' and row_after.status = 'open' then
          return query select row_after.gmail_thread_id, row_after.case_number, row_after.subject, row_after.player_email, row_after.player_name, false, true;
        end if;
      end if;
    elsif row_before.mailbox_id is not null then
      update public.supportos_mail_threads t set
        first_reply_at = coalesce(t.first_reply_at, item_at),
        first_reply_by = case when t.first_reply_at is null then item_sender else t.first_reply_by end,
        last_reply_at = greatest(coalesce(t.last_reply_at, item_at), item_at),
        reply_count = t.reply_count + 1
      where t.mailbox_id = mail_box and t.gmail_thread_id = item->>'threadId';
    end if;
  end loop;

  -- A reply recorded right after sending passes no cursor and leaves the sync's turn alone.
  if new_cursor is not null then
    update public.supportos_mailboxes m set
      cases_history_id = new_cursor,
      cases_synced_at = now(),
      cases_lock_until = null
    where m.id = mail_box;
  end if;
end;
$$;

revoke all on function public.supportos_mail_cases_claim(uuid, integer) from public, anon, authenticated;
grant execute on function public.supportos_mail_cases_claim(uuid, integer) to service_role;
revoke all on function public.supportos_mail_cases_ingest(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.supportos_mail_cases_ingest(uuid, jsonb, text) to service_role;
-- Automation of players' letters on the Tickets page: rules that tag a new
-- letter and hand it to a team, the team's response target (SLA), automatic
-- assignment and closing letters the player stopped answering.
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
