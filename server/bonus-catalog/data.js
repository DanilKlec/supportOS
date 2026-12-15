import { config, db } from '../supabase-rest.js';

export const bonusStatuses = ['active', 'upcoming', 'ending', 'archive', 'expired', 'archived', 'all'];
const statuses = new Set(bonusStatuses);
const invalid = (message) => Object.assign(new Error(message), { status: 400 });
const rpc = (env, name, body) => db(env, 'rpc/' + name, body);
const like = (value) => value ? '%' + value.replace(/[\\%_]/g, '\\$&') + '%' : '';

export function readFilters(url) {
 const { searchParams: p } = url;
 const project = (p.get('project') ?? '').trim().toUpperCase();
 const type = (p.get('type') ?? '').trim();
 const status = (p.get('status') ?? '').trim();
 const search = (p.get('search') ?? '').trim();
 const direction = (p.get('direction') ?? '').trim();
 const section = (p.get('section') ?? '').trim();
 const sort = (p.get('sort') ?? '').trim();
 const bounded = (key, defaultValue, min, max) => {
  const raw = p.get(key);
  if (raw === null || raw === '') return defaultValue;
  const n = Number(raw);
  if (!/^\d{1,6}$/.test(raw) || !Number.isInteger(n) || n < min || n > max) throw invalid('Некорректные параметры страницы.');
  return n;
 };
 if ((project && !/^[A-Z0-9][A-Z0-9_-]{0,29}$/.test(project)) || type.length > 80 || search.length > 150 || (status && !statuses.has(status))
  || !['', 'casino', 'sport'].includes(direction) || !['', 'vip', 'nodep'].includes(section) || !['', 'ending', 'oldest'].includes(sort)) throw invalid('Некорректные фильтры справочника.');
 return { project, type, status, search: like(search), direction, section, sort, limit: bounded('limit', 30, 1, 100), offset: bounded('offset', 0, 0, 100000) };
}

export function readHistoryFilters(url) {
 const p = url.searchParams;
 const bonus = (p.get('bonus') ?? '').trim();
 const search = (p.get('search') ?? '').trim();
 const offset = Number(p.get('offset') ?? 0);
 if ((bonus && !/^[0-9a-f-]{36}$/i.test(bonus)) || search.length > 150 || !Number.isInteger(offset) || offset < 0 || offset > 100000) throw invalid('Некорректные фильтры журнала.');
 return { bonus: bonus || null, search: like(search), limit: 50, offset };
}

