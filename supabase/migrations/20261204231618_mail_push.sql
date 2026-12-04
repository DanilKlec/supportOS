-- Gmail push (Pub/Sub): when the mailbox's watch ends, on which topic, and when
-- Gmail last reported a change. The mail screens re-read a mailbox after a push.
alter table public.supportos_mailboxes
  add column watch_expires_at timestamptz,
  add column watch_topic text check (watch_topic is null or char_length(watch_topic) <= 300),
  add column pushed_at timestamptz;

create index supportos_mailboxes_pushed_at_idx on public.supportos_mailboxes (pushed_at desc nulls last);
