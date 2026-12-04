-- Departments (Support, VIP and so on) group the shared mailboxes for everyone:
-- an agent sees the departments of the mailboxes they can open.
create table public.supportos_mail_departments (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  color smallint not null default 0 check (color between 0 and 31),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index supportos_mail_departments_name_idx on public.supportos_mail_departments (lower(btrim(name)));

alter table public.supportos_mailboxes
  add column department_id uuid references public.supportos_mail_departments(id) on delete set null;

create index supportos_mailboxes_department_idx on public.supportos_mailboxes (department_id);

alter table public.supportos_mail_departments enable row level security;
revoke all on public.supportos_mail_departments from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.supportos_mail_departments to service_role;

-- One department and its exact set of mailboxes, saved together.
create function public.supportos_mail_save_department(
  department uuid, department_name text, department_color smallint, mailbox_ids uuid[]
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved uuid;
begin
  insert into public.supportos_mail_departments as d (id, name, color)
  values (coalesce(department, gen_random_uuid()), btrim(department_name), department_color)
  on conflict (id) do update
    set name = excluded.name, color = excluded.color, updated_at = now()
  returning d.id into saved;
  update public.supportos_mailboxes
    set department_id = null
    where department_id = saved and not (id = any(mailbox_ids));
  update public.supportos_mailboxes
    set department_id = saved
    where id = any(mailbox_ids);
  return saved;
end;
$$;

revoke all on function public.supportos_mail_save_department(uuid, text, smallint, uuid[])
  from public, anon, authenticated;
grant execute on function public.supportos_mail_save_department(uuid, text, smallint, uuid[])
  to service_role;
