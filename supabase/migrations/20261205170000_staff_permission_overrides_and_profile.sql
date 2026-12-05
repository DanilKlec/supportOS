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
