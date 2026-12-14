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
