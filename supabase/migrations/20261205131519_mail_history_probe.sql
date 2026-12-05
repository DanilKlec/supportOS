alter table public.supportos_mailboxes
  add column if not exists history_id text check (history_id is null or history_id ~ '^[0-9]{1,30}$');
comment on column public.supportos_mailboxes.history_id is 'Last Gmail historyId seen by the fast change probe; a different value means the mailbox changed.';
