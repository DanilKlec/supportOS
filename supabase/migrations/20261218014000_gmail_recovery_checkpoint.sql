-- Keep large catch-up work bounded per run without publishing a premature Gmail history ID.
create table if not exists public.supportos_mail_recovery (
  mailbox_id uuid primary key references public.supportos_mailboxes(id) on delete cascade,
  base_history_id text check (base_history_id is null or base_history_id ~ '^[0-9]{1,30}$'),
  target_history_id text not null check (target_history_id ~ '^[0-9]{1,30}$'),
  from_epoch bigint not null check (from_epoch >= 0),
  before_epoch bigint not null check (before_epoch > from_epoch),
  page_token text not null default '' check (length(page_token) <= 4000),
  pages integer not null default 0 check (pages between 0 and 5000),
  restarts integer not null default 0 check (restarts between 0 and 3),
  updated_at timestamptz not null default now()
);
alter table public.supportos_mail_recovery enable row level security;
revoke all on public.supportos_mail_recovery from public, anon, authenticated;
grant select, insert, update, delete on public.supportos_mail_recovery to service_role;

create or replace function public.supportos_mail_recovery_start(
  mail_box uuid, base_cursor text, target_cursor text, span_from bigint, span_before bigint
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  active_cursor text;
  lease_deadline timestamptz;
  recovery public.supportos_mail_recovery;
begin
  select m.cases_history_id, m.cases_lock_until into active_cursor, lease_deadline
  from public.supportos_mailboxes m where m.id = mail_box for update;
  if not found or lease_deadline is null or lease_deadline <= now() or active_cursor is distinct from base_cursor then
    return null;
  end if;
  insert into public.supportos_mail_recovery as r (mailbox_id, base_history_id, target_history_id, from_epoch, before_epoch)
    values (mail_box, base_cursor, target_cursor, span_from, span_before)
  on conflict (mailbox_id) do update set base_history_id = excluded.base_history_id,
    target_history_id = excluded.target_history_id, from_epoch = excluded.from_epoch,
    before_epoch = excluded.before_epoch, page_token = '', pages = 0, restarts = 0, updated_at = now()
  where r.base_history_id is distinct from excluded.base_history_id;
  select * into recovery from public.supportos_mail_recovery r where r.mailbox_id = mail_box;
  return to_jsonb(recovery);
end;
$$;
revoke all on function public.supportos_mail_recovery_start(uuid, text, text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.supportos_mail_recovery_start(uuid, text, text, bigint, bigint) to service_role;

create or replace function public.supportos_mail_recovery_step(
  mail_box uuid, target_cursor text, current_page integer, current_token text,
  next_token text, items jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  active_cursor text;
  lease_deadline timestamptz;
  recovery public.supportos_mail_recovery;
  changed jsonb;
begin
  -- Lock in mailbox -> checkpoint order. The row, cursor and page are checked together.
  select m.cases_history_id, m.cases_lock_until into active_cursor, lease_deadline
  from public.supportos_mailboxes m where m.id = mail_box for update;
  if not found or lease_deadline is null or lease_deadline <= now() then
    return jsonb_build_object('accepted', false);
  end if;
  select * into recovery from public.supportos_mail_recovery r
  where r.mailbox_id = mail_box for update;
  if not found or recovery.target_history_id is distinct from target_cursor
    or recovery.base_history_id is distinct from active_cursor
    or recovery.pages is distinct from current_page
    or recovery.page_token is distinct from current_token then
    return jsonb_build_object('accepted', false);
  end if;
  if next_token is not null and (next_token = recovery.page_token or length(next_token) not between 1 and 4000 or current_page >= 4999) then
    raise exception 'invalid Gmail recovery page' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(to_jsonb(ingested)), '[]'::jsonb) into changed
  from public.supportos_mail_cases_ingest(mail_box, items, case when next_token is null then target_cursor end) ingested;

  if next_token is null then
    delete from public.supportos_mail_recovery r where r.mailbox_id = mail_box;
  else
    update public.supportos_mail_recovery r
    set page_token = next_token, pages = r.pages + 1, updated_at = now()
    where r.mailbox_id = mail_box;
    update public.supportos_mailboxes m set cases_lock_until = null where m.id = mail_box;
  end if;
  return jsonb_build_object('accepted', true, 'complete', next_token is null, 'changed', changed);
end;
$$;

revoke all on function public.supportos_mail_recovery_step(uuid, text, integer, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.supportos_mail_recovery_step(uuid, text, integer, text, text, jsonb) to service_role;

-- If Gmail invalidates a page token, replay idempotently inside the same fixed window.
-- Never reset the underlying history id and do not retry a broken pagination cycle forever.
create or replace function public.supportos_mail_recovery_restart(mail_box uuid, target_cursor text, invalid_token text)
returns boolean language plpgsql security invoker set search_path = ''
as $$
declare
  active_cursor text;
  lease_deadline timestamptz;
begin
  select m.cases_history_id, m.cases_lock_until into active_cursor, lease_deadline
  from public.supportos_mailboxes m where m.id = mail_box for update;
  if not found or lease_deadline is null or lease_deadline <= now() then return false; end if;
  update public.supportos_mail_recovery r
  set page_token = '', pages = 0, restarts = r.restarts + 1, updated_at = now()
  where r.mailbox_id = mail_box and r.target_history_id = target_cursor
    and r.base_history_id is not distinct from active_cursor
    and length(invalid_token) > 0 and r.page_token = invalid_token and r.restarts < 3;
  if not found then return false; end if;
  update public.supportos_mailboxes m set cases_lock_until = null where m.id = mail_box;
  return true;
end;
$$;
revoke all on function public.supportos_mail_recovery_restart(uuid, text, text) from public, anon, authenticated;
grant execute on function public.supportos_mail_recovery_restart(uuid, text, text) to service_role;
