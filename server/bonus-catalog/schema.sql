-- Apply to the company PostgreSQL using a migration owner, not either runtime role.
begin;
create schema if not exists supportos_bonus;
revoke all on schema supportos_bonus from public;

create table if not exists supportos_bonus.slack_cursor (
 workspace_id text not null,
 channel_id text not null,
 last_ts text not null check (last_ts ~ '^[0-9]{10,12}\.[0-9]{6}$'),
 updated_at timestamptz not null default now(),
 primary key (workspace_id, channel_id)
);
create table if not exists supportos_bonus.slack_import (
 id uuid primary key default gen_random_uuid(),
 workspace_id text not null,
 channel_id text not null,
 message_ts text not null,
 slack_user_id text not null,
 command text not null check (command in ('bonus', 'undo', 'stats', 'help')),
 outcome text not null check (outcome in ('accepted', 'rejected')),
 affected integer not null default 0 check (affected >= 0),
 created_at timestamptz not null default now(),
 unique (workspace_id, channel_id, message_ts)
);
create table if not exists supportos_bonus.bonus (
 id uuid primary key default gen_random_uuid(),
 import_id uuid not null references supportos_bonus.slack_import(id),
 project text not null check (project ~ '^[A-Z0-9][A-Z0-9_-]{0,29}$'),
 name text not null check (char_length(trim(name)) between 1 and 180),
 segment text not null default '' check (char_length(segment) <= 180),
 bonus_type text not null check (char_length(trim(bonus_type)) between 1 and 80),
 date_start date,
 date_end date,
 fields jsonb not null default '{}'::jsonb check (jsonb_typeof(fields) = 'object'),
 archived_at timestamptz,
 archived_by_import uuid references supportos_bonus.slack_import(id),
 created_at timestamptz not null default now(),
 check ((date_start is null and date_end is null) or (date_start is not null and date_end is not null and date_start <= date_end))
);
create index if not exists supportos_bonus_browse on supportos_bonus.bonus(project, created_at desc);
create index if not exists supportos_bonus_import on supportos_bonus.bonus(import_id);
create unique index if not exists supportos_bonus_live_unique on supportos_bonus.bonus
 (project, lower(trim(name)), lower(trim(bonus_type)), lower(trim(segment)),
  coalesce(date_start, date '0001-01-01'), coalesce(date_end, date '9999-12-31'))
 where archived_at is null;
-- Match Apps Script: within a project, same named dated promotion is a duplicate.
create unique index if not exists supportos_bonus_legacy_dated_unique on supportos_bonus.bonus
 (project, lower(trim(name)), date_start)
 where archived_at is null and date_start is not null;
revoke all on all tables in schema supportos_bonus from public;
commit;
