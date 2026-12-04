-- Who works on a mail thread and where it stands. Gmail stays the source of
-- the messages; SupportOS only keeps the queue state next to the thread id.
create table public.supportos_mail_threads (
  mailbox_id uuid not null references public.supportos_mailboxes(id) on delete cascade,
  gmail_thread_id text not null check (char_length(gmail_thread_id) between 1 and 1600 and gmail_thread_id ~ '^[a-zA-Z0-9_-]+$'),
  status text not null default 'open' check (status in ('open', 'pending', 'closed')),
  assignee_id uuid references public.supportos_users(id) on delete set null,
  assigned_at timestamptz,
  updated_by uuid references public.supportos_users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (mailbox_id, gmail_thread_id)
);

create index supportos_mail_threads_assignee_idx on public.supportos_mail_threads (assignee_id, status);
create index supportos_mail_threads_updated_by_idx on public.supportos_mail_threads (updated_by);

alter table public.supportos_mail_threads enable row level security;
revoke all on public.supportos_mail_threads from public, anon, authenticated, service_role;
grant select, insert, update on public.supportos_mail_threads to service_role;

-- One atomic step for "take", "transfer" and "change status". With
-- check_expected the change applies only while the assignee is still the one
-- the agent saw, so two agents cannot both take the same letter.
create function public.supportos_mail_update_thread(
  mail_box uuid,
  thread_id text,
  actor uuid,
  change_assignee boolean,
  new_assignee uuid,
  new_status text,
  check_expected boolean,
  expected_assignee uuid
)
returns table (status text, assignee_id uuid, conflict boolean)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_row public.supportos_mail_threads;
begin
  if new_status is not null and new_status not in ('open', 'pending', 'closed') then
    raise exception 'invalid mail thread status' using errcode = '22023';
  end if;
  insert into public.supportos_mail_threads (mailbox_id, gmail_thread_id, updated_by)
  values (mail_box, thread_id, actor)
  on conflict do nothing;
  select * into current_row
  from public.supportos_mail_threads t
  where t.mailbox_id = mail_box and t.gmail_thread_id = thread_id
  for update;
  if check_expected and current_row.assignee_id is distinct from expected_assignee then
    return query select current_row.status, current_row.assignee_id, true;
    return;
  end if;
  update public.supportos_mail_threads t
  set assignee_id = case when change_assignee then new_assignee else t.assignee_id end,
      assigned_at = case
        when change_assignee and new_assignee is distinct from t.assignee_id then now()
        else t.assigned_at end,
      status = coalesce(new_status, t.status),
      updated_by = actor,
      updated_at = now()
  where t.mailbox_id = mail_box and t.gmail_thread_id = thread_id
  returning t.status, t.assignee_id into current_row.status, current_row.assignee_id;
  return query select current_row.status, current_row.assignee_id, false;
end;
$$;

revoke all on function public.supportos_mail_update_thread(uuid, text, uuid, boolean, uuid, text, boolean, uuid) from public, anon, authenticated;
grant execute on function public.supportos_mail_update_thread(uuid, text, uuid, boolean, uuid, text, boolean, uuid) to service_role;
