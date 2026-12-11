import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFilters } from './data.js';
import { createBonusCatalogHandler } from './index.js';
import { parseBonusCommand } from './parse.js';
import { createSlackBonusHandler, getCommand, processSlackCommand, projectCatalog, slackBonusConfig, verifySlackSignature } from './slack.js';

const migration = new URL('../../supabase/migrations/20261211130000_bonus_catalog.sql', import.meta.url);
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
  expect([...projects].sort()).toEqual(['BEF', 'EGO-GAMES', 'QA']);
  expect(aliases.get('ego.games')).toBe('EGO-GAMES');
  const known = projectCatalog([{ name: 'BEF', slug: 'bef' }, { name: 'betflare', slug: 'betflare' }, { name: 'CJ', slug: 'cj' }, { name: 'crixcasino', slug: 'crixcasino' }], {});
  // betflare belongs only to BEF; crixcasino is claimed by both CJ and CC, so it stays itself.
  expect(known.aliases.get('betflare')).toBe('BEF');
  expect(known.aliases.get('crixcasino')).toBe('CRIXCASINO');
  expect(parseBonusCommand(text.replace('ONE, TWO', 'Betflare, BEF'), known.projects, known.aliases).map((x) => x.project)).toEqual(['BEF']);
  const store = { projects: async () => [{ name: 'Betflare', slug: 'betflare' }] };
  await expect(slackBonusConfig({}, store)).rejects.toThrow('Настройте');
  const ready = await slackBonusConfig({ BONUS_SLACK_TEAM_ID: cfg.workspace, BONUS_SLACK_CHANNEL_ID: cfg.channel }, store);
  expect(ready.projects).toEqual(new Set(['BETFLARE']));
  expect(ready.legacy.aliases.get('betflare')).toBe('BETFLARE');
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
  read: (f) => rpc('supportos_bonus_catalog_read', { p_project: f.project, p_type: f.type, p_status: f.status, p_search: f.search, p_limit: f.limit, p_offset: f.offset }),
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
  await db.exec(await readFile(migration, 'utf8'));
 });
 beforeEach(async () => { await db.exec('truncate public.supportos_bonus_catalog, public.supportos_bonus_imports'); });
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
  expect(await send(message(6, '#статс'))).toMatchObject({ reply: expect.stringContaining('В архиве: 2') });
  const { rows } = await db.query("select outcome, count(*)::int n from public.supportos_bonus_imports group by 1 order by 1");
  expect(rows).toEqual([{ outcome: 'accepted', n: 5 }, { outcome: 'rejected', n: 1 }]);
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
  await api({ method: 'POST' }, res);
  expect(res.statusCode).toBe(405);
 });
});
