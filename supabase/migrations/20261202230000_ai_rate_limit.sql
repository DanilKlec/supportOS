-- Per-user limit on AI generation requests. Each call counts against a
-- one-minute and a one-hour window; the server answers 429 when either is full.
create table public.supportos_ai_rate_windows (
  user_id uuid not null references auth.users(id) on delete cascade,
  window_kind text not null check (window_kind in ('minute', 'hour')),
  window_start timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  primary key (user_id, window_kind, window_start)
);

alter table public.supportos_ai_rate_windows enable row level security;
revoke all on public.supportos_ai_rate_windows from public, anon, authenticated, service_role;

create function public.supportos_ai_take_quota(actor uuid, per_minute integer, per_hour integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  minute_start timestamptz := date_trunc('minute', now());
  hour_start timestamptz := date_trunc('hour', now());
  minute_used integer;
  hour_used integer;
begin
  if actor is null or per_minute < 1 or per_hour < 1 then
    raise exception 'Invalid AI quota request';
  end if;

  -- Drop this user's finished windows so the table stays small.
  delete from public.supportos_ai_rate_windows
  where user_id = actor and window_start < hour_start - interval '1 hour';

  insert into public.supportos_ai_rate_windows as w (user_id, window_kind, window_start, request_count)
  values (actor, 'minute', minute_start, 1)
  on conflict (user_id, window_kind, window_start)
  do update set request_count = w.request_count + 1
  returning request_count into minute_used;

  insert into public.supportos_ai_rate_windows as w (user_id, window_kind, window_start, request_count)
  values (actor, 'hour', hour_start, 1)
  on conflict (user_id, window_kind, window_start)
  do update set request_count = w.request_count + 1
  returning request_count into hour_used;

  if hour_used > per_hour then
    -- A refused request does not use up quota.
    update public.supportos_ai_rate_windows set request_count = request_count - 1
    where user_id = actor and ((window_kind = 'minute' and window_start = minute_start) or (window_kind = 'hour' and window_start = hour_start));
    return jsonb_build_object('allowed', false, 'retry_after', ceil(extract(epoch from hour_start + interval '1 hour' - now()))::integer);
  end if;
  if minute_used > per_minute then
    update public.supportos_ai_rate_windows set request_count = request_count - 1
    where user_id = actor and ((window_kind = 'minute' and window_start = minute_start) or (window_kind = 'hour' and window_start = hour_start));
    return jsonb_build_object('allowed', false, 'retry_after', ceil(extract(epoch from minute_start + interval '1 minute' - now()))::integer);
  end if;
  return jsonb_build_object('allowed', true, 'retry_after', 0);
end;
$$;

revoke all on function public.supportos_ai_take_quota(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.supportos_ai_take_quota(uuid, integer, integer) to service_role;
