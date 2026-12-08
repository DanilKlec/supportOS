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
