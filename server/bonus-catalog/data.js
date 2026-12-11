import pg from 'pg';

const pools = new Map();
export function bonusPool(kind = 'reader', env = process.env) {
 const key = kind === 'worker' ? 'BONUS_BOT_DATABASE_URL' : 'BONUS_CATALOG_DATABASE_URL';
 const uri = env[key];
 if (!uri) throw Object.assign(new Error('Хранилище справочника бонусов не настроено.'), { status: 503 });
 let pool = pools.get(kind);
 if (!pool) {
  pool = new pg.Pool({ connectionString: uri, max: kind === 'worker' ? 1 : 3,
   connectionTimeoutMillis: 5_000, idleTimeoutMillis: 15_000, statement_timeout: 10_000 });
  // pg emits idle socket errors outside the request promise; don't output DSNs or data.
  pool.on('error', () => console.warn('bonus_catalog_database_idle_error'));
  pools.set(kind, pool);
 }
 return pool;
}
export const bonusStatuses = ['active', 'upcoming', 'expired', 'archived'];
const statuses = new Set(bonusStatuses);
const invalid = (message) => Object.assign(new Error(message), { status: 400 });

export function readFilters(url) {
 const { searchParams: p } = url;
 const project = (p.get('project') ?? '').trim().toUpperCase();
 const type = (p.get('type') ?? '').trim();
 const status = (p.get('status') ?? '').trim();
 const search = (p.get('search') ?? '').trim();
 const bounded = (key, defaultValue, min, max) => {
  const raw = p.get(key);
  if (raw === null || raw === '') return defaultValue;
  const n = Number(raw);
  if (!/^\d{1,6}$/.test(raw) || !Number.isInteger(n) || n < min || n > max) throw invalid('Некорректные параметры страницы.');
  return n;
 };
 if ((project && !/^[A-Z0-9][A-Z0-9_-]{0,29}$/.test(project)) || type.length > 80 || search.length > 150 || (status && !statuses.has(status))) throw invalid('Некорректные фильтры справочника.');
 return { project, type, status, search: search ? '%' + search.replace(/[\\%_]/g, '\\$&') + '%' : '', limit: bounded('limit', 30, 1, 100), offset: bounded('offset', 0, 0, 100000) };
}

export async function readCatalog(pool, { project, type, status, search, limit, offset }) {
 const { rows: [row] } = await pool.query(`
  with catalog as (
   select id, project, name, segment, bonus_type, date_start::text, date_end::text, fields, created_at,
    case when archived_at is not null then 'archived'
         when date_start > (now() at time zone 'UTC')::date then 'upcoming'
         when date_end < (now() at time zone 'UTC')::date then 'expired'
         else 'active' end as status
   from supportos_bonus.bonus
  ), filtered as (
   select * from catalog
   where ($1 = '' or project = $1)
     and ($2 = '' or bonus_type = $2)
     and (case when $3 = '' then status <> 'archived' else status = $3 end)
     and ($4 = '' or concat_ws(' ', name, project, segment, bonus_type, fields::text) ilike $4)
  ), page as (
   select * from filtered order by created_at desc, id desc limit $5 offset $6
  )
  select (select count(*)::int from filtered) total,
   coalesce((select jsonb_agg(to_jsonb(page) order by created_at desc,id desc) from page),'[]') items,
   coalesce((select jsonb_agg(project order by project) from (select distinct project from catalog) p),'[]') projects,
   coalesce((select jsonb_agg(bonus_type order by bonus_type) from (select distinct bonus_type from catalog) t),'[]') types
 `, [project, type, status, search, limit, offset]);
 return row;
}

export async function storeBonusRows(client, importId, bonuses) {
 const { rowCount } = await client.query(`
 insert into supportos_bonus.bonus(import_id, project, name, segment, bonus_type, date_start, date_end, fields)
 select $1, project, name, segment, bonus_type, date_start, date_end, fields
 from jsonb_to_recordset($2::jsonb)
 as input(project text, name text, segment text, bonus_type text, date_start date, date_end date, fields jsonb)
 on conflict do nothing
 `, [importId, JSON.stringify(bonuses)]);
 return rowCount;
}

export async function undoLastBonusBatch(client, user, channel, workspace, currentImport) {
 const { rowCount } = await client.query(`
  update supportos_bonus.bonus b
  set archived_at = now(), archived_by_import = $4
  where b.archived_at is null and b.import_id = (
   select i.id from supportos_bonus.slack_import i
   where i.slack_user_id = $1 and i.channel_id = $2 and i.workspace_id = $3 and i.command = 'bonus'
     and i.outcome = 'accepted' and i.affected > 0
     and exists (select 1 from supportos_bonus.bonus active where active.import_id = i.id and active.archived_at is null)
   order by i.message_ts::numeric desc limit 1
  )
 `, [user, channel, workspace, currentImport]);
 return rowCount;
}

export async function readStats(client) {
 const { rows: [row] } = await client.query(`
  with catalog as (
   select project, created_at, case when archived_at is not null then 'archived'
         when date_start > (now() at time zone 'UTC')::date then 'upcoming'
         when date_end < (now() at time zone 'UTC')::date then 'expired'
         else 'active' end as status
   from supportos_bonus.bonus
  )
  select count(*) filter (where status = 'active')::int as active,
   count(*) filter (where status = 'expired')::int as expired,
   count(*) filter (where status = 'upcoming')::int as upcoming,
   count(*) filter (where status = 'archived')::int as archived,
   count(*) filter (where created_at >= now() - interval '7 days' and status <> 'archived')::int as week,
   count(*) filter (where created_at >= now() - interval '30 days' and status <> 'archived')::int as month,
   coalesce((select jsonb_object_agg(project, count) from (
    select project, count(*)::int as count from catalog where status = 'active' group by project
   ) active_projects), '{}') as by_project
  from catalog
 `);
 return row;
}
