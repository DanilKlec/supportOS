-- Everyone can change their own name and avatar in My account.
-- Avatars live in a public Storage bucket under <user id>/<random id>.<ext>;
-- the server uploads them with the service key, so browsers get no write access.
alter table public.supportos_users
  add column if not exists avatar_path text
  check (avatar_path is null or avatar_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|png|jpeg)$');

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('avatars','avatars',true,262144,array['image/webp','image/png','image/jpeg'])
on conflict (id) do update set public=true,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

-- Access context also carries the avatar, so every screen that knows a user can show it.
create or replace function public.supportos_rbac_context(subject uuid)
returns jsonb language sql stable set search_path to '' as $$
 select jsonb_build_object('status',u.status,'display_name',u.display_name,'email',u.email,'version',u.version,
 'avatar_path',u.avatar_path,
 'roles',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name) order by r.id)
  from public.supportos_user_roles ur join public.supportos_roles r on r.id=ur.role_id where ur.user_id=u.id),'[]'::jsonb),
 'overrides',jsonb_build_object(
  'grant',coalesce((select jsonb_agg(p.permission_id order by p.permission_id) from public.supportos_user_permissions p where p.user_id=u.id and p.effect='grant'),'[]'::jsonb),
  'deny',coalesce((select jsonb_agg(p.permission_id order by p.permission_id) from public.supportos_user_permissions p where p.user_id=u.id and p.effect='deny'),'[]'::jsonb)),
 'permissions',case when u.status='active' then coalesce((select jsonb_agg(x order by x) from supportos_private.effective_permissions(u.id) x),'[]'::jsonb) else '[]'::jsonb end)
 from public.supportos_users u where u.id=subject;
$$;

-- Own name and avatar. "avatar" is optional: absent keeps the current one, null removes it.
-- Returns the previous avatar path so the server can delete the old file.
create or replace function public.supportos_update_own_profile(subject uuid, payload jsonb)
returns jsonb language plpgsql set search_path to '' as $function$
declare old_row public.supportos_users; name text; avatar text;
begin
 select * into old_row from public.supportos_users where id=subject for update;
 if not found or old_row.status<>'active' then raise exception using errcode='42501',message='Нет доступа'; end if;
 if jsonb_typeof(payload) is distinct from 'object' then raise exception 'Некорректные данные профиля'; end if;
 name:=coalesce(trim(payload->>'display_name'),old_row.display_name);
 if payload ? 'display_name' and (jsonb_typeof(payload->'display_name') is distinct from 'string' or length(name) not between 1 and 120) then
  raise exception 'Имя должно содержать от 1 до 120 символов'; end if;
 avatar:=case when payload ? 'avatar' then payload->>'avatar' else old_row.avatar_path end;
 if avatar is not null and avatar !~ ('^'||subject::text||'/[0-9a-f-]{36}\.(webp|png|jpeg)$') then raise exception 'Некорректный аватар'; end if;
 update public.supportos_users set display_name=name,avatar_path=avatar,version=version+1,updated_at=now() where id=subject;
 insert into public.supportos_access_audit(actor_id,actor_label,action,target_id,before_data,after_data)
 values(subject,old_row.email,'profile.update',subject::text,
  jsonb_build_object('display_name',old_row.display_name,'avatar',old_row.avatar_path is not null),
  jsonb_build_object('display_name',name,'avatar',avatar is not null));
 return jsonb_build_object('display_name',name,'avatar_path',avatar,'previous_avatar',
  case when old_row.avatar_path is distinct from avatar then old_row.avatar_path end);
end $function$;
revoke all on function public.supportos_update_own_profile(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.supportos_update_own_profile(uuid,jsonb) to service_role;
