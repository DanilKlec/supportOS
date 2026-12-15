import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFilters } from './data.js';
import { createBonusCatalogHandler } from './index.js';
import { normalizeManualBonus } from './manual.js';
import { parseBonusCommand } from './parse.js';
import { createSlackBonusHandler, createSlackPollHandler, getCommand, processSlackCommand, projectCatalog, slackBonusConfig, verifySlackSignature } from './slack.js';

const migrations = ['20261211130000_bonus_catalog.sql', '20261214100000_bonus_catalog_editing.sql', '20261215120000_bonus_admin.sql']
 .map((name) => new URL('../../supabase/migrations/' + name, import.meta.url));
const cfg = {
 workspace: 'T12345678', channel: 'C12345678', users: new Set(),
 projects: new Set(['ONE', 'TWO', 'EGO-GAMES']), reply: false, legacy: { aliases: new Map() },
};
const text = 'Проекты: ONE, TWO\n*Название:* Осенние условия\nТип: Casino\nНачало: 01.12.2026\nКонец: 31.12.2027\nМин. депозит: 20 EUR\nУсловия: Только для выбранного сегмента';
const message = (ts, body = '#бонус\n' + text, user = 'U12345678') => ({ type: 'message', channel: cfg.channel, ts: `1796900000.${String(ts).padStart(6, '0')}`, text: body, user });

describe('bonus parsing', () => {
 it('expands projects and preserves exact supplied units', () => {
  const result = parseBonusCommand(text, cfg.projects);
  expect(result.map((x) => x.project)).toEqual(['ONE', 'TWO']);
  expect(result[0]).toMatchObject({ name: 'Осенние условия', date_start: '2026-12-01', fields: { min_deposit: '20 EUR' } });
  expect(parseBonusCommand(text.replace('ONE, TWO', 'ego.games'), cfg.projects)[0].project).toBe('EGO-GAMES');
 });
 it('supports multiple labelled bonuses and validated JSON without any URL access', () => {
  expect(parseBonusCommand(text + '\n---\n' + text, cfg.projects)).toHaveLength(4);
  expect(parseBonusCommand(JSON.stringify({ name: 'Sample', project: ['ONE','TWO'], bonus_type: 'Casino', fields: { free_spins: 10 } }), cfg.projects)[1].fields.free_spins).toBe('10');
  expect(() => parseBonusCommand(text + '\nhttps://docs.google.com/spreadsheets/d/abc', cfg.projects)).toThrow('Google Таблицы не читаются');
 });
 it('rejects impossible dates, unknown projects and partial date ranges', () => {
  expect(() => parseBonusCommand(text.replace('01.12.2026','31.02.2026'), cfg.projects)).toThrow('Некорректная дата');
  expect(() => parseBonusCommand(text.replace('TWO','THREE'), cfg.projects)).toThrow('неизвестный код');
  expect(() => parseBonusCommand(text.replace(/^Конец: .*$/m,''), cfg.projects)).toThrow('обе даты');
  expect(() => parseBonusCommand('{"__proto__":{},"project":"ONE"}', cfg.projects)).toThrow('Неизвестное');
 });
});

describe('Slack configuration and commands', () => {
 it('takes project codes and names from the SupportOS project list', async () => {
  const { projects, aliases } = projectCatalog([{ name: 'ego.games', slug: 'ego-games' }, { name: 'BEF', slug: 'bef' }], { BONUS_CATALOG_PROJECT_CODES: 'qa' });
  expect([...projects]).toEqual(expect.arrayContaining(['BEF', 'EGO-GAMES', 'QA', 'ST']));
  expect(aliases.get('ego.games')).toBe('EGO-GAMES');
  const known = projectCatalog([{ name: 'BEF', slug: 'bef' }, { name: 'betflare', slug: 'betflare' }, { name: 'CJ', slug: 'cj' }, { name: 'crixcasino', slug: 'crixcasino' }], {});
  // betflare belongs only to BEF; crixcasino is claimed by both CJ and CC, so it stays itself.
  expect(known.aliases.get('betflare')).toBe('BEF');
  expect(known.aliases.get('crixcasino')).toBe('CRIXCASINO');
  expect(parseBonusCommand(text.replace('ONE, TWO', 'Betflare, BEF'), known.projects, known.aliases).map((x) => x.project)).toEqual(['BEF']);
  const store = { projects: async () => [{ name: 'Betflare', slug: 'betflare' }] };
  await expect(slackBonusConfig({}, store)).rejects.toThrow('Настройте');
  const ready = await slackBonusConfig({ BONUS_SLACK_TEAM_ID: cfg.workspace, BONUS_SLACK_CHANNEL_ID: cfg.channel }, store);
  expect(ready.projects.has('BETFLARE')).toBe(true);
  // betflare is BEF's full name in the old sheet.
  expect(ready.legacy.aliases.get('betflare')).toBe('BEF');
  await expect(slackBonusConfig({ BONUS_SLACK_TEAM_ID: cfg.workspace, BONUS_SLACK_CHANNEL_ID: cfg.channel, BONUS_SLACK_REPLY: '1' }, store)).rejects.toThrow('BONUS_SLACK_BOT_TOKEN');
 });
 it('accepts only top-level commands from people, optionally from a list', () => {
  expect(getCommand(message(1), new Set())).toMatchObject({ command: 'bonus' });
  expect(getCommand({ ...message(1), thread_ts: '1796800000.000001' }, new Set())).toBeNull();
  expect(getCommand({ ...message(1), bot_id: 'B1' }, new Set())).toBeNull();
  expect(getCommand(message(1), new Set(['U00000000']))).toBeNull();
  expect(getCommand(message(1, 'просто текст'), new Set())).toBeNull();
 });
});

