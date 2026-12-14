import { requireUser } from '../_auth.js';
import { readBytes } from '../chatwoot/_body.js';
import { bonusStore, readFilters, readHistoryFilters } from './data.js';
import { normalizeManualBonus } from './manual.js';
import { projectCatalog } from './slack.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const badRequest = (message) => Object.assign(new Error(message), { status: 400 });
const actorOf = (user) => ({ id: user.id, name: (user.access?.display_name?.trim() || user.email?.trim() || 'Сотрудник').slice(0, 120) });

async function readJson(req) {
 if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
 try { return JSON.parse((await readBytes(req, 256 * 1024)).toString('utf8')); }
 catch (error) { throw error.status ? error : badRequest('Некорректный запрос.'); }
}

async function projectList(s) {
 const { projects, aliases } = projectCatalog(await s.projects());
 const names = new Map();
 for (const [name, code] of aliases) if (!names.has(code) && name.toUpperCase() !== code) names.set(code, name);
 return [...projects].sort().map((code) => ({ code, name: names.get(code) ?? '' }));
}

export function createBonusCatalogHandler({ authorize = requireUser, store = bonusStore } = {}) {
 return async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const send = (status, data) => { res.statusCode = status; res.end(JSON.stringify(data)); };
  if (req.method !== 'GET' && req.method !== 'POST') {
   res.setHeader('Allow', 'GET, POST');
   return send(405, { error: 'Метод не поддерживается.' });
  }
  try {
   const url = new URL(req.url ?? '/', 'http://localhost');
   if (req.method === 'GET') {
    await authorize(req, { permission: 'bonuses.read' });
    const view = url.searchParams.get('view');
    if (view === 'history') return send(200, await store().history(readHistoryFilters(url)));
    if (view === 'projects') return send(200, { projects: await projectList(store()) });
    return send(200, await store().read(readFilters(url)));
   }
   const user = await authorize(req, { permission: 'bonuses.write' });
   const body = await readJson(req);
   const s = store();
   const actor = actorOf(user);
   const id = body?.id ?? null;
   if (id !== null && !(typeof id === 'string' && uuid.test(id))) throw badRequest('Некорректный бонус.');
   switch (body?.action) {
    case 'save': {
     const projects = new Set((await projectList(s)).map((p) => p.code));
     const row = normalizeManualBonus(body.bonus, projects);
     const saved = await s.save(id, row, actor);
     return saved ? send(200, { bonus: saved }) : send(404, { error: 'Бонус не найден.' });
    }
    case 'archive':
    case 'restore': {
     if (!id) throw badRequest('Некорректный бонус.');
     const saved = await s.setArchived(id, body.action === 'archive', actor);
     return saved ? send(200, { bonus: saved }) : send(404, { error: 'Бонус не найден.' });
    }
    case 'delete': {
     if (!id) throw badRequest('Некорректный бонус.');
     return (await s.remove(id, actor)) ? send(200, { ok: true }) : send(404, { error: 'Бонус не найден.' });
    }
    case 'purge': {
     if (typeof body.before !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.before)) throw badRequest('Укажите дату.');
     return send(200, { deleted: await s.purge(body.before, actor) });
    }
    default:
     throw badRequest('Неизвестное действие.');
   }
  } catch (error) {
   if (error.storageCode === '23505') return send(409, { error: 'Такой бонус уже есть: тот же проект, название и даты.' });
   if (error.status && error.status < 500) return send(error.status, { error: error.message });
   console.warn('bonus_catalog_request_failed');
   // A missing table or function means the migration has not been run yet.
   if (error.storageCode === 'PGRST202' || error.storageCode === 'PGRST205') return send(503, { error: 'Справочник бонусов ещё не обновлён в базе: выполните миграции bonus_catalog.' });
   return send(503, { error: 'Справочник бонусов временно недоступен.' });
  }
 };
}
export default createBonusCatalogHandler();
