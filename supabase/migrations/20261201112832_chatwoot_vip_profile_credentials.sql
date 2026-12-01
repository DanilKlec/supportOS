alter table public.supportos_chatwoot_vip_profiles
  add column sealed_token text check (char_length(sealed_token) between 58 and 720);

grant update (sealed_token) on public.supportos_chatwoot_vip_profiles to service_role;
