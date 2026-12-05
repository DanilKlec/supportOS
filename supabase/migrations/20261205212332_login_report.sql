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
