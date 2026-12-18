import { randomBytes, randomUUID } from 'node:crypto';
import { requireUser } from '../_auth.js';
import { readBytes } from '../chatwoot/_body.js';
import { allRows, config, db } from '../supabase-rest.js';
import { can } from '../../shared/access.js';
import { BONUS_PROJECT_ALIASES } from '../../shared/bonus-project-aliases.js';
import { userTeamIds } from '../teams/store.js';
import { validAddress } from '../mail/google.js';
import { checkedBaseUrl, loadSettings, saveSettings, sealSecret, upsert, validSignature, zammad, zammadError, zammadFile } from './client.js';
import { productivity } from './stats.js';
import { directory, isClosedType, syncChanged, syncDirectory, syncTicket, tidyName } from './sync.js';
import { addGroup, removeGroup, syncTeams, syncTeamsNow } from './teams.js';
import { cleanHistory, creditMacros, handoffTag, macroNote, macrosFor } from './history.js';
import { addNotices, listNotices, mentionedUsers, ticketCreator } from './notices.js';
import { backgroundFresh } from '../work/background.js';
import { queueAssignment, queueConflict, withQueueClaim } from './queue-claim.js';

const postActions = new Set(['take', 'update', 'article', 'resolve', 'macro', 'create', 'settings', 'check', 'sync', 'group-team', 'group-add', 'group-delete', 'teams-sync', 'disconnect']);
const adminActions = new Set(['settings', 'check', 'sync', 'group-team', 'group-add', 'group-delete', 'teams-sync', 'disconnect', 'admin']);
const ticketColumns = 'id,number,title,state,state_type,article_count,priority_id,group_id,owner_id,customer_id,customer_name,customer_email,channel,tags,created_at,updated_at,escalation_at,pending_time,first_response_at,close_at';
/** Catch-up sync runs at most this often when someone opens tickets. */
const SYNC_EVERY_MS = 2 * 60_000;
const syncing = new Map();

/**
 * A new address can point at the same server (a tunnel or domain change). The server is the
 * same when every group linked to a team is still there under the same id and name.
 */
async function sameInstance(env, next) {
	const linked = await db(env, 'supportos_zammad_groups?select=id,name&team_id=not.is.null');
	if (!linked.length) return false;
	const groups = await zammad(next, 'groups?per_page=500');
	const names = new Map((groups ?? []).map((group) => [group.id, String(group.name ?? '')]));
	return linked.every((group) => names.get(group.id) === group.name);
}

/**
 * Ids of tickets, people and groups belong to one Zammad server. Moving to another
 * server drops the old copy and team-group links, so the next sync recreates the
 * team groups there instead of pointing teams at unrelated groups with the same ids.
 */
async function forgetInstance(env) {
	for (const table of ['supportos_zammad_articles', 'supportos_zammad_events', 'supportos_zammad_tickets', 'supportos_zammad_users', 'supportos_zammad_groups', 'supportos_zammad_deliveries'])
		await db(env, `${table}?id=not.is.null`, undefined, 'DELETE');
	await db(env, 'supportos_zammad_source_requests?request_id=not.is.null', undefined, 'DELETE');
}
/** Teams and their members are copied to Zammad at most this often on their own. */
const TEAMS_EVERY_MS = 10 * 60_000;
const teamsSyncedAt = new Map();

function syncTeamsQuietly(env, cfg) {
	const last = teamsSyncedAt.get(cfg.baseUrl) ?? 0;
	if (Date.now() - last < TEAMS_EVERY_MS) return Promise.resolve();
	teamsSyncedAt.set(cfg.baseUrl, Date.now());
	return syncTeams(env, cfg)
		.then((result) => { if (result.problems.length) console.warn('zammad teams sync problems', result.problems.slice(0, 5)); })
		.catch((error) => console.warn('zammad teams sync failed', error?.status ?? '', error?.message ?? error));
}

/**
 * Node reads header bytes as Latin-1, so a UTF-8 trigger name such as
 * «SupportOS: синхронизация» arrives garbled. Turn it back into UTF-8.
 */
export function headerText(value) {
	const text = String(value ?? '');
	if (!/[\u0080-\u00ff]/.test(text) || /[^\u0000-\u00ff]/.test(text)) return text;
	const utf8 = Buffer.from(text, 'latin1').toString('utf8');
	return utf8.includes('\uFFFD') ? text : utf8;
}

function checkedId(value) {
	const id = Number(value);
	if (!Number.isSafeInteger(id) || id < 1) throw zammadError('Тикет не найден.', 404);
	return id;
}

function text(value, max, label) {
	if (typeof value !== 'string' || !value.trim()) throw zammadError(`Заполните поле «${label}».`);
	if (value.length > max) throw zammadError(`Поле «${label}» слишком длинное.`);
	return value.trim();
}

/** A ticket's messages; before the files column exists they come without files. */
async function ticketArticles(env, id) {
	const columns = 'id,sender,kind,internal,created_by_id,author,body,created_at';
	try {
		return await db(env, `supportos_zammad_articles?select=${columns},files&ticket_id=eq.${id}&order=created_at`);
	} catch (error) {
		if (!['42703', 'PGRST204'].includes(error?.storageCode)) throw error;
		return db(env, `supportos_zammad_articles?select=${columns}&ticket_id=eq.${id}&order=created_at`);
	}
}

async function people(env) {
	const [users, groups] = await Promise.all([
		db(env, 'supportos_zammad_users?select=id,name,email,agent,active,user_id'),
		db(env, 'supportos_zammad_groups?select=id,name,active,team_id&order=name'),
	]);
	for (const user of users) user.name = tidyName(user.name) || user.email;
	return { users, groups, userById: new Map(users.map((user) => [user.id, user])), groupById: new Map(groups.map((group) => [group.id, group])) };
}

/**
 * Tickets created from a SupportOS chat or letter name their source in the first note.
 * The customer is answered there, from the support mailbox or chat, not by Zammad.
 */
