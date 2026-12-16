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

-- 5. Where each person is: on the line, break, training or off shift.
-- Automatic assignment of letters skips people who are not on the line.
create table if not exists public.supportos_work_status (
  user_id uuid primary key references public.supportos_users(id) on delete cascade,
  status text not null default 'online' check (status in ('online', 'break', 'training', 'offline')),
  note text not null default '' check (length(note) <= 120),
  since timestamptz not null default now()
);
alter table public.supportos_work_status enable row level security;
revoke all on public.supportos_work_status from public, anon, authenticated;
grant select on public.supportos_work_status to service_role;

create or replace function public.supportos_work_status_set(p_user uuid, p_status text, p_note text)
returns void language sql security definer set search_path = '' as $$
  insert into public.supportos_work_status (user_id, status, note, since)
  values (p_user, p_status, left(coalesce(p_note, ''), 120), now())
  on conflict (user_id) do update
    set note = excluded.note,
        since = case when public.supportos_work_status.status = excluded.status
                     then public.supportos_work_status.since else excluded.since end,
        status = excluded.status;
$$;
revoke all on function public.supportos_work_status_set(uuid, text, text) from public, anon, authenticated;
grant execute on function public.supportos_work_status_set(uuid, text, text) to service_role;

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