describe('Slack -> Supabase functions -> catalogue', () => {
 let db;
 const rpc = async (name, args) => {
  const keys = Object.keys(args);
  const { rows: [row] } = await db.query(`select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as v`,
   keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])));
  return row.v;
 };
 const store = {
  claim: ({ workspace, channel, ts, user, command }) => rpc('supportos_bonus_claim', { p_workspace: workspace, p_channel: channel, p_ts: ts, p_user: user, p_command: command }),
  finish: (id, outcome, affected = 0) => rpc('supportos_bonus_finish', { p_import: id, p_outcome: outcome, p_affected: affected }),
  store: (id, rows) => rpc('supportos_bonus_store', { p_import: id, p_rows: rows }),
  undo: (id) => rpc('supportos_bonus_undo', { p_import: id }),
  stats: () => rpc('supportos_bonus_stats', {}),
  read: (f) => rpc('supportos_bonus_catalog_read', { p_project: f.project, p_type: f.type, p_status: f.status, p_search: f.search, p_limit: f.limit, p_offset: f.offset, p_direction: f.direction, p_section: f.section, p_sort: f.sort }),
  save: (id, row) => rpc('supportos_bonus_save', { p_id: id, p_row: row, p_actor: null, p_actor_name: 'Тест' }),
  history: () => rpc('supportos_bonus_history_read', { p_bonus: null, p_search: '', p_limit: 50, p_offset: 0 }),
  rollback: (entry) => rpc('supportos_bonus_rollback', { p_entry: entry, p_actor: null, p_actor_name: 'Откат' }),
  remove: (id) => rpc('supportos_bonus_delete', { p_id: id, p_actor: null, p_actor_name: 'Тест' }),
  checks: (projects, archived, before) => rpc('supportos_bonus_checks', { p_projects: `{${projects}}`, p_archived: `{${archived}}`, p_old_before: before }),
  purgeExpired: (before) => rpc('supportos_bonus_purge_expired', { p_before: before, p_actor: null, p_actor_name: 'Тест' }),
 };
 const filters = (query = '') => readFilters(new URL('http://localhost/?' + query));
 const send = async (msg) => {
  const cmd = getCommand(msg, cfg.users);
  const id = await store.claim({ workspace: cfg.workspace, channel: cfg.channel, ts: msg.ts, user: msg.user, command: cmd.command });
  return id ? processSlackCommand(store, cfg, msg, cmd, id) : { duplicate: true };
 };

 beforeAll(async () => {
  db = new PGlite();
  await db.exec('create role anon; create role authenticated; create role service_role;');
  for (const file of migrations) await db.exec(await readFile(file, 'utf8'));
 });
 beforeEach(async () => { await db.exec('truncate public.supportos_bonus_catalog, public.supportos_bonus_imports, public.supportos_bonus_history'); });
 afterAll(async () => { await db?.close(); });

 it('writes a command once, even when Slack sends it again', async () => {
  expect(await send(message(1))).toMatchObject({ affected: 2 });
  expect(await send(message(1))).toEqual({ duplicate: true });
  const response = await store.read(filters('project=ONE&search=осенние&type=Casino&limit=1'));
  expect(response).toMatchObject({ total: 1, projects: ['ONE', 'TWO'], types: ['Casino'] });
  expect(response.items[0]).toMatchObject({ project: 'ONE', status: 'active', fields: { min_deposit: '20 EUR' } });
  expect((await store.read(filters('search=%25'))).total).toBe(0);
 });

 it('rejects invalid commands, skips duplicates and archives only the author’s batch', async () => {
  expect(await send(message(1, '#бонус Неполный текст'))).toMatchObject({ rejected: true });
  expect(await send(message(2))).toMatchObject({ affected: 2 });
  expect(await send(message(3))).toMatchObject({ affected: 0, reply: expect.stringContaining('Дубликатов пропущено: 2') });
  expect(await send(message(4, '#отмена', 'U87654321'))).toMatchObject({ affected: 0 });
  expect(await send(message(5, '#отмена'))).toMatchObject({ affected: 2 });
  expect((await store.read(filters())).total).toBe(0);
  expect((await store.read(filters('status=archived'))).total).toBe(2);
  expect((await store.read(filters('status=archive'))).total).toBe(2);
  expect(await send(message(6, '#статс'))).toMatchObject({ reply: expect.stringContaining('В архиве: 2') });
  const { rows } = await db.query("select outcome, count(*)::int n from public.supportos_bonus_imports group by 1 order by 1");
  expect(rows).toEqual([{ outcome: 'accepted', n: 5 }, { outcome: 'rejected', n: 1 }]);
 });

 it('keeps manual edits, sections and history', async () => {
  const row = { project: 'ONE', name: 'Фрибет', bonus_type: 'FREEBET', segment: '', vip: false, date_start: null, date_end: null, fields: {}, details: {} };
  const created = await store.save(null, row);
  expect(created).toMatchObject({ source: 'manual', direction: 'sport', status: 'active', is_nodep: true });
  await expect(store.save(null, row)).rejects.toThrow();
  await store.save(created.id, { ...row, vip: true });
  expect((await store.read(filters('direction=sport&section=vip'))).total).toBe(1);
  expect((await store.read(filters('direction=casino'))).total).toBe(0);
  expect((await store.history()).items.map((h) => h.action)).toEqual(['update', 'create']);
 });

 it('rolls back any change-log entry and logs the rollback', async () => {
  const row = { project: 'ONE', name: 'Релоад', bonus_type: 'Bonus on deposit', segment: '', vip: false, date_start: '2026-12-01', date_end: '2027-12-31', fields: { wager_bonus: 'x35' }, details: {} };
  const created = await store.save(null, row);
  await store.save(created.id, { ...row, name: 'Релоад 2', fields: { wager_bonus: 'x40' } });
  const entries = async () => (await store.history()).items;
  const entry = async (action) => (await entries()).find((h) => h.action === action && !h.rollback_of);
  // The first version has nothing before it.
  expect(await store.rollback((await entry('create')).id + 1000)).toEqual({ error: 'not_found' });
  let out = await store.rollback((await entry('update')).id);
  expect(out).toMatchObject({ action: 'update', bonus: { name: 'Релоад', fields: { wager_bonus: 'x35' } } });
  await store.remove(created.id);
  out = await store.rollback((await entry('delete')).id);
  expect(out).toMatchObject({ action: 'create', bonus: { id: created.id, name: 'Релоад', archived: false } });
  out = await store.rollback((await entry('create')).id);
  expect(out).toMatchObject({ action: 'delete' });
  expect(await store.rollback((await entry('create')).id)).toEqual({ error: 'gone' });
  const log = await entries();
  expect(log.filter((h) => h.rollback_of).map((h) => h.action)).toEqual(['delete', 'create', 'update']);
  expect(log.filter((h) => h.rolled_back).map((h) => h.action).sort()).toEqual(['create', 'delete', 'update']);
 });

 it('finds incomplete bonuses and deletes long-expired ones', async () => {
  const base = { segment: '', vip: false, details: {} };
  await store.save(null, { ...base, project: 'ZZ', name: 'Без вейджера', bonus_type: 'Bonus on deposit', date_start: '2026-12-01', date_end: '2099-01-01', fields: { free_spins: '50', bonus_pct: '100' } });
  await store.save(null, { ...base, project: 'ONE', name: 'Бездеп', bonus_type: 'No-deposit bonus', date_start: null, date_end: null, fields: { free_spins: '10', wager_fs: 'x30' } });
  await store.save(null, { ...base, project: 'TWO', name: 'Старый', bonus_type: 'Bonus on deposit', date_start: '2020-01-01', date_end: '2020-01-31', fields: {} });
  const found = await store.checks(['ONE', 'TWO'], ['TWO'], '2026-11-15');
  expect(found.old).toBe(1);
  expect(found.issues.map((i) => `${i.project}:${i.problem}`)).toEqual(['ONE:no_dates', 'ZZ:unknown_project', 'ZZ:no_wager', 'ZZ:fs_no_wager', 'ZZ:pct_no_min_deposit']);
  expect(await store.purgeExpired('2026-11-15')).toBe(1);
  expect((await store.history()).items[0]).toMatchObject({ action: 'delete', snapshot: { name: 'Старый' } });
 });

 it('lets a failed message be processed again', async () => {
  const broken = { ...store, store: vi.fn().mockRejectedValue(new Error('boom')) };
  const cmd = getCommand(message(7), cfg.users);
  const id = await store.claim({ workspace: cfg.workspace, channel: cfg.channel, ts: message(7).ts, user: 'U12345678', command: 'bonus' });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(await processSlackCommand(broken, cfg, message(7), cmd, id)).toMatchObject({ failed: true });
  expect(await send(message(7))).toMatchObject({ affected: 2 });
 });
});

