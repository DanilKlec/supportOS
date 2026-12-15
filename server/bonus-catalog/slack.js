import { createHmac } from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import { readBytes } from '../chatwoot/_body.js';
import { equal } from '../supabase-rest.js';
import { BONUS_PROJECT_ALIASES } from '../../shared/bonus-project-aliases.js';
import { bonusStore } from './data.js';
import { parseSlackBonus, readLegacyConfig } from './legacy-rules.js';
import { BonusInputError } from './parse.js';

const commandLabels = Object.freeze({ 'бонус': 'bonus', 'отмена': 'undo', 'статс': 'stats', 'диагностика': 'help' });
const signature = /^#(бонус|отмена|статс|диагностика)(?:\s|$)/iu;
const slackTs = /^[0-9]{10,12}\.[0-9]{6}$/;
const projectCode = /^[A-Z0-9][A-Z0-9_-]{0,29}$/;
const atom = (v, re) => typeof v === 'string' && re.test(v);
const envList = (v) => (v ?? '').split(/[\s,]+/).filter(Boolean);
const MAX_BODY = 1024 * 1024;

/** Project codes come from the SupportOS project list; BONUS_CATALOG_PROJECT_CODES adds extra ones. */
export function projectCatalog(rows, env = process.env, shortCodes = BONUS_PROJECT_ALIASES) {
 const projects = new Set(envList(env.BONUS_CATALOG_PROJECT_CODES).map((p) => p.toUpperCase()).filter((p) => projectCode.test(p)));
 const aliases = new Map();
 for (const row of Array.isArray(rows) ? rows : []) {
  const code = String(row?.slug ?? '').toUpperCase().replace(/[^A-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
  if (!projectCode.test(code)) continue;
  projects.add(code);
  for (const name of [row.name, row.slug]) if (typeof name === 'string' && name.trim()) aliases.set(name.trim().toLowerCase(), code);
 }
 // Short codes from the old bonus sheet are valid even before they appear in the project list.
 for (const code of Object.keys(shortCodes)) if (projectCode.test(code)) projects.add(code);
 // A full name stands for its short code (betflare -> BEF) when only one code claims it.
 const owners = new Map();
 for (const [code, names] of Object.entries(shortCodes)) for (const name of names) owners.set(name, owners.has(name) ? null : code);
 for (const [name, code] of owners) {
  if (!code || !projects.has(code)) continue;
  aliases.set(name, code);
  for (const [alias, target] of aliases) if (target === name.toUpperCase()) aliases.set(alias, code);
 }
 return { projects, aliases };
}

/** poll: reading the channel with the bot token; the workspace then comes from auth.test. */
export async function slackBonusConfig(env = process.env, store = bonusStore(), { poll = false } = {}) {
 const workspace = env.BONUS_SLACK_TEAM_ID;
 const channel = env.BONUS_SLACK_CHANNEL_ID;
 const token = env.BONUS_SLACK_BOT_TOKEN ?? '';
 const users = new Set(envList(env.BONUS_SLACK_ALLOWED_USERS));
 if ((!(poll && !workspace) && !atom(workspace, /^T[A-Z0-9]{7,}$/)) || !atom(channel, /^[CG][A-Z0-9]{7,}$/) || [...users].some((id) => !atom(id, /^[UW][A-Z0-9]{7,}$/))) {
  throw new Error('Настройте BONUS_SLACK_TEAM_ID и BONUS_SLACK_CHANNEL_ID (и при необходимости BONUS_SLACK_ALLOWED_USERS).');
 }
 const reply = env.BONUS_SLACK_REPLY === '1';
 if ((reply || poll) && !token.startsWith('xoxb-')) throw new Error('Задайте BONUS_SLACK_BOT_TOKEN.');
 const { projects, aliases } = projectCatalog(await store.projects(), env);
 if (!projects.size) throw new Error('Нет проектов: добавьте их в SupportOS или в BONUS_CATALOG_PROJECT_CODES.');
 // Rules saved in the admin win over BONUS_CATALOG_EXTRACTION_RULES.
 const stored = await store.currentRules?.();
 const legacy = readLegacyConfig(typeof stored === 'string' ? { ...env, BONUS_CATALOG_EXTRACTION_RULES: stored } : env, projects);
 // Names from the project list are aliases too; explicit env aliases win.
 for (const [name, code] of aliases) if (!legacy.aliases.has(name)) legacy.aliases.set(name, code);
 const settings = (await store.settings?.()) ?? {};
 // While the bot is off, messages are ignored; after it is switched on, older ones stay ignored.
 const enabled = settings.bot_enabled !== false;
 const since = settings.bot_enabled_at ? Date.parse(settings.bot_enabled_at) / 1000 : 0;
 return { workspace, channel, token, users, projects, legacy, reply, enabled, since: Number.isFinite(since) ? since : 0 };
}

export function getCommand(message, users) {
 if (!message || message.bot_id || message.subtype || typeof message.user !== 'string' || typeof message.text !== 'string') return null;
 if (users.size && !users.has(message.user)) return null;
 // Commands are top-level channel messages; replies in a thread are conversation.
 if (message.thread_ts && message.thread_ts !== message.ts) return null;
 const text = message.text.trim();
 const match = signature.exec(text);
 return match ? { command: commandLabels[match[1].toLowerCase()], payload: text.slice(match[0].length).trim() } : null;
}

export async function slackCall(cfg, method, params, request = fetch) {
 const response = await request('https://slack.com/api/' + method, {
  method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12_000),
  headers: { authorization: 'Bearer ' + cfg.token, 'content-type': 'application/json;charset=utf-8' },
  body: JSON.stringify(params),
 });
 const body = await response.json().catch(() => null);
 if (!response.ok || !body?.ok) {
  const code = typeof body?.error === 'string' && /^[a-z_]{1,40}$/.test(body.error) ? body.error : 'http_' + response.status;
  throw new Error('Slack API: ' + code);
 }
 return body;
}

/** Read methods such as conversations.history take form parameters. */
export async function slackRead(cfg, method, params, request = fetch) {
 const response = await request('https://slack.com/api/' + method + '?' + new URLSearchParams(params), {
  redirect: 'error', signal: AbortSignal.timeout(12_000), headers: { authorization: 'Bearer ' + cfg.token },
 });
 const body = await response.json().catch(() => null);
 if (!response.ok || !body?.ok) {
  const code = typeof body?.error === 'string' && /^[a-z_]{1,40}$/.test(body.error) ? body.error : 'http_' + response.status;
  throw new Error('Slack API: ' + code);
 }
 return body;
}

/** Slack signs every request: v0=HMAC-SHA256(secret, "v0:{timestamp}:{body}"). */
export function verifySlackSignature(headers, bytes, secret, now = Date.now()) {
 const timestamp = String(headers['x-slack-request-timestamp'] ?? '');
 const supplied = String(headers['x-slack-signature'] ?? '');
 if (!/^\d{9,11}$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > 300 || !supplied.startsWith('v0=')) return false;
 const expected = 'v0=' + createHmac('sha256', secret).update(`v0:${timestamp}:`).update(bytes).digest('hex');
 return equal(supplied, expected);
}

export async function runCommand(store, cfg, msg, cmd, importId) {
 if (cmd.command === 'bonus') {
  let parsed;
  try { parsed = await parseSlackBonus(cmd.payload, cfg, msg.ts); }
  catch (error) {
   if (!(error instanceof BonusInputError)) throw error;
   await store.finish(importId, 'rejected');
   return { rejected: true, affected: 0, reply: 'Бонус не записан. ' + error.message };
  }
  const affected = await store.store(importId, parsed.rows);
  let reply = `Записей добавлено: ${affected}. Дубликатов пропущено: ${parsed.rows.length - affected}.`;
  if (parsed.warnings.length) reply += '\nПроверьте:\n' + parsed.warnings.map((w) => '• ' + w).join('\n').slice(0, 2200);
  return { affected, reply };
 }
 if (cmd.command === 'undo') {
  const affected = await store.undo(importId);
  return { affected, reply: affected ? `В архив перенесено записей из твоей последней партии: ${affected}.` : 'Нет твоей партии бонусов для отмены.' };
 }
 if (cmd.command === 'stats') {
  const stats = await store.stats();
  await store.finish(importId, 'accepted');
  let reply = `Активных: ${stats.active}. Скоро: ${stats.upcoming}. Истекли: ${stats.expired}. В архиве: ${stats.archived}.\nДобавлено за 7 дней: ${stats.week}; за 30 дней: ${stats.month}.`;
  if (Object.keys(stats.by_project ?? {}).length) reply += '\nАктивные по проектам: ' + Object.entries(stats.by_project).map(([code, count]) => code + ': ' + count).join(' · ').slice(0, 1800);
  return { affected: 0, reply };
 }
 await store.finish(importId, 'accepted');
 const sheets = cfg.legacy?.sheets && cfg.legacy?.extract
  ? ` Ссылку на Google-таблицу тоже читаю: откройте её на чтение для ${cfg.legacy.sheets.email}.`
  : ' Google-таблицы пока не читаю.';
 return { affected: 0, reply: (cfg.legacy?.extract
  ? 'Принимаю текст анонса после #бонус и проверяю, каких условий не хватает.'
  : 'Принимаю #бонус со строками «Проекты», «Название», «Тип», «Начало», «Конец», «Условия».') + sheets };
}

export async function processSlackCommand(store, cfg, msg, cmd, importId, call = slackCall) {
 let result;
 try { result = await runCommand(store, cfg, msg, cmd, importId); }
 catch (error) {
  // Don't log the message: it may hold internal promo terms.
  console.warn(JSON.stringify({ event: 'bonus_slack_failed', message: /^(Slack API|Bonus extraction provider)/.test(error?.message) ? error.message : 'storage' }));
  await store.finish(importId, 'failed').catch(() => undefined);
  result = { failed: true, affected: 0, reply: 'Не удалось обработать сообщение. Отправьте его ещё раз чуть позже.' };
 }
 if (cfg.reply && result.reply) {
  await call(cfg, 'chat.postMessage', { channel: cfg.channel, thread_ts: msg.ts, text: result.reply, mrkdwn: false, unfurl_links: false, unfurl_media: false })
   .catch(() => console.warn(JSON.stringify({ event: 'bonus_slack_reply_failed' })));
 }
 return result;
}

export function createSlackBonusHandler({ env = process.env, store = () => bonusStore(), call = slackCall, defer = waitUntil, now = Date.now } = {}) {
 return async (req, res) => {
  const send = (status, data) => {
   res.statusCode = status;
   res.setHeader('Content-Type', 'application/json; charset=utf-8');
   res.end(JSON.stringify(data));
  };
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(405, { error: 'Method not allowed' }); }
  const secret = env.BONUS_SLACK_SIGNING_SECRET;
  if (!secret) return send(503, { error: 'Slack signing secret is not configured' });
  let bytes;
  try { bytes = await readBytes(req, MAX_BODY); } catch (error) { return send(error.status ?? 400, { error: 'Bad request' }); }
  if (!verifySlackSignature(req.headers ?? {}, bytes, secret, now())) return send(401, { error: 'Invalid signature' });
  let body;
  try { body = JSON.parse(bytes.toString('utf8')); } catch { return send(400, { error: 'Bad request' }); }
  if (body?.type === 'url_verification' && typeof body.challenge === 'string') return send(200, { challenge: body.challenge });
  if (body?.type !== 'event_callback') return send(200, { ok: true });

  let s, cfg;
  try { s = store(); cfg = await slackBonusConfig(env, s); }
  catch (error) {
   // A configuration problem won't go away on Slack's retry.
   console.warn(JSON.stringify({ event: 'bonus_slack_config', message: String(error?.message ?? '').slice(0, 200) }));
   return send(200, { ok: false });
  }
  const msg = body.event;
  if (body.team_id !== cfg.workspace || msg?.type !== 'message' || msg.channel !== cfg.channel || !atom(msg.ts, slackTs)) return send(200, { ok: true });
  if (!cfg.enabled || Number(msg.ts) < cfg.since) return send(200, { ok: true, ignored: true });
  const cmd = getCommand(msg, cfg.users);
  if (!cmd) return send(200, { ok: true });
  let importId;
  try { importId = await s.claim({ workspace: cfg.workspace, channel: cfg.channel, ts: msg.ts, user: msg.user, command: cmd.command }); }
  catch { return send(500, { error: 'Storage unavailable' }); } // Slack retries the event.
  if (!importId) return send(200, { ok: true, duplicate: true });
  // Slack waits only 3 seconds; parsing an announcement can take longer.
  const work = processSlackCommand(s, cfg, msg, cmd, importId, call);
  defer(work);
  return send(200, { ok: true });
 };
}

