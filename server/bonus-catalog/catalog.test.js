import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readCatalog, readFilters } from './data.js';
import { createBonusCatalogHandler } from './index.js';
import { parseBonusCommand } from './parse.js';
import { messagesSince, pollSlackBonuses, processSlackMessage, slackBonusConfig } from './slack.js';

const cfg = {
 workspace: 'T12345678', channel: 'C12345678', users: new Set(['U12345678', 'U87654321']),
 projects: new Set(['ONE', 'TWO']), reply: false,
};
const text = 'Проекты: ONE, TWO\n*Название:* Осенние условия\nТип: Casino\nНачало: 01.12.2026\nКонец: 31.12.2027\nМин. депозит: 20 EUR\nУсловия: Только для выбранного сегмента';
const message = (ts, body = '#бонус\n' + text, user = 'U12345678') => ({ ts: `1796900000.${String(ts).padStart(6, '0')}`, text: body, user });

describe('bonus parsing', () => {
 it('expands projects and preserves exact supplied units', () => {
  const result = parseBonusCommand(text, cfg.projects);
  expect(result.map((x) => x.project)).toEqual(['ONE', 'TWO']);
  expect(result[0]).toMatchObject({ name: 'Осенние условия', date_start: '2026-12-01', fields: { min_deposit: '20 EUR' } });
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
 it('requires explicit worker access config', () => {
  expect(() => slackBonusConfig({ BONUS_SLACK_BOT_TOKEN: 'xoxb-example' })).toThrow('Настройте');
  expect(slackBonusConfig({
   BONUS_SLACK_BOT_TOKEN: 'xoxb-example', BONUS_SLACK_TEAM_ID: cfg.workspace, BONUS_SLACK_CHANNEL_ID: cfg.channel,
   BONUS_SLACK_ALLOWED_USERS: 'U12345678', BONUS_CATALOG_PROJECT_CODES: 'one TWO',
  }).projects).toEqual(cfg.projects);
 });
});

describe('Slack polling', () => {
 it('collects all pages oldest first and deduplicates overlapping results', async () => {
  const call = vi.fn().mockResolvedValueOnce({ messages: [message(3), message(2)], has_more: true, response_metadata: { next_cursor: 'next' } })
   .mockResolvedValueOnce({ messages: [message(2), message(1)], has_more: false });
  expect((await messagesSince(cfg, message(0).ts, call)).map((x) => x.ts)).toEqual([1,2,3].map((n) => message(n).ts));
  await expect(messagesSince(cfg, message(0).ts, vi.fn().mockResolvedValue({ messages: [], has_more: true }))).rejects.toThrow('incomplete_history');
 });
});

describe('Slack -> PostgreSQL -> protected catalogue', () => {
 let db;
 let client;
 beforeAll(async () => {
  db = new PGlite();
  await db.exec(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
  client = { query: async (...args) => {
   if (typeof args[0] === 'string' && args[0].includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
   if (typeof args[0] === 'string' && args[0].includes('pg_advisory_unlock')) return { rows: [] };
   const res = await db.query(...args);
   return { ...res, rowCount: res.affectedRows ?? res.rows.length };
  }, release: vi.fn() };
 });
 beforeEach(async () => { await db.exec('truncate supportos_bonus.bonus, supportos_bonus.slack_import, supportos_bonus.slack_cursor'); });
 afterAll(async () => { await db?.close(); });
 const filters = (query = '') => readFilters(new URL('http://localhost/?' + query));

 it('initializes without reading history, then writes new commands once', async () => {
  const pool = { connect: async () => client };
  const call = vi.fn(async (_cfg, method) => method === 'auth.test' ? { team_id: cfg.workspace } : { messages: [message(2, '#бонус\n' + text, 'U00000000'), message(1)] });
  const first = await pollSlackBonuses(pool, cfg, { call, now: () => 1796900000000 });
  expect(first).toEqual({ initialized: true });
  expect(call.mock.calls.map(([, method]) => method)).toEqual(['auth.test']);
  expect(await pollSlackBonuses(pool, cfg, { call })).toMatchObject({ handled: 1, added: 2 });
  expect(await pollSlackBonuses(pool, cfg, { call })).toMatchObject({ handled: 0, added: 0 });
  expect(call.mock.calls.some(([, method]) => method === 'chat.postMessage')).toBe(false);
  const response = await readCatalog(client, filters('project=ONE&search=осенние&type=Casino&limit=1'));
  expect(response).toMatchObject({ total: 1, projects: ['ONE','TWO'], types: ['Casino'] });
  expect(response.items[0]).toMatchObject({ project: 'ONE', fields: { min_deposit:'20 EUR' } });
  expect(response.items[0]).not.toHaveProperty('slack_user_id');
  expect((await readCatalog(client, filters('search=%25'))).total).toBe(0);
 });

 it('rejects invalid commands, deduplicates repeated submissions, and archives only the author’s batch', async () => {
  expect(await processSlackMessage(client,cfg,message(1,'#бонус Неполный текст'))).toMatchObject({ rejected: true });
  expect(await processSlackMessage(client,cfg,message(2))).toMatchObject({ affected: 2 });
  expect(await processSlackMessage(client,cfg,message(3))).toMatchObject({ affected: 0 });
  expect(await processSlackMessage(client,cfg,message(4,'#отмена','U87654321'))).toMatchObject({ affected: 0 });
  expect(await processSlackMessage(client,cfg,message(5,'#отмена'))).toMatchObject({ affected: 2 });
  expect((await readCatalog(client, filters())).total).toBe(0);
  expect((await readCatalog(client, filters('status=archived'))).total).toBe(2);
 });

 it('enforces bonuses.read and never opens PostgreSQL for unauthorized requests', async () => {
  const pool = vi.fn(() => client);
  const authorize = vi.fn().mockRejectedValueOnce(Object.assign(new Error('Войдите'), {status: 401})).mockResolvedValueOnce({});
  const api = createBonusCatalogHandler({ authorize, pool });
  const res = { setHeader: vi.fn(), end: vi.fn() };
  await api({ method:'GET', url:'/api/bonus-catalog' },res);
  expect(res.statusCode).toBe(401);
  expect(authorize).toHaveBeenCalledWith(expect.anything(), {permission: 'bonuses.read'});
  expect(pool).not.toHaveBeenCalled();
  await api({ method:'GET', url:'/api/bonus-catalog?limit=101' },res);
  expect(res.statusCode).toBe(400);
  expect(pool).not.toHaveBeenCalled();
  await api({ method:'POST' },res);
  expect(res.statusCode).toBe(405);
 });
});