describe('editing on the page', () => {
 it('validates a bonus from the form', () => {
  const projects = new Set(['ONE']);
  const ok = normalizeManualBonus({ project: 'one', name: ' Релоад ', vip: true, date_start: '2026-12-01', date_end: '2026-12-05', fields: { wager_bonus: 'x35', accrual: '' } }, projects);
  expect(ok).toMatchObject({ project: 'ONE', name: 'Релоад', vip: true, fields: { wager_bonus: 'x35' } });
  expect(ok.fields).not.toHaveProperty('accrual');
  expect(() => normalizeManualBonus({ project: 'TWO', name: 'x' }, projects)).toThrow('Выберите проект');
  expect(() => normalizeManualBonus({ project: 'ONE', name: '' }, projects)).toThrow('Название');
  expect(() => normalizeManualBonus({ project: 'ONE', name: 'x', date_start: '2026-12-05' }, projects)).toThrow('обе даты');
  expect(() => normalizeManualBonus({ project: 'ONE', name: 'x', fields: { hack: '1' } }, projects)).toThrow('Неизвестное поле');
 });

 it('parses an announcement for review without storing it', async () => {
  const fake = { projects: async () => [{ name: 'One', slug: 'one' }], save: vi.fn(), store: vi.fn() };
  const authorize = vi.fn(async () => ({ id: '00000000-0000-4000-8000-000000000001' }));
  const run = async (env, payload) => {
   const res = { setHeader: vi.fn(), end: vi.fn() };
   await createBonusCatalogHandler({ authorize, store: () => fake, env, now: () => 1796900000000 })({ method: 'POST', url: '/api/bonus-catalog', body: { action: 'parse', text: payload } }, res);
   return { status: res.statusCode, body: JSON.parse(res.end.mock.calls[0][0]) };
  };
  // Templates work without Claude.
  let out = await run({}, 'Проекты: ONE\nНазвание: Зимний VIP\nТип: VIP промо\nНачало: 3.12.2026\nКонец: 5.12.2026\nМин. депозит: 20 EUR');
  expect(out.status).toBe(200);
  expect(out.body.bonuses).toEqual([expect.objectContaining({ project: 'ONE', name: 'Зимний VIP', vip: true, segment: 'VIP', date_start: '2026-12-03', fields: expect.objectContaining({ min_deposit: '20 EUR', review_warning: 'Wager Bonus' }) })]);
  expect(out.body.warnings).toEqual(['ONE — Зимний VIP: Wager Bonus']);
  expect(authorize).toHaveBeenLastCalledWith(expect.anything(), { permission: 'bonuses.write' });
  // Free text needs Claude; a sheet link needs the Google key.
  out = await run({}, 'Для One с 3 по 5 декабря 50% до 100 EUR');
  expect(out).toMatchObject({ status: 422, body: { error: expect.stringContaining('не включён') } });
  out = await run({}, 'https://docs.google.com/spreadsheets/d/abc');
  expect(out).toMatchObject({ status: 422, body: { error: expect.stringContaining('не настроено') } });
  out = await run({ BONUS_CLAUDE_ENABLED: '1' }, 'текст');
  expect(out).toMatchObject({ status: 422, body: { error: expect.stringContaining('BONUS_CLAUDE_') } });
  out = await run({}, '   ');
  expect(out.status).toBe(400);
  expect(fake.save).not.toHaveBeenCalled();
  expect(fake.store).not.toHaveBeenCalled();
 });

 it('needs bonuses.write and reports a duplicate', async () => {
  const save = vi.fn().mockRejectedValueOnce(Object.assign(new Error('dup'), { status: 502, storageCode: '23505' })).mockResolvedValueOnce({ id: 'x' });
  const fake = { projects: async () => [{ name: 'One', slug: 'one' }], save };
  const authorize = vi.fn(async (_req, { permission }) => {
   if (permission === 'bonuses.write' && authorize.mock.calls.length === 1) throw Object.assign(new Error('Недостаточно прав'), { status: 403 });
   return { id: '00000000-0000-4000-8000-000000000001', access: { display_name: 'Данил' } };
  });
  const api = createBonusCatalogHandler({ authorize, store: () => fake });
  const body = { action: 'save', id: null, bonus: { project: 'ONE', name: 'Релоад' } };
  const res = { setHeader: vi.fn(), end: vi.fn() };
  await api({ method: 'POST', url: '/api/bonus-catalog', body }, res);
  expect(res.statusCode).toBe(403);
  expect(save).not.toHaveBeenCalled();
  await api({ method: 'POST', url: '/api/bonus-catalog', body }, res);
  expect(res.statusCode).toBe(409);
  await api({ method: 'POST', url: '/api/bonus-catalog', body }, res);
  expect(res.statusCode).toBe(200);
  expect(save).toHaveBeenLastCalledWith(null, expect.objectContaining({ project: 'ONE', name: 'Релоад' }), { id: '00000000-0000-4000-8000-000000000001', name: 'Данил' });
 });
});

