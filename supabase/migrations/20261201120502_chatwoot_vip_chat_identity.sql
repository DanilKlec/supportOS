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