export function ticketSource(articles) {
	// The request note is normally the first message; a later one counts too.
	const link = (articles ?? [])
		.map((article) => /Источник в SupportOS: (\S+)/.exec(String(article?.body ?? ''))?.[1])
		.find(Boolean);
	if (!link) return null;
	try {
		const url = new URL(link);
		if (url.pathname === '/mail' && url.searchParams.get('mailboxId') && url.searchParams.get('threadId')) return { kind: 'mail', path: `${url.pathname}${url.search}` };
		if (url.pathname === '/inbox' && url.searchParams.get('chatId')) return { kind: 'chat', path: `${url.pathname}${url.search}` };
	} catch {
		// Not a link: no source.
	}
	return null;
}

/** A stored ticket as the interface shows it. */
export function ticketView(row, dir, articles) {
	const owner = row.owner_id ? dir.userById.get(row.owner_id) : null;
	const customer = row.customer_id ? dir.userById.get(row.customer_id) : null;
	return {
		id: String(row.id),
		number: row.number,
		title: row.title,
		state: row.state,
		stateType: row.state_type,
		priority: Math.min(3, Math.max(1, Number(row.priority_id) || 2)),
		group: dir.groupById.get(row.group_id)?.name ?? '',
		teamId: dir.groupById.get(row.group_id)?.team_id ?? null,
		owner: owner?.name ?? null,
		customer: {
			name: customer?.name || row.customer_name || row.customer_email || '',
			email: customer?.email || row.customer_email || '',
		},
		channel: row.channel || 'email',
		tags: row.tags ?? [],
		articleCount: row.article_count ?? 0,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		escalationAt: isClosedType(row.state_type) ? null : row.escalation_at,
		pendingUntil: row.pending_time,
		...(articles ? { source: ticketSource(articles) } : {}),
		articles: (articles ?? []).map((article) => ({
			id: String(article.id),
			from: dir.userById.get(article.created_by_id)?.name || article.author || '',
			sender: article.sender === 'Customer' ? 'customer' : article.sender === 'Agent' ? 'agent' : 'system',
			type: article.internal ? 'note' : (['email', 'chat', 'phone', 'web', 'telegram'].find((kind) => article.kind.includes(kind)) ?? 'email'),
			internal: article.internal,
			body: article.body,
			at: article.created_at,
			...(Array.isArray(article.files) && article.files.length ? { files: article.files } : {}),
		})),
	};
}

/** Which tickets a person may see: every queue with tickets.manage, otherwise their teams' groups and their own. */
async function scope(env, user, dir) {
	if (can(user.access, 'tickets.manage')) return { all: true };
	const teams = new Set(await userTeamIds(env, user.id));
	const own = dir.groups.filter((group) => group.team_id && teams.has(group.team_id));
	const mine = dir.users.filter((person) => person.user_id === user.id).map((person) => person.id);
	// A team keeps seeing a ticket it handed over to another team.
	return { all: false, groups: own.map((group) => group.id), mine, handed: own.map((group) => handoffTag(group.name)) };
}

function scopeFilter(seen) {
	if (seen.all) return '';
	const parts = [];
	if (seen.groups.length) parts.push(`group_id.in.(${seen.groups.join(',')})`);
	if (seen.mine.length) parts.push(`owner_id.in.(${seen.mine.join(',')})`);
	if (seen.handed?.length) parts.push(`tags.ov.${encodeURIComponent(`{${seen.handed.map((tag) => `"${tag.replace(/["\\]/g, '')}"`).join(',')}}`)}`);
	return `&or=(${parts.length ? parts.join(',') : 'id.eq.0'})`;
}

/** The mailbox and thread a ticket was made from, when the person may see the ticket. */
async function visibleTicket(env, user, ticketId) {
	if (!/^[1-9]\d{0,17}$/.test(String(ticketId ?? ''))) return false;
	const [row] = await db(env, `supportos_zammad_tickets?select=id,group_id,owner_id,tags&id=eq.${ticketId}`);
	return Boolean(row && allowed(await scope(env, user, await people(env)), row));
}

export async function ticketMailbox(env, user, ticketId) {
	if (!await visibleTicket(env, user, ticketId)) return null;
	return await mailSource(env, ticketId);
}

async function mailSource(env, ticketId) {
	const articles = await db(env, `supportos_zammad_articles?select=body&ticket_id=eq.${ticketId}&order=created_at.asc&limit=5`);
	const source = ticketSource(articles);
	if (source?.kind !== 'mail') return null;
	const params = new URL(source.path, 'https://supportos.invalid').searchParams;
	const mailboxId = params.get('mailboxId');
	const threadId = params.get('threadId');
	if (!/^[0-9a-f-]{36}$/i.test(mailboxId ?? '') || !/^[a-z0-9_-]{1,1600}$/i.test(threadId ?? '')) return null;
	return { mailboxId, threadId };
}

/** The project from the project directory: by the address the letter came to, else by the ticket's project name or code. */
async function replyProject(env, address, name) {
	const [projects, emails] = await Promise.all([
		db(env, 'supportos_projects?select=id,name,slug').catch(() => []),
		db(env, 'supportos_project_emails?select=project_id,type,email').catch(() => []),
	]);
	const found = findProject(projects ?? [], emails ?? [], address, name);
	if (!found) return null;
	return {
		name: found.name, slug: found.slug ?? '',
		emails: (emails ?? []).filter((row) => row.project_id === found.id).map(({ type, email }) => ({ type, email: String(email).toLowerCase() })),
	};
}

export function findProject(projects, emails, address, name) {
	const mail = String(address ?? '').trim().toLowerCase();
	const byAddress = mail && emails.find((row) => String(row.email).trim().toLowerCase() === mail);
	if (byAddress) return projects.find((row) => row.id === byAddress.project_id) ?? null;
	const key = squash(name);
	if (!key) return null;
	const names = new Set([key, ...(BONUS_PROJECT_ALIASES[String(name).trim().toUpperCase()] ?? []).map(squash)]);
	return projects.find((row) => names.has(squash(row.name)) || names.has(squash(row.slug))) ?? null;
}

const squash = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

function allowed(seen, row) {
	return seen.all || seen.groups.includes(row.group_id) || seen.mine.includes(row.owner_id) ||
		Boolean(seen.handed?.length && (row.tags ?? []).some((tag) => seen.handed.includes(tag)));
}