describe('HTTP endpoints', () => {
 const secret = 'test-signing-secret';
 const now = 1796900000000;
 const signed = (payload, { ts = now / 1000, sig } = {}) => {
  const raw = JSON.stringify(payload);
  const signature = sig ?? 'v0=' + createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex');
  return { method: 'POST', rawBody: Buffer.from(raw), headers: { 'x-slack-request-timestamp': String(ts), 'x-slack-signature': signature } };
 };
 const response = () => { const res = { setHeader: vi.fn(), end: vi.fn() }; res.json = () => JSON.parse(res.end.mock.calls.at(-1)[0]); return res; };
 const env = { BONUS_SLACK_SIGNING_SECRET: secret, BONUS_SLACK_TEAM_ID: cfg.workspace, BONUS_SLACK_CHANNEL_ID: cfg.channel };

 it('checks the Slack signature and its age', () => {
  const req = signed({ a: 1 });
  expect(verifySlackSignature(req.headers, req.rawBody, secret, now)).toBe(true);
  expect(verifySlackSignature(req.headers, req.rawBody, 'other', now)).toBe(false);
  expect(verifySlackSignature(req.headers, req.rawBody, secret, now + 10 * 60_000)).toBe(false);
 });

 it('answers the URL check and hands a command to background work', async () => {
  const work = [];
  const fake = { projects: async () => [{ name: 'One', slug: 'one' }], claim: vi.fn().mockResolvedValueOnce('id-1').mockResolvedValueOnce(null), finish: vi.fn(), store: vi.fn().mockResolvedValue(1) };
  const handler = createSlackBonusHandler({ env, store: () => fake, defer: (p) => work.push(p), now: () => now });
  let res = response();
  await handler(signed({ type: 'url_verification', challenge: 'abc' }), res);
  expect(res.json()).toEqual({ challenge: 'abc' });
  res = response();
  await handler(signed({ type: 'url_verification', challenge: 'abc' }, { sig: 'v0=bad' }), res);
  expect(res.statusCode).toBe(401);

  const event = { type: 'event_callback', team_id: cfg.workspace, event: { ...message(1), text: '#бонус\n' + text.replace('ONE, TWO', 'ONE') } };
  res = response();
  await handler(signed(event), res);
  expect(res.statusCode).toBe(200);
  await Promise.all(work);
  expect(fake.store).toHaveBeenCalledWith('id-1', [expect.objectContaining({ project: 'ONE', name: 'Осенние условия' })]);
  res = response();
  await handler(signed(event), res);
  expect(res.json()).toMatchObject({ duplicate: true });
  expect(work).toHaveLength(1);
  res = response();
  await handler(signed({ ...event, event: { ...event.event, channel: 'C99999999' } }), res);
  expect(fake.claim).toHaveBeenCalledTimes(2);
 });

 it('polls the channel with the bot token when Slack events are not set up', async () => {
  const pollEnv = { BONUS_SLACK_POLL_SECRET: 'p'.repeat(32), BONUS_SLACK_CHANNEL_ID: cfg.channel, BONUS_SLACK_BOT_TOKEN: 'xoxb-test' };
  const work = [];
  const fake = {
   projects: async () => [{ name: 'One', slug: 'one' }],
   lastTs: vi.fn().mockResolvedValue(null),
   claim: vi.fn(async ({ ts }) => (ts.endsWith('000002') ? null : 'id-' + ts.slice(-1))),
   finish: vi.fn(), store: vi.fn().mockResolvedValue(1), stats: vi.fn(),
  };
  const read = vi.fn(async (_cfg, method, params) => {
   if (method === 'auth.test') return { ok: true, team_id: cfg.workspace };
   expect(params).toMatchObject({ channel: cfg.channel, limit: '100' });
   // Slack returns newest first.
   return { ok: true, messages: [
    message(4, '#бонус\n' + text.replace('ONE, TWO', 'ONE')),
    { ...message(3, 'ответ в треде'), thread_ts: '1796900000.000001' },
    message(2, '#бонус\n' + text),
    { ...message(1, '#бонус\n' + text), bot_id: 'B1' },
   ] };
  });
  const poll = createSlackPollHandler({ env: pollEnv, store: () => fake, read, defer: (p) => work.push(p), now: () => now });
  const req = (secret) => ({ method: 'POST', headers: { 'x-cron-secret': secret } });
  let res = response();
  await poll(req('wrong'), res);
  expect(res.statusCode).toBe(401);
  expect(read).not.toHaveBeenCalled();
  res = response();
  await poll(req(pollEnv.BONUS_SLACK_POLL_SECRET), res);
  expect(res.json()).toEqual({ ok: true, seen: 4, queued: 1 });
  expect(read.mock.calls[1][2].oldest).toBe((now / 1000 - 15 * 60).toFixed(6));
  expect(fake.claim.mock.calls.map(([c]) => c.ts)).toEqual(['1796900000.000002', '1796900000.000004']);
  expect(fake.claim).toHaveBeenCalledWith(expect.objectContaining({ workspace: cfg.workspace, channel: cfg.channel }));
  await Promise.all(work);
  expect(fake.store).toHaveBeenCalledWith('id-4', [expect.objectContaining({ project: 'ONE', name: 'Осенние условия' })]);
  // Later runs continue after the newest taken command; the team is cached.
  fake.lastTs.mockResolvedValue('1796900000.000004');
  await poll(req(pollEnv.BONUS_SLACK_POLL_SECRET), response());
  expect(read.mock.calls.filter(([, m]) => m === 'auth.test')).toHaveLength(1);
  expect(read.mock.calls.at(-1)[2].oldest).toBe('1796900000.000004');
  res = response();
  await createSlackPollHandler({ env: {}, store: () => fake, read })(req(''), res);
  expect(res.statusCode).toBe(401);
 });

 it('accepts the timer secret kept in Supabase Vault', async () => {
  const vault = 'v'.repeat(40);
  const fake = {
   projects: async () => [{ name: 'One', slug: 'one' }],
   pollSecretOk: vi.fn(async (given) => given === vault),
   lastTs: vi.fn().mockResolvedValue(null), claim: vi.fn(),
  };
  const read = vi.fn(async (_cfg, method) => (method === 'auth.test' ? { ok: true, team_id: cfg.workspace } : { ok: true, messages: [] }));
  const env = { BONUS_SLACK_CHANNEL_ID: cfg.channel, BONUS_SLACK_BOT_TOKEN: 'xoxb-vault' };
  const poll = createSlackPollHandler({ env, store: () => fake, read, defer: () => {}, now: () => now });
  let res = response();
  await poll({ method: 'POST', headers: { 'x-cron-secret': 'x'.repeat(40) } }, res);
  expect(res.statusCode).toBe(401);
  expect(read).not.toHaveBeenCalled();
  res = response();
  await poll({ method: 'POST', headers: { 'x-cron-secret': vault } }, res);
  expect(res.json()).toEqual({ ok: true, seen: 0, queued: 0 });
 });

 it('enforces bonuses.read before touching the catalogue', async () => {
  const read = vi.fn();
  const authorize = vi.fn().mockRejectedValueOnce(Object.assign(new Error('Войдите'), { status: 401 })).mockResolvedValue({});
  const api = createBonusCatalogHandler({ authorize, store: () => ({ read }) });
  const res = response();
  await api({ method: 'GET', url: '/api/bonus-catalog' }, res);
  expect(res.statusCode).toBe(401);
  expect(authorize).toHaveBeenCalledWith(expect.anything(), { permission: 'bonuses.read' });
  await api({ method: 'GET', url: '/api/bonus-catalog?limit=101' }, res);
  expect(res.statusCode).toBe(400);
  expect(read).not.toHaveBeenCalled();
  await api({ method: 'PUT' }, res);
  expect(res.statusCode).toBe(405);
 });

 it('uses BonusHub projects for names, groups and currency tables and lets editors change them', async () => {
  const fake = {
   projects: async () => [],
   bonusProjects: async () => [{ code: 'ST', name: 'Stelario', group: 'B2C', currency_table: 'Currency B2C', archived: false }],
   saveBonusProject: vi.fn(async (code, row) => ({ code, ...row })),
  };
  const api = createBonusCatalogHandler({ authorize: async () => ({ id: 'u1', email: 'a@test.invalid' }), store: () => fake });
  const call = async (req) => { const res = response(); await api({ url: '/api/bonus-catalog', ...req }, res); return res; };
  const list = (await call({ method: 'GET', url: '/api/bonus-catalog?view=projects' })).json().projects;
  expect(list.find((p) => p.code === 'ST')).toEqual({ code: 'ST', name: 'Stelario', group: 'B2C', currency_table: 'Currency B2C', archived: false });
  expect(list.find((p) => p.code === 'GZ')).toMatchObject({ code: 'GZ', group: '' });
  let res = await call({ method: 'POST', body: { action: 'project_save', project: { code: 'zz', name: ' Zeta ', group: 'B2B', currency_table: 'Currency CS' } } });
  expect(res.statusCode).toBe(200);
  expect(fake.saveBonusProject).toHaveBeenCalledWith('ZZ', { name: 'Zeta', group: 'B2B', currency_table: 'Currency CS', archived: false }, { id: 'u1', name: 'a@test.invalid' });
  res = await call({ method: 'POST', body: { action: 'project_save', project: { code: 'ZZ', name: 'Zeta', group: 'B2X' } } });
  expect(res.statusCode).toBe(400);
 });

 it('switches the Slack bot off and ignores messages from before it was switched on again', async () => {
  const pollEnv = { BONUS_SLACK_POLL_SECRET: 'p'.repeat(32), BONUS_SLACK_CHANNEL_ID: cfg.channel, BONUS_SLACK_BOT_TOKEN: 'xoxb-test', BONUS_SLACK_TEAM_ID: cfg.workspace };
  const settings = { bot_enabled: false, bot_enabled_at: null };
  const fake = {
   projects: async () => [{ name: 'One', slug: 'one' }], settings: async () => settings,
   lastTs: vi.fn().mockResolvedValue(null), claim: vi.fn(),
  };
  const read = vi.fn(async () => ({ ok: true, messages: [] }));
  const poll = createSlackPollHandler({ env: pollEnv, store: () => fake, read, defer: () => {}, now: () => now });
  const req = { method: 'POST', headers: { 'x-cron-secret': pollEnv.BONUS_SLACK_POLL_SECRET } };
  let res = response();
  await poll(req, res);
  expect(res.json()).toEqual({ ok: true, disabled: true });
  expect(read).not.toHaveBeenCalled();
  Object.assign(settings, { bot_enabled: true, bot_enabled_at: new Date(now - 60_000).toISOString() });
  await poll(req, response());
  expect(read.mock.calls[0][2].oldest).toBe(((now - 60_000) / 1000).toFixed(6));
 });

 it('keeps Claude rules as versions, toggles the bot and rolls back log entries', async () => {
  const versions = [{ id: 2, rules: 'Новое правило', note: '', at: '2026-12-15T10:00:00Z' }, { id: 1, rules: 'Старое правило', note: '', at: '2026-12-14T09:30:00Z' }];
  const fake = {
   projects: async () => [{ name: 'One', slug: 'one' }],
   settings: async () => ({ bot_enabled: true }), ruleVersions: async () => versions,
   addRuleVersion: vi.fn(async (v) => ({ id: 3, ...v })), setBotEnabled: vi.fn(async (enabled) => ({ bot_enabled: enabled })),
   rollback: vi.fn(async (entry) => (entry === 5 ? { error: 'no_previous' } : { action: 'update', bonus: { id: 'b' } })),
   checks: vi.fn(async () => ({ issues: [], old: 0 })), purgeExpired: vi.fn(async () => 4),
  };
  const permissions = [];
  const api = createBonusCatalogHandler({ authorize: async (_req, { permission }) => { permissions.push(permission); return { id: 'u1', email: 'a@test.invalid' }; }, store: () => fake, env: { BONUS_CATALOG_EXTRACTION_RULES: 'env' }, now: () => Date.UTC(2026, 11, 15) });
  const call = async (req) => { const res = response(); await api({ url: '/api/bonus-catalog', ...req }, res); return res; };
  let res = await call({ method: 'GET', url: '/api/bonus-catalog?view=settings' });
  expect(res.json()).toMatchObject({ settings: { bot_enabled: true }, rules: versions, env_rules: true });
  expect(permissions).toEqual(['bonuses.read', 'bonuses.write']);
  res = await call({ method: 'GET', url: '/api/bonus-catalog?view=checks' });
  expect(fake.checks).toHaveBeenCalledWith(expect.arrayContaining(['ONE', 'ST']), [], '2026-11-15');
  res = await call({ method: 'POST', body: { action: 'rules_save', rules: ' Правило\r\n ', note: 'тест' } });
  expect(fake.addRuleVersion).toHaveBeenLastCalledWith({ rules: 'Правило', note: 'тест', restoredFrom: null }, { id: 'u1', name: 'a@test.invalid' });
  res = await call({ method: 'POST', body: { action: 'rules_restore', version: 1 } });
  expect(fake.addRuleVersion).toHaveBeenLastCalledWith({ rules: 'Старое правило', note: 'Возврат к версии от 2026-12-14 09:30', restoredFrom: 1 }, expect.anything());
  expect((await call({ method: 'POST', body: { action: 'rules_restore', version: 9 } })).statusCode).toBe(404);
  expect((await call({ method: 'POST', body: { action: 'rules_save', rules: 'x'.repeat(6001) } })).statusCode).toBe(400);
  res = await call({ method: 'POST', body: { action: 'bot', enabled: false } });
  expect(res.json()).toEqual({ settings: { bot_enabled: false } });
  expect((await call({ method: 'POST', body: { action: 'bot', enabled: 'no' } })).statusCode).toBe(400);
  expect((await call({ method: 'POST', body: { action: 'rollback', entry: 4 } })).json()).toMatchObject({ action: 'update' });
  res = await call({ method: 'POST', body: { action: 'rollback', entry: 5 } });
  expect(res.statusCode).toBe(409);
  expect((await call({ method: 'POST', body: { action: 'rollback', entry: '5' } })).statusCode).toBe(400);
  res = await call({ method: 'POST', body: { action: 'purge_expired' } });
  expect(res.json()).toEqual({ deleted: 4 });
  expect(fake.purgeExpired).toHaveBeenCalledWith('2026-11-15', expect.anything());
 });

 it('lists projects with running bonuses and keeps message templates', async () => {
  const saved = [];
  const fake = {
   projects: async () => [{ name: 'One', slug: 'one' }],
   activeProjects: vi.fn(async () => ['ONE', 'ONE', 'ST']),
   templates: async () => [{ id: 't1', kind: 'casino', name: 'Казино', body: '{название}', project: null, position: 0 }],
   saveTemplate: vi.fn(async (id, row, actor) => { saved.push({ id, row, actor }); return { id: id ?? 'new', ...row }; }),
   deleteTemplate: vi.fn(async () => true),
  };
  const api = createBonusCatalogHandler({ authorize: async () => ({ id: 'u1', email: 'a@test.invalid', access: { display_name: 'Анна' } }), store: () => fake, now: () => Date.UTC(2026, 11, 15) });
  const call = async (req) => { const res = response(); await api({ url: '/api/bonus-catalog', ...req }, res); return res; };
  let res = await call({ method: 'GET', url: '/api/bonus-catalog?view=projects&counts=1' });
  expect(fake.activeProjects).toHaveBeenCalledWith('2026-12-15');
  expect(res.json().projects).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'ONE', active: 2 }), expect.objectContaining({ code: 'ST', active: 1 }), expect.objectContaining({ code: 'BEF', active: 0 })]));
  res = await call({ method: 'GET', url: '/api/bonus-catalog?view=templates' });
  expect(res.json().templates).toHaveLength(1);
  res = await call({ method: 'POST', body: { action: 'template_save', id: null, template: { kind: 'vip', name: ' VIP ', body: 'Текст\r\n{макс}', project: 'st' } } });
  expect(res.statusCode).toBe(200);
  expect(saved[0]).toEqual({ id: null, row: { kind: 'vip', name: 'VIP', body: 'Текст\n{макс}', project: 'ST', position: 0 }, actor: { id: 'u1', name: 'Анна' } });
  for (const template of [{ kind: 'other', name: 'x', body: 'x' }, { kind: 'vip', name: '', body: 'x' }, { kind: 'vip', name: 'x', body: 'x', project: 'NOPE' }]) {
   res = await call({ method: 'POST', body: { action: 'template_save', id: null, template } });
   expect(res.statusCode).toBe(400);
  }
  res = await call({ method: 'POST', body: { action: 'template_delete', id: '00000000-0000-4000-8000-000000000001' } });
  expect(res.json()).toEqual({ ok: true });
 });
});
