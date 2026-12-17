-- Faster queues: the server syncs mail and Zammad once a minute in the background,
-- and Supabase Realtime tells the open screens the moment something changed.
-- The screens no longer ask the server every 15-30 seconds. Safe to run again.
-- Run in the SQL Editor of the production project.

-- 1. Last run of the background timer. While it is fresh, screens only read the database.
create table if not exists public.supportos_background_runs (
  name text primary key check (length(name) <= 60),
  ran_at timestamptz not null default now(),
  ok boolean not null default true,
  note text not null default '' check (length(note) <= 600)
);
alter table public.supportos_background_runs enable row level security;
revoke all on public.supportos_background_runs from public, anon, authenticated;
grant select, insert, update on public.supportos_background_runs to service_role;

create or replace function public.supportos_background_run_done(p_name text, p_ok boolean, p_note text)
returns void language sql security definer set search_path = '' as $$
  insert into public.supportos_background_runs (name, ran_at, ok, note)
  values (left(p_name, 60), now(), coalesce(p_ok, false), left(coalesce(p_note, ''), 600))
  on conflict (name) do update set ran_at = excluded.ran_at, ok = excluded.ok, note = excluded.note;
$$;
revoke all on function public.supportos_background_run_done(text, boolean, text) from public, anon, authenticated;
grant execute on function public.supportos_background_run_done(text, boolean, text) to service_role;

-- The timer's secret lives only in Vault; the server checks the timer's header here.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'work_tick_secret') then
    perform vault.create_secret(gen_random_uuid()::text || gen_random_uuid()::text, 'work_tick_secret');
  end if;
end;
$$;

create or replace function public.supportos_work_tick_secret_ok(p_secret text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(length(p_secret) >= 24, false) and exists (
    select 1 from vault.decrypted_secrets
    where name = 'work_tick_secret' and decrypted_secret = p_secret
  );
$$;
revoke all on function public.supportos_work_tick_secret_ok(text) from public, anon, authenticated;
grant execute on function public.supportos_work_tick_secret_ok(text) to service_role;

-- 2. Realtime: a bare "something changed" signal, no data. The screen then re-reads
-- through the server with the person's own rights.
create or replace function private.supportos_is_active_user()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.supportos_users u
    where u.id = (select auth.uid()) and u.status = 'active'
  );
$$;
revoke all on function private.supportos_is_active_user() from public, anon, authenticated;
grant execute on function private.supportos_is_active_user() to authenticated;

drop policy if exists supportos_work_updates_read on realtime.messages;
create policy supportos_work_updates_read
  on realtime.messages
  for select
  to authenticated
  using (
    extension = 'broadcast'
    and (
      (realtime.topic() = 'supportos:work' and private.supportos_is_active_user())
      or realtime.topic() = 'supportos:user:' || (select auth.uid())::text
    )
  );

-- One signal per statement: a sync that writes a hundred rows sends one message.
create or replace function private.broadcast_supportos_work_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(jsonb_build_object('kind', tg_argv[0]), 'work_changed', 'supportos:work', true);
  return null;
end;
$$;
revoke all on function private.broadcast_supportos_work_change() from public, anon, authenticated;

do $$
declare
  item record;
begin
  for item in
    select * from (values
      ('supportos_mail_threads', 'mail'),
      ('supportos_mail_case_messages', 'mail'),
      ('supportos_zammad_tickets', 'tickets'),
      ('supportos_zammad_articles', 'tickets'),
      ('supportos_tickets', 'tickets'),
      ('supportos_ticket_events', 'tickets')
    ) as t(tbl, kind)
  loop
    if to_regclass('public.' || item.tbl) is not null then
      execute format('drop trigger if exists supportos_work_broadcast on public.%I', item.tbl);
      execute format(
        'create trigger supportos_work_broadcast after insert or update or delete on public.%I
           for each statement execute function private.broadcast_supportos_work_change(%L)',
        item.tbl, item.kind);
    end if;
  end loop;
end;
$$;

-- Personal notices (a ticket you created was solved, you were mentioned) go to that person only.
create or replace function private.broadcast_supportos_notice()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{"kind":"notice"}'::jsonb, 'notice', 'supportos:user:' || new.user_id::text, true);
  return null;
