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