const POLL_LOOKBACK_S = 15 * 60;
let teamCache = null;

/**
 * Without Slack event settings: a timer calls this every minute and the bot reads the channel itself,
 * the way BonusHub does. Each message is claimed once, so overlapping runs and the event route never
 * handle it twice. The first run looks back only 15 minutes, so old history is not replayed.
 */
export function createSlackPollHandler({ env = process.env, store = () => bonusStore(), read = slackRead, call = slackCall, defer = waitUntil, now = Date.now } = {}) {
 return async (req, res) => {
  const send = (status, data) => {
   res.statusCode = status;
   res.setHeader('Content-Type', 'application/json; charset=utf-8');
   res.end(JSON.stringify(data));
  };
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(405, { error: 'Method not allowed' }); }
  // The timer sends a secret kept in Supabase Vault; BONUS_SLACK_POLL_SECRET is an optional alternative.
  const given = String(req.headers?.['x-cron-secret'] ?? '');
  const secret = env.BONUS_SLACK_POLL_SECRET ?? '';
  if (given.length < 24) return send(401, { error: 'Unauthorized' });
  let s, cfg;
  try {
   s = store();
   const allowed = (secret.length >= 24 && equal(given, secret)) || (await s.pollSecretOk(given)) === true;
   if (!allowed) return send(401, { error: 'Unauthorized' });
   cfg = await slackBonusConfig(env, s, { poll: true });
   if (!cfg.enabled) return send(200, { ok: true, disabled: true });
   if (!cfg.workspace) {
    if (teamCache?.token !== cfg.token) teamCache = { token: cfg.token, team: (await read(cfg, 'auth.test', {})).team_id };
    cfg.workspace = teamCache.team;
   }
   const last = Number(await s.lastTs(cfg.workspace, cfg.channel)) || 0;
   const oldest = Math.max(last, now() / 1000 - POLL_LOOKBACK_S, cfg.since).toFixed(6);
   const history = await read(cfg, 'conversations.history', { channel: cfg.channel, oldest, limit: '100' });
   const messages = (Array.isArray(history.messages) ? history.messages : []).filter((m) => atom(m?.ts, slackTs)).reverse();
   const commands = [];
   for (const msg of messages) {
    const cmd = getCommand(msg, cfg.users);
    if (!cmd) continue;
    const importId = await s.claim({ workspace: cfg.workspace, channel: cfg.channel, ts: msg.ts, user: msg.user, command: cmd.command });
    if (importId) commands.push({ msg: { ...msg, channel: cfg.channel }, cmd, importId });
   }
   // Answer the timer right away; commands run in order after the response.
   defer((async () => { for (const c of commands) await processSlackCommand(s, cfg, c.msg, c.cmd, c.importId, call); })());
   return send(200, { ok: true, seen: messages.length, queued: commands.length });
  } catch (error) {
   const message = /^Slack API|^Настройте|^Задайте|^Нет проектов/.test(error?.message ?? '') ? error.message : 'storage';
   console.warn(JSON.stringify({ event: 'bonus_slack_poll_failed', message: message.slice(0, 200) }));
   return send(200, { ok: false, error: message });
  }
 };
}

export const pollSlackBonus = createSlackPollHandler();
export default createSlackBonusHandler();
