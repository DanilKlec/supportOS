import { readStats, storeBonusRows, undoLastBonusBatch } from './data.js';
import { BonusInputError } from './parse.js';
import { parseSlackBonus, readLegacyConfig } from './legacy-rules.js';

const slackTs = /^[0-9]{10,12}\.[0-9]{6}$/;
const numericTs = (s) => BigInt(s.replace('.', ''));
const older = (a, b) => numericTs(a) < numericTs(b);
const commandLabels = Object.freeze({ 'бонус': 'bonus', 'отмена': 'undo', 'статс': 'stats', 'диагностика': 'help' });
const signature = /^#(бонус|отмена|статс|диагностика)(?:\s|$)/iu;
const atom = (v, re) => typeof v === 'string' && re.test(v);
const envList = (v) => (v ?? '').split(/[\s,]+/).filter(Boolean);

export function slackBonusConfig(env = process.env) {
 const workspace = env.BONUS_SLACK_TEAM_ID;
 const channel = env.BONUS_SLACK_CHANNEL_ID;
 const token = env.BONUS_SLACK_BOT_TOKEN;
 const users = new Set(envList(env.BONUS_SLACK_ALLOWED_USERS));
 const projects = new Set(envList(env.BONUS_CATALOG_PROJECT_CODES).map((p) => p.toUpperCase()));
 if (!atom(workspace, /^T[A-Z0-9]{7,}$/) || !atom(channel, /^[CG][A-Z0-9]{7,}$/) || typeof token !== 'string' || !token.startsWith('xoxb-') ||
    !users.size || [...users].some((id) => !atom(id, /^[UW][A-Z0-9]{7,}$/)) ||
    !projects.size || [...projects].some((code) => !atom(code, /^[A-Z0-9][A-Z0-9_-]{0,29}$/))) {
  throw new Error('Настройте BONUS_SLACK_TEAM_ID, BONUS_SLACK_CHANNEL_ID, BONUS_SLACK_BOT_TOKEN, BONUS_SLACK_ALLOWED_USERS и BONUS_CATALOG_PROJECT_CODES.');
 }
 return { workspace, channel, token, users, projects, legacy: readLegacyConfig(env, projects), reply: env.BONUS_SLACK_REPLY === '1' };
}

function getCommand(message, users) {
 if (!message || message.bot_id || message.subtype || !users.has(message.user) || typeof message.text !== 'string') return null;
 const text = message.text.trim();
 const match = signature.exec(text);
 return match ? { command: commandLabels[match[1].toLowerCase()], payload: text.slice(match[0].length).trim() } : null;
}

export async function slackCall(cfg, method, params, request = fetch) {
 const url = new URL('https://slack.com/api/' + method);
 if (method === 'conversations.history')
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
 const response = await request(url, {
  method: method === 'conversations.history' ? 'GET' : 'POST',
  redirect: 'error', signal: AbortSignal.timeout(12_000),
  headers: { authorization: 'Bearer ' + cfg.token, ...(method === 'conversations.history' ? {} : {'content-type':'application/json;charset=utf-8'}) },
  ...(method === 'conversations.history' ? {} : { body: JSON.stringify(params) }),
 });
 const body = await response.json().catch(() => null);
 if (!response.ok || !body?.ok) {
  const code = typeof body?.error === 'string' && /^[a-z_]{1,40}$/.test(body.error) ? body.error : 'http_' + response.status;
  throw new Error('Slack API: ' + code);
 }
 return body;
}

export async function messagesSince(cfg, oldest, call = slackCall) {
 const messages = new Map();
 let cursor = '';
 const seen = new Set();
 for (let page = 0; page < 50; page++) {
  const data = await call(cfg, 'conversations.history', {
   channel: cfg.channel, oldest, limit: '100', ...(cursor ? { cursor } : {}),
  });
  if (!Array.isArray(data.messages)) throw new Error('Slack API: malformed_history');
  for (const msg of data.messages) if (atom(msg.ts, slackTs) && older(oldest, msg.ts)) messages.set(msg.ts, msg);
  cursor = String(data.response_metadata?.next_cursor ?? '').trim();
  if (!cursor && !data.has_more) return [...messages.values()].sort((a, b) => older(a.ts, b.ts) ? -1 : 1);
  // Do not advance beyond an uncollected page; retry rather than skipping any message.
  if (!cursor || seen.has(cursor)) throw new Error('Slack API: incomplete_history');
  seen.add(cursor);
 }
 throw new Error('Slack API: history_limit');
}

async function advance(client, cfg, ts) {
 await client.query(`
 insert into supportos_bonus.slack_cursor(workspace_id,channel_id,last_ts) values ($1,$2,$3)
 on conflict(workspace_id,channel_id) do update set last_ts=excluded.last_ts, updated_at=now()
 where supportos_bonus.slack_cursor.last_ts::numeric < excluded.last_ts::numeric
 `, [cfg.workspace, cfg.channel, ts]);
}