/** Runs the catch-up sync in the background of a request, once per instance at a time. */
async function freshen(env, cfg, wait = false) {
	if (!cfg.connected || cfg.row?.sync_enabled === false) return { zammad: 'off' };
	const last = cfg.row?.last_sync_at ? Date.parse(cfg.row.last_sync_at) : 0;
	if (!cfg.row?.last_error && Date.now() - last < SYNC_EVERY_MS && !wait) return { zammad: 'fresh' };
	if (!wait && await backgroundFresh(env, 'zammad')) return { zammad: 'fresh' };
	if (!syncing.has(cfg.baseUrl)) {
		syncing.set(cfg.baseUrl, syncTeamsQuietly(env, cfg)
			.then(() => syncChanged(env, cfg))
			.catch(async (error) => {
				console.warn('zammad sync failed', error?.status ?? error?.storageCode ?? error?.name ?? '');
				await saveSettings(env, { last_error: String(error?.message ?? 'Синхронизация не удалась').slice(0, 500) }).catch(() => {});
				return { complete: false };
			})
			.finally(() => syncing.delete(cfg.baseUrl)));
	}
	const job = syncing.get(cfg.baseUrl);
	let timer;
	try {
		const result = await Promise.race([job, new Promise((resolve) => { timer = setTimeout(resolve, wait ? 45_000 : 4_000); timer.unref?.(); })]);
		return { zammad: result?.complete ? 'synced' : 'syncing' };
	} finally {
		clearTimeout(timer);
	}
}

/** The minute timer only records a successful catch-up, not a promise timeout or a partial page. */
export async function backgroundZammadSync(env) {
	const cfg = await loadSettings(env);
	if (!cfg.connected) return { zammad: 'off' };
	if (cfg.row?.sync_enabled === false) return { zammad: 'paused' };
	const last = cfg.row?.last_sync_at ? Date.parse(cfg.row.last_sync_at) : 0;
	if (!cfg.row?.last_error && Date.now() - last < 50_000) return { zammad: 'fresh' };
	return freshen(env, cfg, true);
}

async function connection(env, cfg) {
	const [deliveryRows, runs] = await Promise.all([
		db(env, 'supportos_zammad_deliveries?select=id,trigger_name,ticket_id,ok,note,received_at&order=received_at.desc&limit=20').catch(() => []),
		db(env, 'supportos_background_runs?select=ran_at,ok&name=eq.zammad-tick&limit=1').catch(() => null),
	]);
	const deliveries = (deliveryRows ?? []).map((row) => ({ ...row, trigger_name: headerText(row.trigger_name) }));
	const run = runs?.[0];
	return {
		background: run ? { ranAt: run.ran_at, ok: run.ok } : null,
		connected: cfg.connected,
		baseUrl: cfg.baseUrl ?? '',
		hasToken: Boolean(cfg.token),
		hasSecret: Boolean(cfg.secret),
		syncEnabled: cfg.row?.sync_enabled !== false,
		lastSyncAt: cfg.row?.last_sync_at ?? null,
		lastError: cfg.row?.last_error ?? null,
		deliveries,
	};
}

const integrationUsers = new Map();
/** Zammad user behind the integration token, remembered per server. */
async function integrationUserId(cfg) {
	if (!integrationUsers.has(cfg.baseUrl)) {
		const me = await zammad(cfg, 'users/me').catch(() => null);
		if (!me?.id) return null;
		integrationUsers.set(cfg.baseUrl, Number(me.id));
	}
	return integrationUsers.get(cfg.baseUrl);
}

const authorName = (user) => String(user.access?.display_name || user.email || '').trim().slice(0, 200) || null;

async function actorEmail(env, user) {
	const [row] = await db(env, `supportos_users?select=email&id=eq.${user.id}`);
	return row?.email ?? null;
}

/** Zammad changes are made in the agent's own name when Zammad knows them. */
async function onBehalf(env, _cfg, user) {
	const email = await actorEmail(env, user);
	if (!email) return undefined;
	const [person] = await db(env, `supportos_zammad_users?select=id&email=eq.${encodeURIComponent(email.toLowerCase())}&agent=is.true&limit=1`);
	return person ? email : undefined;
}

/**
 * Zammad refuses macros sent on an agent's behalf, so the integration runs it and a short
 * note names the person, which keeps the history honest.
 */
async function runMacro(cfg, id, macro, behalf, user) {
	await zammad(cfg, 'tickets/mass_macro', { method: 'POST', body: { macro_id: Number(macro.id), ticket_ids: [Number(id)] } });
	const note = { body: macroNote(macro.name), type: 'note', internal: true, content_type: 'text/plain' };
	await asAgent(cfg, 'ticket_articles', { method: 'POST', body: { ticket_id: id, ...note } }, behalf).catch(() =>
		zammad(cfg, 'ticket_articles', { method: 'POST', body: { ticket_id: id, ...note, body: signed(note.body, authorName(user)) } }),
	);
}

/**
 * Calls Zammad in the agent's name. SupportOS decides who may work on a ticket (a manager sees
 * every team), while the agent's Zammad account only reaches the groups of their own teams.
 * When Zammad refuses the agent, the integration token makes the change instead.
 */
export async function asAgent(cfg, path, options, behalf, call = zammad) {
	if (!behalf) return call(cfg, path, options);
	try {
		return await call(cfg, path, { ...options, onBehalfOf: behalf });
	} catch (error) {
		if (error?.code !== 'forbidden') throw error;
		return call(cfg, path, options);
	}
}

/** A note or reply written through the integration token still names its author. */
export function signed(body, author) {
	return author ? `${body}\n\n— ${author}` : body;
}

function resolveName(list, value, label) {
	if (value == null || value === '') return null;
	const found = list.find((item) => item.name === value || String(item.id) === String(value));
	if (!found) throw zammadError(`${label} не найден в Zammad.`);
	return found.id;
}

