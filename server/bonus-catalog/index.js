import { requireUser } from '../_auth.js';
import { readBytes } from '../chatwoot/_body.js';
import { bonusStore, readFilters, readHistoryFilters } from './data.js';
import { parseSlackBonus, readLegacyConfig } from './legacy-rules.js';
import { normalizeManualBonus } from './manual.js';
import { BonusInputError } from './parse.js';
import { projectCatalog } from './slack.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const badRequest = (message) => Object.assign(new Error(message), { status: 400 });
const actorOf = (user) => ({ id: user.id, name: (user.access?.display_name?.trim() || user.email?.trim() || 'Сотрудник').slice(0, 120) });

async function readJson(req) {
 if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
 try { return JSON.parse((await readBytes(req, 256 * 1024)).toString('utf8')); }
 catch (error) { throw error.status ? error : badRequest('Некорректный запрос.'); }
}

/** Every valid project code; BonusHub's list adds its name, group and currency table. */
async function projectList(s) {
 const [{ projects, aliases }, bonus] = await Promise.all([s.projects().then((rows) => projectCatalog(rows)), s.bonusProjects?.() ?? []]);
 const names = new Map();
 for (const [name, code] of aliases) if (!names.has(code) && name.toUpperCase() !== code) names.set(code, name);
 const known = new Map(bonus.map((p) => [p.code, p]));
 return [...projects].sort().map((code) => {
  const p = known.get(code);
  return p
   ? { code, name: p.name, group: p.group, currency_table: p.currency_table, archived: p.archived }
   : { code, name: names.get(code) ?? '', group: '', currency_table: '', archived: false };
 });
}

const projectGroups = new Set(['B2C', 'B2B']);

/** A project as the form sends it: the code is fixed, the group is B2C or B2B. */
function normalizeProject(input) {
 const p = input && typeof input === 'object' ? input : {};
 const code = (typeof p.code === 'string' ? p.code : '').trim().toUpperCase();
 const name = (typeof p.name === 'string' ? p.name : '').trim().slice(0, 120);
 const currency = (typeof p.currency_table === 'string' ? p.currency_table : '').trim().slice(0, 120);
 if (!/^[A-Z0-9][A-Z0-9_-]{0,29}$/.test(code)) throw badRequest('Код проекта: латинские буквы и цифры, до 30 знаков.');
 if (!name) throw badRequest('Укажите название проекта.');
 if (!projectGroups.has(p.group)) throw badRequest('Группа проекта: B2C или B2B.');
 return { code, row: { name, group: p.group, currency_table: currency, archived: p.archived === true } };
}

const vipText = /vip|вип/iu;
const templateKinds = new Set(['casino', 'vip', 'nodep', 'sport']);

/** A template as the form sends it; the project, if any, must be a known code. */
function normalizeTemplate(input, projects) {
 const t = input && typeof input === 'object' ? input : {};
 const text = (value, max) => (typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : '').slice(0, max);
 const name = text(t.name, 120).trim();
 const body = text(t.body, 8000).trim();
 const project = text(t.project, 30).trim().toUpperCase() || null;
 const position = Number.isInteger(t.position) && t.position >= 0 && t.position < 10000 ? t.position : 0;
 if (!templateKinds.has(t.kind)) throw badRequest('Выберите раздел шаблона.');
 if (!name) throw badRequest('Укажите название шаблона.');
 if (!body) throw badRequest('Шаблон пустой.');
 if (project && !projects.has(project)) throw badRequest('Такого проекта нет в справочнике.');
 return { kind: t.kind, name, body, project, position };
}

const daysAgo = (now, days) => new Date(now() - days * 86_400_000).toISOString().slice(0, 10);
const rollbackErrors = {
 not_found: [404, 'Запись журнала не найдена.'],
 gone: [409, 'Бонус уже удалён, откатывать нечего.'],
 no_previous: [409, 'Нет предыдущей версии бонуса: откатить эту запись нельзя.'],
};

/** Projects with their number of running bonuses for the Projects tab. */
async function projectsWithCounts(s, now) {
 const [projects, active] = await Promise.all([projectList(s), s.activeProjects(new Date(now()).toISOString().slice(0, 10))]);
 const counts = new Map();
 for (const code of active) counts.set(code, (counts.get(code) ?? 0) + 1);
 return projects.map((p) => ({ ...p, active: counts.get(p.code) ?? 0 }));
}

/** «Из текста»: the same parsing as #бонус in Slack, returned for review instead of being stored. */
async function parseAnnouncement(s, env, input, now) {
 const text = typeof input === 'string' ? input.trim() : '';
 if (!text) throw badRequest('Вставьте текст анонса или ссылку на Google-таблицу.');
 if (text.length > 24_000) throw badRequest('Текст длиннее 24 000 символов. Разделите анонс.');
 const { projects, aliases } = projectCatalog(await s.projects(), env);
 const stored = await s.currentRules?.();
 let legacy;
 try { legacy = readLegacyConfig(typeof stored === 'string' ? { ...env, BONUS_CATALOG_EXTRACTION_RULES: stored } : env, projects); }
 catch { throw Object.assign(new Error('Разбор текста настроен неверно: проверьте переменные BONUS_CLAUDE_* в Vercel.'), { status: 422 }); }
 for (const [name, code] of aliases) if (!legacy.aliases.has(name)) legacy.aliases.set(name, code);
 let parsed;
 try { parsed = await parseSlackBonus(text, { projects, legacy }, String(Math.floor(now() / 1000))); }
 catch (error) {
  if (error instanceof BonusInputError) throw Object.assign(new Error(error.message), { status: 422 });
  throw error;
 }
 return {
  bonuses: parsed.rows.map((row) => ({
   project: row.project, name: row.name, bonus_type: row.bonus_type, segment: row.segment ?? '',
   vip: vipText.test(row.bonus_type) || vipText.test(row.segment ?? ''),
   date_start: row.date_start, date_end: row.date_end, fields: row.fields, details: {},
  })),
  warnings: parsed.warnings,
 };
}