export async function processSlackMessage(client, cfg, msg) {
 const cmd = getCommand(msg, cfg.users);
 if (!cmd) {
  await advance(client, cfg, msg.ts);
  return { handled: false };
 }
 let bonuses = [], warnings = [], validation = '';
 if (cmd.command === 'bonus') {
  try { ({ rows: bonuses, warnings } = await parseSlackBonus(cmd.payload, cfg, msg.ts)); }
  catch (error) {
   if (!(error instanceof BonusInputError)) throw error;
   validation = error.message;
  }
 }
 await client.query('begin');
 try {
  const { rows: [job] } = await client.query(`
   insert into supportos_bonus.slack_import(workspace_id,channel_id,message_ts,slack_user_id,command,outcome)
   values ($1,$2,$3,$4,$5,$6) on conflict (workspace_id,channel_id,message_ts) do nothing returning id
  `, [cfg.workspace, cfg.channel, msg.ts, msg.user, cmd.command, validation ? 'rejected' : 'accepted']);
  let reply = '', affected = 0;
  if (job) {
   if (validation) reply = 'Бонус не записан. ' + validation;
   else if (cmd.command === 'bonus') {
    affected = await storeBonusRows(client, job.id, bonuses);
    const skipped = bonuses.length - affected;
    reply = `Записей добавлено: ${affected}. Дубликатов пропущено: ${skipped}.`;
    if (warnings.length) reply += '\nНужно сверить недостающие условия:\n' + warnings.map((warning) => '• ' + warning).join('\n').slice(0, 2200);
   } else if (cmd.command === 'undo') {
    affected = await undoLastBonusBatch(client, msg.user, cfg.channel, cfg.workspace, job.id);
    reply = affected ? `В архив перенесено записей из твоей последней партии: ${affected}.` : 'Нет твоей партии бонусов для отмены.';
   } else if (cmd.command === 'stats') {
    const stats = await readStats(client);
    reply = `Активных: ${stats.active}. Скоро: ${stats.upcoming}. Истекли: ${stats.expired}. В архиве: ${stats.archived}.\nДобавлено за 7 дней: ${stats.week}; за 30 дней: ${stats.month}.`;
    if (Object.keys(stats.by_project).length) reply += '\nАктивные по проектам: ' + Object.entries(stats.by_project).map(([code, count]) => code + ': ' + count).join(' · ').slice(0, 1800);
   } else {
    reply = cfg.legacy?.extract ? 'Принимаю текст анонса после #бонус и проверяю, каких условий не хватает. Google Таблицы не читаю.' : 'Принимаю #бонус со строками «Проекты», «Название», «Тип», «Начало», «Конец», «Условия». Google Таблицы не читаю.';
   }
   await client.query('update supportos_bonus.slack_import set affected = $1 where id = $2', [affected, job.id]);
  }
  await advance(client, cfg, msg.ts);
  await client.query('commit');
  return { handled: Boolean(job), reply, affected, rejected: Boolean(validation) };
 } catch (error) {
  await client.query('rollback').catch(() => undefined);
  throw error;
 }
}

export async function pollSlackBonuses(pool, cfg, { call = slackCall, now = () => Date.now() } = {}) {
 const client = await pool.connect();
 const lockKey = 'supportos-bonus:' + cfg.workspace + ':' + cfg.channel;
 let locked = false;
 try {
  const lock = await client.query('select pg_try_advisory_lock(hashtext($1)::bigint) as locked', [lockKey]);
  locked = lock.rows[0].locked;
  if (!locked) return { skipped: true };
  const state = await client.query('select last_ts from supportos_bonus.slack_cursor where workspace_id = $1 and channel_id = $2', [cfg.workspace, cfg.channel]);
  const oldest = state.rows[0]?.last_ts;
  const identity = await call(cfg, 'auth.test', {});
  if (identity.team_id !== cfg.workspace) throw new Error('Slack API: wrong_workspace');
  if (!oldest) {
   // Install without importing the entire channel history or responding to old messages.
   await advance(client, cfg, (now() / 1_000).toFixed(6));
   return { initialized: true };
  }
  let handled = 0, added = 0, rejected = 0, replyFailures = 0;
  for (const msg of await messagesSince(cfg, oldest, call)) {
   const result = await processSlackMessage(client, cfg, msg);
   if (!result.handled) continue;
   handled++; rejected += Number(result.rejected);
   if (signature.exec(msg.text.trim())?.[1].toLowerCase() === 'бонус') added += result.affected;
   if (cfg.reply && result.reply) {
    try {
     await call(cfg, 'chat.postMessage', { channel: cfg.channel, thread_ts: msg.thread_ts ?? msg.ts, text: result.reply, mrkdwn: false, unfurl_links: false, unfurl_media: false });
    } catch { replyFailures++; }
   }
  }
  return { handled, added, rejected, replyFailures };
 } finally {
  let destroy = false;
  if (locked) {
   try { await client.query('select pg_advisory_unlock(hashtext($1)::bigint)', [lockKey]); }
   catch { destroy = true; }
  }
  client.release(destroy);
 }
}