/** Supabase access for the catalogue. Every call runs as service_role on the server. */
export function bonusStore(env = config()) {
 const store = {
  read: (f) => rpc(env, 'supportos_bonus_catalog_read', {
   p_project: f.project, p_type: f.type, p_status: f.status, p_search: f.search, p_limit: f.limit, p_offset: f.offset,
   p_direction: f.direction ?? '', p_section: f.section ?? '', p_sort: f.sort ?? '',
  }),
  history: (f) => rpc(env, 'supportos_bonus_history_read', { p_bonus: f.bonus, p_search: f.search, p_limit: f.limit, p_offset: f.offset }),
  save: (id, row, actor) => rpc(env, 'supportos_bonus_save', { p_id: id, p_row: row, p_actor: actor.id, p_actor_name: actor.name }),
  setArchived: (id, archived, actor) => rpc(env, 'supportos_bonus_set_archived', { p_id: id, p_archived: archived, p_actor: actor.id, p_actor_name: actor.name }),
  remove: (id, actor) => rpc(env, 'supportos_bonus_delete', { p_id: id, p_actor: actor.id, p_actor_name: actor.name }),
  purge: (before, actor) => rpc(env, 'supportos_bonus_purge_archive', { p_before: before, p_actor: actor.id, p_actor_name: actor.name }),
  claim: ({ workspace, channel, ts, user, command }) => rpc(env, 'supportos_bonus_claim', {
   p_workspace: workspace, p_channel: channel, p_ts: ts, p_user: user, p_command: command,
  }),
  finish: (importId, outcome, affected = 0) => rpc(env, 'supportos_bonus_finish', { p_import: importId, p_outcome: outcome, p_affected: affected }),
  store: (importId, rows) => rpc(env, 'supportos_bonus_store', { p_import: importId, p_rows: rows }),
  undo: (importId) => rpc(env, 'supportos_bonus_undo', { p_import: importId }),
  pollSecretOk: (secret) => rpc(env, 'supportos_bonus_poll_secret_ok', { p_secret: secret }),
  stats: () => rpc(env, 'supportos_bonus_stats', {}),
  /** Newest command already taken from this channel; polling continues after it. */
  lastTs: async (workspace, channel) => {
   const rows = await db(env, `supportos_bonus_imports?select=message_ts&workspace_id=eq.${encodeURIComponent(workspace)}&channel_id=eq.${encodeURIComponent(channel)}&order=created_at.desc&limit=20`);
   return (Array.isArray(rows) ? rows : []).map((r) => r.message_ts).sort((a, b) => Number(b) - Number(a))[0] ?? null;
  },
  /** Project codes of bonuses running on the given day, one entry per bonus. */
  activeProjects: async (day) => {
   const rows = await db(env, `supportos_bonus_catalog?select=project&archived_at=is.null&and=(or(date_start.is.null,date_start.lte.${day}),or(date_end.is.null,date_end.gte.${day}))&limit=10000`);
   return (Array.isArray(rows) ? rows : []).map((r) => r.project);
  },
  /** Message templates for «Сформировать». */
  templates: () => db(env, 'supportos_bonus_templates?select=id,kind,name,body,project,position,updated_by_name,updated_at&order=kind.asc,position.asc,name.asc&limit=500'),
  saveTemplate: async (id, row, actor) => {
   const values = { ...row, updated_by: actor.id, updated_by_name: actor.name, updated_at: new Date().toISOString() };
   const rows = id
    ? await db(env, `supportos_bonus_templates?id=eq.${id}`, values, 'PATCH', { returnRows: true })
    : await db(env, 'supportos_bonus_templates', values, 'POST', { returnRows: true });
   return Array.isArray(rows) ? rows[0] ?? null : null;
  },
  deleteTemplate: async (id) => {
   const rows = await db(env, `supportos_bonus_templates?id=eq.${id}`, undefined, 'DELETE', { returnRows: true });
   return Array.isArray(rows) && rows.length > 0;
  },
  /** BonusHub's project list: code, name, B2C/B2B and currency table. Empty until its migration runs. */
  bonusProjects: async () => {
   try { return (await db(env, 'supportos_bonus_projects?select=code,name,group,currency_table,archived&order=code.asc&limit=1000')) ?? []; }
   catch (error) { if (error.storageCode === 'PGRST205') return []; throw error; }
  },
  saveBonusProject: async (code, row, actor) => {
   const values = { ...row, updated_by: actor.id, updated_by_name: actor.name, updated_at: new Date().toISOString() };
   const updated = await db(env, `supportos_bonus_projects?code=eq.${encodeURIComponent(code)}`, values, 'PATCH', { returnRows: true });
   if (Array.isArray(updated) && updated.length) return updated[0];
   const created = await db(env, 'supportos_bonus_projects', { ...values, code }, 'POST', { returnRows: true });
   return Array.isArray(created) ? created[0] ?? null : null;
  },
  /** Project codes and full names: the SupportOS project list plus BonusHub's codes and names. */
  projects: async () => {
   const [rows, bonus] = await Promise.all([db(env, 'supportos_projects?select=name,slug&limit=1000'), store.bonusProjects()]);
   return [...(Array.isArray(rows) ? rows : []), ...bonus.map((p) => ({ name: p.name, slug: p.code }))];
  },
 };
 return store;
}
