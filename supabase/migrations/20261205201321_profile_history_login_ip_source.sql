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
