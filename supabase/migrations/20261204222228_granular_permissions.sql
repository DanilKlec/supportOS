-- Separate permissions for chats, mail and tickets instead of one 'work', and
-- permissions for actions that the code used to grant by role name.
-- Every existing role keeps exactly what it could do before.
with added as (
 insert into public.supportos_permissions(id,name,description,creator_only) values
 ('chats.use','Чаты','Рабочее место чатов и очередь диалогов',false),
 ('chats.manage','Управление чатами','Проекты, маршрутизация и ответы во всех диалогах',false),
 ('chats.quality','Контроль качества чатов','Заметки по диалогам и настройка маршрутизации',false),
 ('mail.use','Рабочая почта','Ящики, к которым выдан доступ',false),
 ('mail.manage','Управление почтой','Все ящики, подключение ящиков и выдача доступа',false),
 ('mail.folders.manage','Папки и ярлыки почты','Создание и изменение папок и ярлыков',false),
 ('tickets.use','Тикеты','Создание тикетов и работа в очередях своих команд',false),
 ('tickets.manage','Управление тикетами','Все очереди, типы тикетов и команды',false),
 ('team.notices','Объявления команде','Публикация объявлений для всех сотрудников',false)
 on conflict(id) do nothing returning id
),
had as (
 select r.id role_id,
  exists(select 1 from public.supportos_role_permissions x where x.role_id=r.id and x.permission_id='work') work,
  exists(select 1 from public.supportos_role_permissions x where x.role_id=r.id and x.permission_id='users.manage') users_manage
 from public.supportos_roles r
)
insert into public.supportos_role_permissions(role_id,permission_id)
select h.role_id,a.id from had h cross join added a
where h.role_id='creator'
 or (h.work and a.id in ('chats.use','mail.use','tickets.use'))
 -- Granted by the role names admin/creator or by users.manage before.
 or (h.work and h.role_id='admin' and a.id in ('chats.manage','chats.quality','mail.folders.manage','team.notices'))
 or (h.users_manage and a.id in ('mail.manage','tickets.manage'))
 or (h.work and h.role_id='qc' and a.id in ('chats.quality','team.notices'))
on conflict do nothing;
