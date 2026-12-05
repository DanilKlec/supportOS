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
