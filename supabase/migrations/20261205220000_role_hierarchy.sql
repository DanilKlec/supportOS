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