end;
$$;
revoke all on function private.broadcast_supportos_notice() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.supportos_zammad_notices') is not null then
    drop trigger if exists supportos_notice_broadcast on public.supportos_zammad_notices;
    create trigger supportos_notice_broadcast after insert on public.supportos_zammad_notices
      for each row execute function private.broadcast_supportos_notice();
  end if;
end;
$$;

-- 3. The timer itself (pg_cron + pg_net, both already on for the bonus catalogue).
-- Change the address if production moves to another domain.
select cron.unschedule('supportos-work-tick')
where exists (select 1 from cron.job where jobname = 'supportos-work-tick');
select cron.schedule('supportos-work-tick', '* * * * *', $$
  select net.http_post(
    url := 'https://support-os-psi.vercel.app/api/work/tick',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'work_tick_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$$);
-- To stop: select cron.unschedule('supportos-work-tick');
-- The screens then go back to syncing on their own within 2.5 minutes.

-- 4. Shift hand-over: a note and the open items the person leaves for the next shift.
create table if not exists public.supportos_shift_handovers (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.supportos_users(id) on delete cascade,
  team_ids text[] not null default '{}',
  note text not null default '' check (length(note) <= 4000),
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 100),
  read_by uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists supportos_shift_handovers_created on public.supportos_shift_handovers (created_at desc);
create index if not exists supportos_shift_handovers_teams on public.supportos_shift_handovers using gin (team_ids);
create index if not exists supportos_shift_handovers_author on public.supportos_shift_handovers (author_id);
alter table public.supportos_shift_handovers enable row level security;
revoke all on public.supportos_shift_handovers from public, anon, authenticated;
grant select, insert on public.supportos_shift_handovers to service_role;

create or replace function public.supportos_shift_handover_read(p_id uuid, p_user uuid)
returns void language sql security definer set search_path = '' as $$
  update public.supportos_shift_handovers
  set read_by = array_append(read_by, p_user)
  where id = p_id and not (p_user = any(read_by));
$$;
revoke all on function public.supportos_shift_handover_read(uuid, uuid) from public, anon, authenticated;
grant execute on function public.supportos_shift_handover_read(uuid, uuid) to service_role;

-- 5. Where each person is and which channels they take. The status (on the line, break,
-- training, off shift) says whether they work now; the channels say what comes to them:
-- "mail" — letters are assigned to them automatically, "chats" — they want chats (the chat
-- intake itself is Chatwoot's switch, set together with this one). A shift lead changes
-- the channels of the team, for example two people on mail and five on chats.
create table if not exists public.supportos_work_status (
  user_id uuid primary key references public.supportos_users(id) on delete cascade,
  status text not null default 'online' check (status in ('online', 'break', 'training', 'offline')),
  note text not null default '' check (length(note) <= 120),
  since timestamptz not null default now()
);
alter table public.supportos_work_status
  add column if not exists chats boolean not null default true,
  add column if not exists mail boolean not null default true,
  add column if not exists changed_by uuid references public.supportos_users(id) on delete set null;
create index if not exists supportos_work_status_changed_by on public.supportos_work_status (changed_by);
alter table public.supportos_work_status enable row level security;
revoke all on public.supportos_work_status from public, anon, authenticated;
grant select on public.supportos_work_status to service_role;

drop function if exists public.supportos_work_status_set(uuid, text, text);
-- A null argument keeps what is there.
create or replace function public.supportos_work_status_set(
  p_user uuid, p_status text, p_note text, p_chats boolean, p_mail boolean, p_by uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.supportos_work_status (user_id, status, note, since, chats, mail, changed_by)
  values (p_user, coalesce(p_status, 'online'), left(coalesce(p_note, ''), 120), now(),
          coalesce(p_chats, true), coalesce(p_mail, true), p_by)
  on conflict (user_id) do update
    set note = case when p_note is null then public.supportos_work_status.note else excluded.note end,
        since = case when p_status is null or public.supportos_work_status.status = p_status
                     then public.supportos_work_status.since else now() end,
        status = coalesce(p_status, public.supportos_work_status.status),
        chats = coalesce(p_chats, public.supportos_work_status.chats),
        mail = coalesce(p_mail, public.supportos_work_status.mail),
        changed_by = p_by;
$$;
revoke all on function public.supportos_work_status_set(uuid, text, text, boolean, boolean, uuid) from public, anon, authenticated;
grant execute on function public.supportos_work_status_set(uuid, text, text, boolean, boolean, uuid) to service_role;

-- Screens of the team refresh hand-overs and statuses at once.
do $$
begin
  drop trigger if exists supportos_work_broadcast on public.supportos_shift_handovers;
  create trigger supportos_work_broadcast after insert or update on public.supportos_shift_handovers
    for each statement execute function private.broadcast_supportos_work_change('shift');
  drop trigger if exists supportos_work_broadcast on public.supportos_work_status;
  create trigger supportos_work_broadcast after insert or update on public.supportos_work_status
    for each statement execute function private.broadcast_supportos_work_change('shift');
end;
$$;

-- 6. AI quality review of closed letters and chats. One review per conversation;
-- a manager agrees or disagrees with it.
create table if not exists public.supportos_quality_reviews (
  source_key text primary key check (length(source_key) <= 300 and source_key ~ '^(mail|chat):[A-Za-z0-9:_-]+$'),
  source text not null check (source in ('mail', 'chat')),
  agent_id uuid references public.supportos_users(id) on delete set null,
  title text not null default '' check (length(title) <= 200),
  player text not null default '' check (length(player) <= 200),
  closed_at timestamptz not null,
  skipped boolean not null default false,
  score smallint check (score between 0 and 100),
  flagged boolean not null default false,
  criteria jsonb not null default '{}'::jsonb check (jsonb_typeof(criteria) = 'object'),
  summary text not null default '' check (length(summary) <= 600),
  topic text not null default '' check (length(topic) <= 80),
  model text not null default '' check (length(model) <= 120),
  verdict text check (verdict in ('agree', 'disagree')),
  verdict_note text not null default '' check (length(verdict_note) <= 500),
  verdict_by uuid references public.supportos_users(id) on delete set null,
  verdict_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists supportos_quality_reviews_closed on public.supportos_quality_reviews (closed_at desc);
create index if not exists supportos_quality_reviews_agent on public.supportos_quality_reviews (agent_id, closed_at desc);
create index if not exists supportos_quality_reviews_created on public.supportos_quality_reviews (created_at);
create index if not exists supportos_quality_reviews_verdict_by on public.supportos_quality_reviews (verdict_by);
alter table public.supportos_quality_reviews enable row level security;
revoke all on public.supportos_quality_reviews from public, anon, authenticated;
grant select on public.supportos_quality_reviews to service_role;

-- Two runs at once review the same conversation only once: the first one stays.
create or replace function public.supportos_quality_review_save(p_review jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.supportos_quality_reviews
    (source_key, source, agent_id, title, player, closed_at, skipped, score, flagged, criteria, summary, topic, model)
  values (
    p_review->>'source_key', p_review->>'source', nullif(p_review->>'agent_id', '')::uuid,
    left(coalesce(p_review->>'title', ''), 200), left(coalesce(p_review->>'player', ''), 200),
    (p_review->>'closed_at')::timestamptz, coalesce((p_review->>'skipped')::boolean, false),
    (p_review->>'score')::smallint, coalesce((p_review->>'flagged')::boolean, false),
    coalesce(p_review->'criteria', '{}'::jsonb), left(coalesce(p_review->>'summary', ''), 600),
    left(coalesce(p_review->>'topic', ''), 80), left(coalesce(p_review->>'model', ''), 120))
  on conflict (source_key) do nothing;
$$;
revoke all on function public.supportos_quality_review_save(jsonb) from public, anon, authenticated;
grant execute on function public.supportos_quality_review_save(jsonb) to service_role;

create or replace function public.supportos_quality_verdict(p_key text, p_verdict text, p_note text, p_user uuid)
returns void language sql security definer set search_path = '' as $$
  update public.supportos_quality_reviews
  set verdict = p_verdict,
      verdict_note = case when p_verdict is null then '' else left(coalesce(p_note, ''), 500) end,
      verdict_by = case when p_verdict is null then null else p_user end,
      verdict_at = case when p_verdict is null then null else now() end
  where source_key = p_key;
$$;
revoke all on function public.supportos_quality_verdict(text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.supportos_quality_verdict(text, text, text, uuid) to service_role;