export function createBonusCatalogHandler({ authorize = requireUser, store = bonusStore, env = process.env, now = Date.now } = {}) {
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
    if (view === 'projects') {
     const s = store();
     return send(200, { projects: url.searchParams.get('counts') === '1' ? await projectsWithCounts(s, now) : await projectList(s) });
    }
    if (view === 'templates') return send(200, { templates: (await store().templates()) ?? [] });
    if (view === 'settings' || view === 'checks') {
     await authorize(req, { permission: 'bonuses.write' });
     const s = store();
     if (view === 'settings') {
      const [settings, rules] = await Promise.all([s.settings(), s.ruleVersions()]);
      return send(200, { settings, rules, env_rules: Boolean((env.BONUS_CATALOG_EXTRACTION_RULES ?? '').trim()) });
     }
     const projects = await projectList(s);
     const found = await s.checks(projects.map((p) => p.code), projects.filter((p) => p.archived).map((p) => p.code), daysAgo(now, 30));
     return send(200, found ?? { issues: [], old: 0 });
    }
    return send(200, await store().read(readFilters(url)));
   }
   const user = await authorize(req, { permission: 'bonuses.write' });
   const body = await readJson(req);
   const s = store();
   const actor = actorOf(user);
   const id = body?.id ?? null;
   if (id !== null && !(typeof id === 'string' && uuid.test(id))) throw badRequest('Некорректный бонус.');
   switch (body?.action) {
    case 'parse':
     return send(200, await parseAnnouncement(s, env, body.text, now));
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
    case 'template_save': {
     const projects = new Set((await projectList(s)).map((p) => p.code));
     const saved = await s.saveTemplate(id, normalizeTemplate(body.template, projects), actor);
     return saved ? send(200, { template: saved }) : send(404, { error: 'Шаблон не найден.' });
    }
    case 'project_save': {
     const { code, row } = normalizeProject(body.project);
     const saved = await s.saveBonusProject(code, row, actor);
     return saved ? send(200, { project: saved }) : send(503, { error: 'Не удалось сохранить проект.' });
    }
    case 'template_delete': {
     if (!id) throw badRequest('Некорректный шаблон.');
     return (await s.deleteTemplate(id)) ? send(200, { ok: true }) : send(404, { error: 'Шаблон не найден.' });
    }
    case 'bot': {
     if (typeof body.enabled !== 'boolean') throw badRequest('Некорректная настройка.');
     const saved = await s.setBotEnabled(body.enabled, actor);
     return saved ? send(200, { settings: saved }) : send(503, { error: 'Настройки бота ещё не созданы в базе: выполните миграцию bonus_admin.' });
    }
    case 'rules_save':
    case 'rules_restore': {
     let rules, note, restoredFrom = null;
     if (body.action === 'rules_save') {
      rules = typeof body.rules === 'string' ? body.rules.replace(/\r\n?/g, '\n').trim() : '';
      note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';
     } else {
      if (!Number.isSafeInteger(body.version) || body.version < 1) throw badRequest('Некорректная версия.');
      const version = (await s.ruleVersions()).find((v) => v.id === body.version);
      if (!version) return send(404, { error: 'Версия не найдена.' });
      ({ rules } = version);
      restoredFrom = version.id;
      note = 'Возврат к версии от ' + version.at.slice(0, 16).replace('T', ' ');
     }
     if (rules.length > 6000) throw badRequest('Правила длиннее 6000 символов.');
     return send(200, { version: await s.addRuleVersion({ rules, note, restoredFrom }, actor) });
    }
    case 'rollback': {
     if (!Number.isSafeInteger(body.entry) || body.entry < 1) throw badRequest('Некорректная запись журнала.');
     const result = await s.rollback(body.entry, actor);
     const problem = rollbackErrors[result?.error];
     return problem ? send(problem[0], { error: problem[1] }) : send(200, result);
    }
    case 'purge_expired':
     return send(200, { deleted: await s.purgeExpired(daysAgo(now, 30), actor) });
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
   if (/^(?:Bonus extraction provider|Google)/.test(error?.message ?? '') || error?.name === 'TimeoutError') {
    console.warn(JSON.stringify({ event: 'bonus_catalog_parse_failed', message: String(error.message).slice(0, 80) }));
    return send(502, { error: 'Claude или Google не ответили. Попробуйте ещё раз чуть позже.' });
   }
   console.warn('bonus_catalog_request_failed');
   // A missing table or function means the migration has not been run yet.
   if (error.storageCode === 'PGRST202' || error.storageCode === 'PGRST205') return send(503, { error: 'Справочник бонусов ещё не обновлён в базе: выполните миграции bonus_catalog.' });
   return send(503, { error: 'Справочник бонусов временно недоступен.' });
  }
 };
}
export default createBonusCatalogHandler();