/** Zammad's webhook. Takes the original request: the signature covers its raw bytes. */
export async function handleWebhook(req, res) {
	res.setHeader('Content-Type', 'application/json; charset=utf-8');
	res.setHeader('Cache-Control', 'no-store');
	const send = (status, data) => { res.statusCode = status; return res.end(JSON.stringify(data)); };
	if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
	try {
		const env = config();
		const raw = await readBytes(req, 2_000_000);
		const cfg = await loadSettings(env);
		if (!cfg.connected) return send(409, { error: 'Not connected' });
		if (!validSignature(cfg.secret, raw, req.headers)) return send(401, { error: 'Bad signature' });
		const delivery = String(req.headers['x-zammad-delivery'] ?? '').slice(0, 120) || `none-${randomUUID()}`;
		const trigger = headerText(req.headers['x-zammad-trigger']).slice(0, 200);
		const deliveryTable = 'supportos_zammad_deliveries';
		const deliveryPath = `${deliveryTable}?id=eq.${encodeURIComponent(delivery)}`;
		const [seen] = await db(env, `${deliveryPath}&select=ok`);
		if (seen?.ok) return send(200, { ok: true, duplicate: true });
		const body = JSON.parse(raw.toString('utf8') || '{}');
		const id = Number(body?.ticket?.id);
		let ok = true;
		let note = '';
		if (Number.isSafeInteger(id) && id > 0) {
			try { await syncTicket(env, cfg, id); } catch (error) { ok = false; note = String(error?.message ?? '').slice(0, 300); }
		} else note = 'В запросе нет тикета';
		const result = { id: delivery, trigger_name: trigger, ticket_id: Number.isSafeInteger(id) ? id : null, ok, note, received_at: new Date().toISOString() };
		if (ok) await upsert(env, deliveryTable, result);
		else if (seen) await db(env, `${deliveryPath}&ok=is.false`, result, 'PATCH');
		else await db(env, deliveryTable, result).catch((error) => {
			// Another delivery can finish successfully while this one is copying.
			if (error.storageCode !== '23505') throw error;
		});
		// Zammad retries a failed delivery, which is what a failed copy needs.
		return send(ok ? 200 : 502, { ok });
	} catch (error) {
		if (error instanceof SyntaxError) return send(400, { error: 'Bad JSON' });
		if (error.status === 413) return send(413, { error: 'Request too large' });
		console.warn('zammad webhook failed', error?.status ?? '', error?.message ?? error);
		return send(502, { error: 'Failed' });
	}
}

