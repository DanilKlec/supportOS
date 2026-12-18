-- A fair and durable Gmail scheduler. All RPCs remain server-only.
alter table public.supportos_mailboxes
  add column if not exists cases_next_attempt_at timestamptz,
  add column if not exists cases_schedule_lease_until timestamptz,
  add column if not exists cases_schedule_lease uuid,
  add column if not exists cases_schedule_failures integer not null default 0,
  add column if not exists cases_schedule_succeeded_at timestamptz;

create index if not exists supportos_mailboxes_cases_due_idx
  on public.supportos_mailboxes (cases_next_attempt_at asc nulls first, id)
  where provider = 'gmail' and encrypted_token is not null and auth_status is distinct from 'reconnect';

create or replace function public.supportos_mail_schedule_claim(batch_size integer default 6)
returns jsonb language sql security invoker set search_path = ''
as $$
  with due as (
    select m.id from public.supportos_mailboxes m
      where m.provider = 'gmail' and m.encrypted_token is not null and m.auth_status is distinct from 'reconnect'
        and (m.cases_next_attempt_at is null or m.cases_next_attempt_at <= now())
        and (m.cases_schedule_lease_until is null or m.cases_schedule_lease_until <= now())
        and (m.cases_lock_until is null or m.cases_lock_until <= now())
      order by m.cases_next_attempt_at nulls first, m.id
      limit least(greatest(coalesce(batch_size, 6), 1), 6)
      for update skip locked
  ), leased as (
    update public.supportos_mailboxes m set cases_schedule_lease = gen_random_uuid(),
      cases_schedule_lease_until = now() + interval '90 seconds'
    from due where due.id = m.id
    returning m.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'address', address, 'auth_status', auth_status, 'encrypted_token', encrypted_token,
    'cases_history_id', cases_history_id, 'cases_synced_at', cases_synced_at,
    'history_id', history_id, 'cases_schedule_succeeded_at', cases_schedule_succeeded_at, 'watch_expires_at', watch_expires_at, 'watch_topic', watch_topic,
    'lease', cases_schedule_lease
  )), '[]'::jsonb) from leased
$$;

create or replace function public.supportos_mail_schedule_finish(outcomes jsonb)
returns integer language sql security invoker set search_path = ''
as $$
  with finished as (
    update public.supportos_mailboxes m set
      cases_next_attempt_at = now() + case v.outcome
        when 'ok' then interval '55 seconds'
        when 'pending' then interval '55 seconds'
        when 'busy' then interval '25 seconds'
        else make_interval(secs => least(900, 60 * (1 << least(m.cases_schedule_failures, 4)))) end,
      cases_schedule_failures = case when v.outcome in ('ok', 'pending') then 0 when v.outcome = 'busy'
        then m.cases_schedule_failures else least(m.cases_schedule_failures + 1, 10) end,
      cases_schedule_succeeded_at = case when v.outcome = 'ok' then now() else m.cases_schedule_succeeded_at end,
      cases_schedule_lease = null, cases_schedule_lease_until = null
    from jsonb_to_recordset(outcomes) v(id uuid, lease uuid, outcome text)
    where m.id = v.id and m.cases_schedule_lease = v.lease
      and v.outcome in ('ok', 'pending', 'busy', 'error')
    returning m.id
  )
  select count(*)::integer from finished
$$;

create or replace function public.supportos_mail_schedule_status()
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'mailboxes', count(*),
    'due', count(*) filter (where cases_next_attempt_at is null or cases_next_attempt_at <= now()),
    'stale', count(*) filter (where cases_schedule_succeeded_at is null or cases_schedule_succeeded_at < now() - interval '3 minutes'),
    'retrying', count(*) filter (where cases_schedule_failures > 0)
  ) from public.supportos_mailboxes
  where provider = 'gmail' and encrypted_token is not null and auth_status is distinct from 'reconnect'
$$;

revoke all on function public.supportos_mail_schedule_claim(integer),
  public.supportos_mail_schedule_finish(jsonb), public.supportos_mail_schedule_status() from public, anon, authenticated;
grant execute on function public.supportos_mail_schedule_claim(integer),
  public.supportos_mail_schedule_finish(jsonb), public.supportos_mail_schedule_status() to service_role;

-- Persist a webhook signal before acknowledging Pub/Sub. Do not bypass error backoff.
create or replace function public.supportos_mail_schedule_hint(box_address text)
returns integer language sql security invoker set search_path = ''
as $$
  with accepted as (
    update public.supportos_mailboxes m
    set pushed_at = now(),
      cases_next_attempt_at = case when m.cases_schedule_failures = 0
        then least(coalesce(m.cases_next_attempt_at, now()), now()) else m.cases_next_attempt_at end
    where m.provider = 'gmail' and m.address = box_address
      and m.encrypted_token is not null and m.auth_status is distinct from 'reconnect'
    returning 1
  ) select count(*)::integer from accepted
$$;
revoke all on function public.supportos_mail_schedule_hint(text) from public, anon, authenticated;
grant execute on function public.supportos_mail_schedule_hint(text) to service_role;

-- The API supplies only mailbox ids that the current user can access.
create or replace function public.supportos_mail_case_counts(box_ids uuid[])
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'new', count(*) filter (where t.status = 'open' and coalesce(t.reply_count,0) = 0),
    'open', count(*) filter (where t.status = 'open'),
    'pending', count(*) filter (where t.status = 'pending')
  )
  from public.supportos_mail_threads t
  where t.mailbox_id = any(box_ids) and t.first_inbound_at is not null and t.status in ('open', 'pending')
$$;
revoke all on function public.supportos_mail_case_counts(uuid[]) from public, anon, authenticated;
grant execute on function public.supportos_mail_case_counts(uuid[]) to service_role;

create index if not exists supportos_mail_claim_rank_idx
  on public.supportos_mail_threads(mailbox_id, last_inbound_at asc nulls last, first_inbound_at, gmail_thread_id)
  where status = 'open' and assignee_id is null and first_inbound_at is not null;
