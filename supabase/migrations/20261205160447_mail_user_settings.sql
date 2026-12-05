create table public.supportos_mail_user_settings (
  user_id uuid primary key references public.supportos_users(id) on delete cascade,
  show_images boolean not null default true,
  updated_at timestamptz not null default now()
);
comment on table public.supportos_mail_user_settings is 'Personal mail reading settings; images in letters are shown unless the agent turned them off.';
alter table public.supportos_mail_user_settings enable row level security;
revoke all on public.supportos_mail_user_settings from public, anon, authenticated, service_role;
grant select, insert, update on public.supportos_mail_user_settings to service_role;
