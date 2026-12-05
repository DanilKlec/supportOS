-- Team-wide order of the Gmail folders in the mail sidebar (Inbox, Starred, Sent…).
-- Whoever has 'mail.folders.manage' changes it, and everyone sees the same order.
create table public.supportos_mail_team_settings (
  singleton boolean primary key default true check (singleton),
  folder_order text[] not null default '{}'::text[]
    check (cardinality(folder_order) <= 32),
  updated_by uuid references public.supportos_users(id) on delete set null,
  updated_at timestamptz not null default now()
);
comment on table public.supportos_mail_team_settings is 'Mail settings shared by the whole team; folder_order lists Gmail system folder ids top to bottom.';
insert into public.supportos_mail_team_settings default values;
create index supportos_mail_team_settings_updated_by_idx on public.supportos_mail_team_settings(updated_by);
alter table public.supportos_mail_team_settings enable row level security;
revoke all on public.supportos_mail_team_settings from public, anon, authenticated, service_role;
grant select, update on public.supportos_mail_team_settings to service_role;

-- QC arranges the mail menu together with admins and Creator.
insert into public.supportos_role_permissions(role_id, permission_id)
select 'qc', 'mail.folders.manage'
where exists(select 1 from public.supportos_roles where id = 'qc')
on conflict do nothing;
