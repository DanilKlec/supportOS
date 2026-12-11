import { config, db } from '../supabase-rest.js';

export const bonusStatuses = ['active', 'upcoming', 'expired', 'archived'];
const statuses = new Set(bonusStatuses);
const invalid = (message) => Object.assign(new Error(message), { status: 400 });
const rpc = (env, name, body) => db(env, 'rpc/' + name, body);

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

/** Supabase access for the catalogue. Every call runs as service_role on the server. */
export function bonusStore(env = config()) {
 return {
  read: ({ project, type, status, search, limit, offset }) => rpc(env, 'supportos_bonus_catalog_read', {
   p_project: project, p_type: type, p_status: status, p_search: search, p_limit: limit, p_offset: offset,
  }),
  claim: ({ workspace, channel, ts, user, command }) => rpc(env, 'supportos_bonus_claim', {
   p_workspace: workspace, p_channel: channel, p_ts: ts, p_user: user, p_command: command,
  }),
  finish: (importId, outcome, affected = 0) => rpc(env, 'supportos_bonus_finish', { p_import: importId, p_outcome: outcome, p_affected: affected }),
  store: (importId, rows) => rpc(env, 'supportos_bonus_store', { p_import: importId, p_rows: rows }),
  undo: (importId) => rpc(env, 'supportos_bonus_undo', { p_import: importId }),
  stats: () => rpc(env, 'supportos_bonus_stats', {}),
  /** Project codes and full names from the SupportOS project list. */
  projects: () => db(env, 'supportos_projects?select=name,slug&limit=1000'),
 };
}