export default async function handler(req, res) {
	const url = new URL(req.url ?? '/', 'http://localhost');
	const action = url.searchParams.get('action') ?? 'list';
	if (action === 'webhook') return handleWebhook(req, res);
	res.setHeader('Cache-Control', 'private, no-store');
	res.setHeader('Content-Type', 'application/json; charset=utf-8');
	res.setHeader('X-Content-Type-Options', 'nosniff');
	const send = (status, data) => { res.statusCode = status; return res.end(JSON.stringify(data)); };
	try {
		if (req.method !== (postActions.has(action) ? 'POST' : 'GET')) return send(405, { error: 'Метод не поддерживается.' });
		const permission = adminActions.has(action) ? 'tickets.manage' : action === 'stats' ? 'team.stats' : 'tickets.use';
		const user = await requireUser(req, { permission });
		const env = config();
		const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body ?? {});
		const cfg = await loadSettings(env);

		if (action === 'admin') {
			const dir = await people(env);
			const teams = await db(env, 'supportos_teams?select=id,name&order=name');
			return send(200, {
				...(await connection(env, cfg)),
				webhookUrl: `https://${req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost'}/api/zammad/webhook`,
				groups: dir.groups,
				teams,
				agents: dir.users.filter((person) => person.agent).map(({ id, name, email, user_id }) => ({ id, name, email, linked: Boolean(user_id) })),
			});
		}
		if (action === 'settings') {
			const patch = { updated_by: user.id };
			const token = typeof body.token === 'string' ? body.token.trim() : '';
			if (body.baseUrl !== undefined) patch.base_url = checkedBaseUrl(body.baseUrl);
			if (token) {
				if (!/^[A-Za-z0-9_\-.]{16,200}$/.test(token)) throw zammadError('Токен Zammad выглядит неверно. Скопируйте его целиком.');
				patch.token_sealed = sealSecret(env, token, 'zammad-token');
			}
			if (patch.base_url || token) {
				const baseUrl = patch.base_url ?? cfg.baseUrl;
				const candidateToken = token || cfg.token;
				if (!baseUrl || !candidateToken) throw zammadError('Укажите адрес и токен Zammad.');
				const me = await zammad({ connected: true, baseUrl, token: candidateToken }, 'users/me');
				if (!Number.isSafeInteger(me?.id)) throw zammadError('Адрес не вернул данные пользователя Zammad.', 502);
			}
			if (body.newSecret === true) patch.webhook_secret_sealed = sealSecret(env, randomBytes(24).toString('base64url'), 'zammad-webhook');
			if (typeof body.syncEnabled === 'boolean') patch.sync_enabled = body.syncEnabled;
			const switching = Boolean(patch.base_url && cfg.baseUrl && patch.base_url !== cfg.baseUrl)
				&& !(await sameInstance(env, { connected: true, baseUrl: patch.base_url, token: token || cfg.token }));
			if (patch.base_url && patch.base_url !== cfg.baseUrl) {
				patch.sync_cursor = null;
				patch.last_sync_at = null;
				patch.last_error = null;
			}
			if (switching) await forgetInstance(env);
			await saveSettings(env, patch);
			if (switching) teamsSyncedAt.delete(cfg.baseUrl);
			const next = await loadSettings(env);
			const secret = body.newSecret === true ? next.secret : undefined;
			return send(200, { ...(await connection(env, next)), ...(secret ? { secret } : {}) });
		}
		if (action === 'disconnect') {
			await saveSettings(env, { token_sealed: null, webhook_secret_sealed: null, sync_cursor: null, last_error: null, updated_by: user.id });
			return send(200, await connection(env, await loadSettings(env)));
		}
		if (action === 'check') {
			const me = await zammad(cfg, 'users/me');
			const dir = await syncDirectory(env, cfg);
			return send(200, { ok: true, as: [me?.firstname, me?.lastname].filter(Boolean).join(' ') || me?.login || '', groups: dir.groups.length });
		}
		if (action === 'teams-sync') {
			const result = await syncTeams(env, cfg);
			teamsSyncedAt.set(cfg.baseUrl, Date.now());
			return send(200, result);
		}
		if (action === 'sync') {
			await syncDirectory(env, cfg);
			const result = await syncChanged(env, await loadSettings(env), { budgetMs: 45_000 });
			return send(200, result);
		}
		if (action === 'group-team') {
			const group = checkedId(body.groupId);
			const team = body.teamId ? String(body.teamId) : null;
			if (team && (!/^[a-z][a-z0-9_-]{1,39}$/.test(team) || !(await db(env, `supportos_teams?select=id&id=eq.${team}`)).length))
				throw zammadError('Команда не найдена.');
			await db(env, `supportos_zammad_groups?id=eq.${group}`, { team_id: team, updated_at: new Date().toISOString() }, 'PATCH');
			return send(200, { ok: true });
		}

		if (action === 'group-add') {
			if (!cfg.connected) throw zammadError('Zammad не подключён. Подключите его в админке.', 409, 'not-connected');
			const team = body.teamId ? String(body.teamId) : null;
			if (team && (!/^[a-z][a-z0-9_-]{1,39}$/.test(team) || !(await db(env, `supportos_teams?select=id&id=eq.${team}`)).length))
				throw zammadError('Команда не найдена.');
			const group = await addGroup(env, cfg, { name: typeof body.name === 'string' ? body.name : '', teamId: team });
			if (team) await syncTeamsNow(env);
			return send(200, { group });
		}
		if (action === 'group-delete') {
			if (!cfg.connected) throw zammadError('Zammad не подключён. Подключите его в админке.', 409, 'not-connected');
			return send(200, await removeGroup(env, cfg, checkedId(body.groupId)));
		}

		if (action === 'stats') {
			const to = Date.parse(url.searchParams.get('to') ?? '') || Date.now();
			const team = url.searchParams.get('team') || null;
			if (team && !/^[a-z][a-z0-9_-]{1,39}$/.test(team)) throw zammadError('Команда не найдена.');
			const agentParam = url.searchParams.get('agent');
			const agent = agentParam ? Number(agentParam) : null;
			if (agent !== null && !Number.isSafeInteger(agent)) throw zammadError('Сотрудник не найден.');
			const from = Date.parse(url.searchParams.get('from') ?? '') || to - 7 * 86_400_000;
			if (to <= from || to - from > 93 * 86_400_000) throw zammadError('Выберите период не длиннее трёх месяцев.');
			const since = new Date(from - (to - from)).toISOString();
			if (cfg.connected) await freshen(env, cfg);
			const [tickets, articles, events, dir, teams] = await Promise.all([
				allRows(env, `supportos_zammad_tickets?select=id,group_id,owner_id,state_type,created_at,close_at,first_response_at,first_response_escalation_at,close_escalation_at&or=(created_at.gte.${since},close_at.gte.${since},state_type.not.in.(closed,merged,removed))&order=id`),
				allRows(env, `supportos_zammad_articles?select=ticket_id,sender,internal,created_by_id,created_at&sender=eq.Agent&created_at=gte.${since}&order=id`),
				allRows(env, `supportos_zammad_events?select=ticket_id,kind,at&kind=eq.reopen&at=gte.${since}&order=id`),
				people(env),
				db(env, 'supportos_teams?select=id,name'),
			]);
			return send(200, {
				connected: cfg.connected,
				lastSyncAt: cfg.row?.last_sync_at ?? null,
				...productivity({ tickets, articles, events, users: dir.users, groups: dir.groups, teams, team, agent, from, to, tz: url.searchParams.get('tz') || 'UTC' }),
			});
		}

		// Everything below needs a connected Zammad.
		if (action === 'meta') {
			if (!cfg.connected) return send(200, { connected: false });
			const [dir, zdir, teams] = await Promise.all([
				people(env),
				directory(cfg).catch(() => null),
				db(env, 'supportos_teams?select=id,name').catch(() => []),
			]);
			const mine = dir.users.find((person) => person.user_id === user.id);
			const teamName = new Map(teams.map((team) => [team.id, team.name]));
			/** A group linked to a team is shown under the team's name, so both screens read the same. */
			const groupLabels = Object.fromEntries(
				dir.groups.filter((group) => teamName.has(group.team_id)).map((group) => [group.name, teamName.get(group.team_id)]),
			);
			return send(200, {
				connected: true,
				baseUrl: cfg.baseUrl,
				lastSyncAt: cfg.row?.last_sync_at ?? null,
				lastError: cfg.row?.last_error ?? null,
				me: mine?.name ?? null,
				publicEmail: env.ZAMMAD_PUBLIC_EMAIL === 'true',
				groups: dir.groups.filter((group) => group.active).map((group) => group.name),
				groupLabels,
				agents: dir.users.filter((person) => person.agent && person.active).map((person) => person.name),
				// Who can own a ticket of each group: Zammad gives a ticket only to an agent of its group.
				groupAgents: zdir ? Object.fromEntries(zdir.groups.map((group) => [group.name, dir.users
					.filter((person) => person.agent && person.active && group.userIds.includes(person.id))
					.map((person) => person.name)])) : {},
				states: zdir ? [...zdir.states.values()].map(({ name, type }) => ({ name, type })) : [],
			});
		}
		if (!cfg.connected) throw zammadError('Zammad не подключён. Подключите его в админке.', 409, 'not-connected');

		if (action === 'attachment') {
			const id = checkedId(url.searchParams.get('id'));
			const articleId = checkedId(url.searchParams.get('article'));
			const fileId = checkedId(url.searchParams.get('file'));
			const dir = await people(env);
			const [row] = await db(env, `supportos_zammad_tickets?select=id,group_id,owner_id,customer_email&id=eq.${id}`);
			if (!row || !allowed(await scope(env, user, dir), row)) throw zammadError('Тикет не найден.', 404);
			const [article] = await db(env, `supportos_zammad_articles?select=files&id=eq.${articleId}&ticket_id=eq.${id}`);
			const file = (article?.files ?? []).find((item) => String(item.id) === String(fileId));
			if (!file) throw zammadError('Файл не найден.', 404);
			const bytes = await zammadFile(cfg, `ticket_attachment/${id}/${articleId}/${fileId}`);
			res.statusCode = 200;
			res.setHeader('Content-Type', /^[\w.+-]+\/[\w.+-]+$/.test(file.type ?? '') ? file.type : 'application/octet-stream');
			res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name || 'file')}`);
			return res.end(bytes);
		}
		if (action === 'reply-box') {
			const id = url.searchParams.get('id');
			if (!await visibleTicket(env, user, id)) throw zammadError('Тикет не найден.', 404);
			const grant = await mailSource(env, id);
			const [mailbox] = grant
				? await db(env, `supportos_mailboxes?select=id,department_id,address&id=eq.${grant.mailboxId}&limit=1`) ?? []
				: [];
			// Which project the letter came to: another team answers from its own mailbox of that project.
			const [project, teamIds] = await Promise.all([
				replyProject(env, mailbox?.address, url.searchParams.get('project')?.slice(0, 80)),
				userTeamIds(env, user.id).catch(() => []),
			]);
			// Several mailboxes of the project: the agent's own team's address goes first.
			const teams = teamIds.length
				? await db(env, `supportos_teams?select=id,name&id=in.(${teamIds.join(',')})`).catch(() => [])
				: [];
			return send(200, {
				mailboxId: mailbox?.id ?? null, departmentId: mailbox?.department_id ?? null,
				threadId: mailbox ? grant.threadId : null, project,
				teams: [...new Set((teams ?? []).flatMap(({ id, name }) => [id, name].map((value) => String(value).trim().toLowerCase())))],
			});
		}
		if (action === 'notices') {
			const raw = url.searchParams.get('since');
			const since = raw && /^\d{1,15}$/.test(raw) ? Number(raw) : null;
			return send(200, await listNotices(env, user.id, since));
		}
		if (action === 'player') {
			const email = url.searchParams.get('email')?.trim().toLowerCase() ?? '';
			if (!validAddress(email)) return send(200, { tickets: [] });
			const seen = await scope(env, user, await people(env));
			const params = new URLSearchParams({
				select: 'id,number,title,state',
				customer_email: `eq.${email}`,
				state_type: 'not.in.(closed,merged,removed)',
				order: 'updated_at.desc',
				limit: '20',
			});
			const rows = await db(env, `supportos_zammad_tickets?${params}${scopeFilter(seen)}`);
			return send(200, {
				tickets: rows.map((row) => ({ ...row, id: String(row.id), number: String(row.number) })),
			});
		}

		if (action === 'queue-next') {
			const [dir, zdir] = await Promise.all([people(env), directory(cfg)]);
			const seen = await scope(env, user, dir);
			const actor = dir.users.find((person) => person.user_id === user.id && person.agent && person.active);
			if (!actor) return send(200, { ticket: null });
			const group = url.searchParams.get('group');
			const exclude = url.searchParams.get('exclude');
			const ids = zdir.groups.filter((item) =>
				item.userIds.includes(actor.id) && (!group || item.name === group) &&
				(seen.all || seen.groups.includes(item.id))
			).map((item) => item.id);
			let best = null;
			const due = (row) => row.escalation_at ? Date.parse(row.escalation_at) : Number.POSITIVE_INFINITY;
			const order = (a, b) => due(a) - due(b) || b.priority_id - a.priority_id ||
				Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id));
			for (let start = 0; start < ids.length; start += 100) {
				const query = new URLSearchParams({
					select: ticketColumns, group_id: 'in.(' + ids.slice(start, start + 100).join(',') + ')',
					state_type: 'in.(new,open)', or: '(owner_id.is.null,owner_id.eq.1)',
					order: 'escalation_at.asc.nullslast,priority_id.desc,created_at.asc,id.asc', limit: '1',
				});
				if (/^[1-9]\\d{0,17}$/.test(exclude ?? '')) query.set('id', 'neq.' + exclude);
				const [row] = await db(env, 'supportos_zammad_tickets?' + query) ?? [];
				if (row && (!best || order(row, best) < 0)) best = row;
			}
			return send(200, { ticket: best ? ticketView({ ...best, owner_id: null }, dir) : null });
		}

		if (action === 'list') {
			await freshen(env, cfg);
			const dir = await people(env);
			const seen = await scope(env, user, dir);
			const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
			const search = q ? `&or=(title.ilike.*${encodeURIComponent(q.replace(/[*,()]/g, ' '))}*,number.eq.${encodeURIComponent(q.replace(/\D/g, '') || '0')},customer_email.ilike.*${encodeURIComponent(q.replace(/[*,()]/g, ' '))}*)` : '';
			// Closed tickets: the last 30 days, open ones: all.
			const recent = new Date(Date.now() - 30 * 86_400_000).toISOString();
			const filter = `&or=(state_type.not.in.(closed,merged,removed),updated_at.gte.${recent})`;
			const scopeParam = scopeFilter(seen);
			// PostgREST allows one `or` per level: wrap the extra ones in `and`.
			const ors = [filter, search, scopeParam].filter(Boolean).map((part) => part.replace(/^&or=/, 'or'));
			const rows = await db(env, `supportos_zammad_tickets?select=${ticketColumns}&and=(${ors.join(',')})&order=updated_at.desc&limit=500`);
			return send(200, { tickets: rows.map((row) => ticketView(row, dir)), lastSyncAt: cfg.row?.last_sync_at ?? null });
		}
		if (action === 'ticket') {
			const id = checkedId(url.searchParams.get('id'));
			await syncTicket(env, cfg, id).catch((error) => { if (error.status === 404) throw error; });
			const dir = await people(env);
			const [row] = await db(env, `supportos_zammad_tickets?select=${ticketColumns}&id=eq.${id}`);
			if (!row || !allowed(await scope(env, user, dir), row)) throw zammadError('Тикет не найден.', 404);
			const articles = await ticketArticles(env, id);
			return send(200, { ticket: ticketView(row, dir, articles) });
		}
		if (action === 'macros' && !url.searchParams.get('id')) {
			const dir = await people(env);
			const group = resolveName(dir.groups, url.searchParams.get('group'), 'Группа');
			const seen = await scope(env, user, dir);
			if (!group || (!seen.all && !seen.groups.includes(group))) throw zammadError('Эта группа не относится к вашим командам.', 403);
			const nameOf = (id) => dir.groups.find((item) => item.id === id)?.name;
			return send(200, { macros: macrosFor(await zammad(cfg, 'macros?per_page=500'), group, nameOf) });
		}
		if (action === 'history' || action === 'macros') {
			const id = checkedId(url.searchParams.get('id'));
			const dir = await people(env);
			const [row] = await db(env, `supportos_zammad_tickets?select=id,group_id,owner_id,tags&id=eq.${id}`);
			if (!row || !allowed(await scope(env, user, dir), row)) throw zammadError('Тикет не найден.', 404);
			if (action === 'macros') return send(200, { macros: macrosFor(await zammad(cfg, 'macros?per_page=500'), row.group_id) });
			const found = await zammad(cfg, `ticket_history/${id}`);
			// Changes made through the integration token are SupportOS's own, not its owner's.
			const tokenOwner = await integrationUserId(cfg);
			const articles = await db(env, `supportos_zammad_articles?select=internal,author,body,created_at&ticket_id=eq.${id}&internal=is.true&order=created_at`);
			const history = creditMacros(
				cleanHistory(found?.history, {
					userName: (userId) => dir.userById.get(userId)?.name ?? null,
					systemIds: [1, tokenOwner].filter(Boolean),
				}),
				articles,
			);
			return send(200, { history: history.reverse() });
		}
		if (action === 'macro') {
			const id = checkedId(body.id);
			const [dir, [row], behalf] = await Promise.all([
				people(env),
				db(env, `supportos_zammad_tickets?select=id,group_id,owner_id,tags&id=eq.${id}`),
				onBehalf(env, cfg, user),
			]);
			if (!row || !allowed(await scope(env, user, dir), row)) throw zammadError('Тикет не найден.', 404);
			const macro = macrosFor(await zammad(cfg, 'macros?per_page=500'), row.group_id).find((item) => item.id === String(body.macro));
			if (!macro) throw zammadError('Этот макрос не подходит команде тикета.', 409, 'macro-group');
			await runMacro(cfg, id, macro, behalf, user);
			await syncTicket(env, cfg, id);
			const [fresh, [stored], articles] = await Promise.all([
				people(env),
				db(env, `supportos_zammad_tickets?select=${ticketColumns}&id=eq.${id}`),
				ticketArticles(env, id),
			]);
			return send(200, { ticket: ticketView(stored, fresh, articles) });
		}
		if (action === 'take') {
			const id = checkedId(body.id);
			const [dir, [row], zdir] = await Promise.all([
				people(env),
				db(env, `supportos_zammad_tickets?select=id,group_id,owner_id,tags&id=eq.${id}`),
				directory(cfg),
			]);
			const visible = await scope(env, user, dir);
			if (!row || !allowed(visible, row)) throw zammadError('Тикет не найден.', 404);
			const actor = dir.users.find((person) => person.user_id === user.id && person.agent && person.active);
			if (!actor) throw zammadError('Ваш аккаунт не связан с агентом Zammad.', 403);
			const ticket = await withQueueClaim(env, id, async () => {
				const path = `tickets/${id}?expand=true`;
				const live = await zammad(cfg, path);
				if (!allowed(visible, { ...row, group_id: live.group_id, owner_id: live.owner_id })) throw zammadError('Тикет не найден.', 404);
				const group = zdir.groups.find((item) => item.id === live.group_id);
				const change = queueAssignment(live, zdir.states, actor.id, group?.userIds);
				const updated = await asAgent(cfg, path, { method: 'PUT', body: change }, actor.email);
				if (Number(updated?.owner_id) !== Number(actor.id)) throw queueConflict();
				// The remote write has succeeded. A mirror refresh failure must not invite a second claim.
				try {
					await syncTicket(env, cfg, id, { ticket: updated });
					const [stored] = await db(env, `supportos_zammad_tickets?select=${ticketColumns}&id=eq.${id}`);
					if (stored) return ticketView(stored, dir);
				} catch (error) {
					console.warn('Zammad queue mirror refresh failed', error?.storageCode ?? error?.status ?? 'unknown');
				}
				// The client invalidates its mirror; the next detail request will refresh articles.
				return ticketView({ ...row, ...updated, number: updated.number, owner_id: actor.id,
					state: zdir.states.get(updated.state_id)?.name ?? updated.state,
					state_type: zdir.states.get(updated.state_id)?.type,
				}, dir);
			});
			return send(200, { ticket });
		}
		if (action === 'update' || action === 'article' || action === 'resolve') {
			const id = checkedId(body.id);
			const [dir, [row], zdir, behalf] = await Promise.all([
				people(env),
				db(env, `supportos_zammad_tickets?select=id,group_id,owner_id,customer_email,title,number,tags&id=eq.${id}`),
				directory(cfg),
				onBehalf(env, cfg, user),
			]);
			if (!row || !allowed(await scope(env, user, dir), row)) throw zammadError('Тикет не найден.', 404);
			const change = {};
			if (body.state) {
				const state = [...zdir.states.values()].find((item) => item.name === body.state);
				if (!state) throw zammadError('Такого статуса нет в Zammad.');
				change.state_id = state.id;
				if (state.type.startsWith('pending')) change.pending_time = body.pendingUntil || new Date(Date.now() + 86_400_000).toISOString();
			}
			// Solved: the ticket closes, and the result for the player is left as a note.
			const summary = action === 'resolve' && typeof body.summary === 'string' && body.summary.trim() ? text(body.summary, 2000, 'Итог') : '';
			if (action === 'resolve') {
				const closed = [...zdir.states.values()].find((item) => item.type === 'closed');
				if (!closed) throw zammadError('В Zammad нет закрытого статуса.');
				change.state_id = closed.id;
				if (summary) change.article = { body: `Итог для игрока:\n${summary}`, type: 'note', internal: true, content_type: 'text/plain' };
			}
			if (body.priority !== undefined) change.priority_id = Number(body.priority);
			// SupportOS has already checked access to the ticket. A person may move it to a team
			// they are not in, where their Zammad agent has no access, so the token moves it.
			const groupId = body.group !== undefined ? resolveName(dir.groups, body.group, 'Группа') : undefined;
			if (body.owner !== undefined) change.owner_id = body.owner ? resolveName(dir.users.filter((person) => person.agent), body.owner, 'Сотрудник') : 1;
			// Zammad quietly keeps the old owner when the new one has no access to the ticket's group.
			const targetGroup = groupId ?? row.group_id;
			const members = zdir.groups.find((group) => group.id === targetGroup)?.userIds;
			if (change.owner_id && change.owner_id !== 1 && Array.isArray(members) && !members.includes(change.owner_id))
				throw zammadError('Этот сотрудник не состоит в команде тикета. Добавьте его в команду или выберите другого.', 409, 'owner-group');
			if (action === 'article') {
				const internal = body.internal === true;
				if (!internal && env.ZAMMAD_PUBLIC_EMAIL !== 'true')
					throw zammadError('Публичные письма из Zammad отключены. Ответьте в исходной почте или чате.', 409, 'public-email-disabled');
				change.article = { body: text(body.body, 20_000, 'Сообщение'), type: internal ? 'note' : 'email', internal, content_type: 'text/plain' };
				if (!internal) {
					if (!validAddress(row.customer_email)) throw zammadError('В тикете нет действительного email клиента.', 409);
					change.article.to = row.customer_email;
					change.article.subject = row.title ?? '';
				}
			}
			const tagList = (value) => (Array.isArray(value) ? value : []).map((tag) => String(tag).trim().toLowerCase().slice(0, 60)).filter(Boolean).slice(0, 20);
			const addTags = tagList(body.addTags);
			const removeTags = tagList(body.removeTags);
			if (!Object.keys(change).length && groupId === undefined && !addTags.length && !removeTags.length) throw zammadError('Нечего менять.');
			await Promise.all([
				...addTags.map((item) => asAgent(cfg, 'tags/add', { method: 'POST', body: { object: 'Ticket', o_id: id, item } }, behalf)),
				...removeTags.map((item) => asAgent(cfg, 'tags/remove', { method: 'DELETE', body: { object: 'Ticket', o_id: id, item } }, behalf)),
			]);
			let updated;
			if (Object.keys(change).length) {
				const path = `tickets/${id}?expand=true`;
				try {
					updated = await zammad(cfg, path, { method: 'PUT', body: change, onBehalfOf: behalf });
				} catch (error) {
					if (error?.code !== 'forbidden' || !behalf) throw error;
					const article = change.article ? { ...change.article, body: signed(change.article.body, authorName(user)) } : undefined;
					updated = await zammad(cfg, path, { method: 'PUT', body: { ...change, ...(article ? { article } : {}) } });
				}
			}
			if (groupId && groupId !== row.group_id)
				updated = await zammad(cfg, `tickets/${id}?expand=true`, { method: 'PUT', body: { group_id: groupId } });
			await syncTicket(env, cfg, id, { ticket: updated?.title !== undefined ? updated : undefined });
			const [fresh, [stored], articles] = await Promise.all([
				people(env),
				db(env, `supportos_zammad_tickets?select=${ticketColumns}&id=eq.${id}`),
				ticketArticles(env, id),
			]);
			const number = `#${row.number}`;
			const actor = authorName(user) ?? 'Коллега';
			if (action === 'article')
				await addNotices(env, mentionedUsers(change.article.body, dir, user.id).map((userId) => ({
					user_id: userId, ticket_id: id, kind: 'mention',
					title: `${actor} упомянул(а) вас в тикете ${number}`, detail: change.article.body.slice(0, 300),
				})));
			if (action === 'resolve') {
				const creator = await ticketCreator(env, id).catch(() => null);
				if (creator && creator !== user.id)
					await addNotices(env, [{
						user_id: creator, ticket_id: id, kind: 'resolved',
						title: `Тикет ${number} решён: можно ответить игроку`, detail: summary || (row.title ?? ''),
					}]);
			}
			return send(200, { ticket: ticketView(stored, fresh, articles) });
		}
		if (action === 'create') {
			const dir = await people(env);
			const group = resolveName(dir.groups, body.group, 'Группа');
			if (!group) throw zammadError('Выберите группу.');
			const seen = await scope(env, user, dir);
			if (!seen.all && !seen.groups.includes(group)) throw zammadError('Эта группа не относится к вашим командам.', 403);
			const email = text(body.customerEmail, 200, 'Почта клиента').toLowerCase();
			if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw zammadError('Почта клиента указана неверно.');
			const internal = body.internal !== false;
			if (!internal && env.ZAMMAD_PUBLIC_EMAIL !== 'true')
				throw zammadError('Публичные письма из Zammad отключены. Ответьте в исходной почте или чате.', 409, 'public-email-disabled');
			const [behalf, macro] = await Promise.all([
				onBehalf(env, cfg, user),
				body.macro
					? zammad(cfg, 'macros?per_page=500').then((macros) => macrosFor(macros, group).find((item) => item.id === String(body.macro)))
					: null,
			]);
			if (body.macro && !macro) throw zammadError('Этот макрос не подходит выбранной команде.', 409, 'macro-group');
			const ticketBody = (author) => ({
				title: text(body.title, 250, 'Тема'),
				group_id: group,
				customer_id: `guess:${email}`,
				priority_id: Math.min(3, Math.max(1, Number(body.priority) || 2)),
				...(body.owner ? { owner_id: resolveName(dir.users.filter((person) => person.agent), body.owner, 'Сотрудник') } : {}),
				article: { subject: body.title, body: signed(text(body.body, 20_000, 'Сообщение'), author), type: internal ? 'note' : 'email', internal, content_type: 'text/plain', ...(internal ? {} : { to: email }) },
			});
			let created;
			try {
				created = await zammad(cfg, 'tickets?expand=true', { method: 'POST', onBehalfOf: behalf, body: ticketBody(null) });
			} catch (error) {
				if (error?.code !== 'forbidden' || !behalf) throw error;
				created = await zammad(cfg, 'tickets?expand=true', { method: 'POST', body: ticketBody(authorName(user)) });
			}
			if (macro) await runMacro(cfg, created.id, macro, behalf, user);
			await syncTicket(env, cfg, created.id, { ticket: !macro && created?.title !== undefined ? created : undefined });
			const fresh = await people(env);
			const [stored] = await db(env, `supportos_zammad_tickets?select=${ticketColumns}&id=eq.${created.id}`);
			return send(200, { ticket: ticketView(stored, fresh, []) });
		}
		return send(404, { error: 'Действие не найдено.' });
	} catch (error) {
		if (error instanceof SyntaxError) return send(400, { error: 'Некорректный запрос.' });
		if (!error.status || error.status >= 500) console.warn('zammad request failed', action, error?.status ?? '', error?.message ?? error);
		return send(error.status ?? 502, { error: error.status ? error.message : 'Zammad временно недоступен.', code: error.code });
	}
}

