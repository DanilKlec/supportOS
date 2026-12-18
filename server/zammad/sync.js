import { convert } from 'html-to-text';
import { db } from '../supabase-rest.js';
import { saveSettings, upsert, zammad } from './client.js';
import { handoffTag } from './history.js';

/** A person's name without placeholder parts such as a lastname of "-". */
export function tidyName(value) {
	return String(value ?? '').split(/\s+/).filter((part) => /[\p{L}\p{N}]/u.test(part)).join(' ');
}

const CLOSED_TYPES = new Set(['closed', 'merged', 'removed']);
const BODY_LIMIT = 20_000;
/** First sync takes tickets changed in the last 90 days. */
const FIRST_SYNC_MINUTES = 90 * 24 * 60;
const directoryCache = new Map();

const iso = (value) => (value ? new Date(value).toISOString() : null);

export function isClosedType(type) {
	return CLOSED_TYPES.has(type);
}

/** Zammad ticket (expand=true) to a row of supportos_zammad_tickets. */
export function ticketRow(ticket, states, tags) {
	const state = typeof ticket.state === 'string' ? ticket.state : (states.get(ticket.state_id)?.name ?? '');
	const customer = typeof ticket.customer === 'string' ? ticket.customer : '';
	return {
		id: ticket.id,
		number: String(ticket.number ?? ticket.id),
		title: String(ticket.title ?? '').slice(0, 500),
		state,
		state_type: states.get(ticket.state_id)?.type ?? (state === 'closed' ? 'closed' : state.startsWith('pending') ? 'pending reminder' : state),
		priority_id: ticket.priority_id ?? null,
		group_id: ticket.group_id ?? null,
		// User 1 is Zammad's "-": nobody.
		owner_id: ticket.owner_id && ticket.owner_id !== 1 ? ticket.owner_id : null,
		customer_id: ticket.customer_id ?? null,
		customer_email: customer.includes('@') ? customer.toLowerCase() : '',
		customer_name: customer.includes('@') ? '' : customer,
		channel: String(ticket.create_article_type ?? ''),
		tags: Array.isArray(tags) ? tags.map(String).slice(0, 50) : [],
		article_count: Number(ticket.article_count) || 0,
		created_at: iso(ticket.created_at),
		updated_at: iso(ticket.updated_at),
		first_response_at: iso(ticket.first_response_at),
		first_response_escalation_at: iso(ticket.first_response_escalation_at),
		close_at: iso(ticket.close_at),
		close_escalation_at: iso(ticket.close_escalation_at),
		escalation_at: iso(ticket.escalation_at),
		pending_time: iso(ticket.pending_time),
		last_contact_customer_at: iso(ticket.last_contact_customer_at),
		last_contact_agent_at: iso(ticket.last_contact_agent_at),
		synced_at: new Date().toISOString(),
	};
}

export function plainBody(article) {
	const body = String(article.body ?? '');
	const text = /html/i.test(String(article.content_type ?? ''))
		? convert(body, { wordwrap: false, selectors: [{ selector: 'img', format: 'skip' }, { selector: 'a', options: { ignoreHref: true } }] })
		: body;
	return text.trim().slice(0, BODY_LIMIT);
}

export function articleRow(article) {
	return {
		id: article.id,
		ticket_id: article.ticket_id,
		sender: String(article.sender ?? ''),
		kind: String(article.type ?? ''),
		internal: article.internal === true,
		created_by_id: article.created_by_id ?? null,
		author: String(article.from ?? article.created_by ?? '').slice(0, 300),
		body: plainBody(article),
		html: false,
		files: (Array.isArray(article.attachments) ? article.attachments : [])
			.filter((file) => Number.isSafeInteger(file?.id))
			.slice(0, 20)
			.map((file) => ({
				id: file.id,
				name: String(file.filename ?? 'file').slice(0, 200),
				size: Number(file.size) || 0,
				type: String(file.preferences?.['Content-Type'] ?? file.preferences?.['Mime-Type'] ?? '').slice(0, 100),
			})),
		created_at: iso(article.created_at),
	};
}

/** States, priorities and groups of a Zammad server, kept for ten minutes. */
export async function directory(cfg, { fresh = false } = {}) {
	const cached = directoryCache.get(cfg.baseUrl);
	if (!fresh && cached && cached.expires > Date.now()) return cached.value;
	const [states, types, priorities, groups] = await Promise.all([
		zammad(cfg, 'ticket_states'),
		zammad(cfg, 'ticket_state_types').catch(() => []),
		zammad(cfg, 'ticket_priorities'),
		zammad(cfg, 'groups?expand=true&per_page=500'),
	]);
	const typeNames = new Map((types ?? []).map((type) => [type.id, type.name]));
	const value = {
		states: new Map((states ?? []).filter((state) => state.active !== false).map((state) => [state.id, {
			id: state.id, name: state.name, type: typeNames.get(state.state_type_id) ?? state.state_type ?? state.name,
		}])),
		priorities: (priorities ?? []).filter((priority) => priority.active !== false).map(({ id, name }) => ({ id, name })),
		groups: (groups ?? []).map((group) => ({ id: group.id, name: String(group.name ?? ''), active: group.active !== false, userIds: group.user_ids ?? [] })),
	};
	directoryCache.set(cfg.baseUrl, { value, expires: Date.now() + 10 * 60_000 });
	return value;
}

async function mapWithLimit(items, limit, fn) {
	const results = [];
	for (let offset = 0; offset < items.length; offset += limit)
		results.push(...await Promise.all(items.slice(offset, offset + limit).map(fn)));
	return results;
}

/** Brings Zammad people into the copy and links agents to SupportOS accounts by email. */
export async function ensureUsers(env, cfg, ids, { refresh = false } = {}) {
	const wanted = [...new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 1))];
	if (!wanted.length) return;
	const known = refresh ? [] : await db(env, `supportos_zammad_users?select=id&id=in.(${wanted.join(',')})`);
	const knownIds = new Set(known.map(({ id }) => id));
	const missing = wanted.filter((id) => !knownIds.has(id)).slice(0, 200);
	if (!missing.length) return;
	const people = (await mapWithLimit(missing, 5, (id) => zammad(cfg, `users/${id}?expand=true`).catch(() => null))).filter(Boolean);
	const staff = await db(env, 'supportos_users?select=id,email');
	const byEmail = new Map(staff.map(({ id, email }) => [String(email ?? '').toLowerCase(), id]));
	await upsert(env, 'supportos_zammad_users', people.map((person) => {
		const email = String(person.email ?? '').toLowerCase();
		const name = tidyName([person.firstname, person.lastname].join(' ')) || person.login || email;
		const roles = Array.isArray(person.roles) ? person.roles : [];
		return {
			id: person.id,
			email,
			name: String(name).slice(0, 200),
			agent: roles.includes('Agent') || roles.includes('Admin'),
			active: person.active !== false,
			user_id: byEmail.get(email) ?? null,
			updated_at: new Date().toISOString(),
		};
	}));
}

/** Groups and their agents; a group keeps the team it is linked to. */
export async function syncDirectory(env, cfg) {
	const dir = await directory(cfg, { fresh: true });
	await upsert(env, 'supportos_zammad_groups', dir.groups.map((group) => ({
		id: group.id, name: group.name, active: group.active, updated_at: new Date().toISOString(),
	})));
	await ensureUsers(env, cfg, dir.groups.flatMap((group) => group.userIds), { refresh: true });
	return dir;
}

/**
 * Copies one ticket with its tags, and its messages when they changed.
 * @param {any} env
 * @param {any} cfg
 * @param {number | string} id
 * @param {{ known?: any, ticket?: any }} [options]
 */
export async function syncTicket(env, cfg, id, { known, ticket: given } = {}) {
	const [dir, ticket, before] = await Promise.all([
		directory(cfg),
		given ?? zammad(cfg, `tickets/${id}?expand=true`),
		known === undefined
			? db(env, `supportos_zammad_tickets?id=eq.${id}&select=article_count,updated_at,articles_synced_at,group_id`).then(([row]) => row)
			: known,
	]);
	// Zammad's article_count leaves out notes made by System (macros, triggers), the copy keeps them,
	// so the copy can hold more messages than Zammad counts, never fewer.
	const needsArticles = !before?.articles_synced_at || before.article_count < ticket.article_count ||
		Date.parse(before.articles_synced_at) < Date.parse(ticket.updated_at);
	const [tags, articles] = await Promise.all([
		zammad(cfg, `tags?object=Ticket&o_id=${ticket.id}`).then((result) => result?.tags ?? []),
		needsArticles ? zammad(cfg, `ticket_articles/by_ticket/${ticket.id}?expand=true`) : null,
	]);
	// A ticket that moves to another team keeps a tag of the team it left, so that team still sees it.
	if (before?.group_id && ticket.group_id && before.group_id !== ticket.group_id) {
		const left = dir.groups.find((group) => group.id === before.group_id)?.name;
		const tag = left ? handoffTag(left) : null;
		if (tag && !tags.includes(tag)) {
			await zammad(cfg, 'tags/add', { method: 'POST', body: { object: 'Ticket', o_id: ticket.id, item: tag } })
				.then(() => tags.push(tag))
				.catch((error) => console.warn('zammad handoff tag failed', ticket.id, error?.message ?? error));
		}
	}
	const row = ticketRow(ticket, dir.states, tags);
	if (needsArticles && (!Array.isArray(articles) || articles.length < (Number(ticket.article_count) || 0)))
		throw Object.assign(new Error('Zammad вернул неполный список сообщений.'), { status: 502 });
	row.article_count = Array.isArray(articles) ? articles.length : Math.max(row.article_count, before?.article_count ?? 0);
	await db(env, 'rpc/supportos_zammad_store_ticket', { ticket_snapshot: row, article_snapshots: articles?.map(articleRow) ?? null });
	await ensureUsers(env, cfg, [row.owner_id, row.customer_id, ...(articles ?? []).map((article) => article.created_by_id)]);
	return row;
}

/**
 * Catch-up: tickets changed since the last sync, oldest change first, until
 * the time budget runs out. The cursor only moves past what was copied.
 */
export async function syncChanged(env, cfg, { budgetMs = 20_000, now = Date.now() } = {}) {
	const started = Date.now();
	const parsedCursor = Date.parse(cfg.row?.sync_cursor ?? '');
	const cursor = Number.isFinite(parsedCursor) ? parsedCursor : null;
	const since = Math.min(cursor ?? now, now) - (cursor === null ? FIRST_SYNC_MINUTES : 5) * 60_000;
	let newest = cursor;
	let copied = 0;
	let complete = true;
	await directory(cfg);
	pages: for (let page = 1; page <= 40; page += 1) {
		const query = new URLSearchParams({
			// The selector works with both Zammad search backends. PostgreSQL treats
			// free-form query syntax as text and finds no tickets by updated_at.
			'condition[ticket.updated_at][operator]': 'after (absolute)',
			'condition[ticket.updated_at][value]': new Date(since).toISOString(),
			per_page: '50', page: String(page), expand: 'true',
		});
		for (const field of ['updated_at', 'id']) {
			query.append('sort_by[]', field);
			query.append('order_by[]', 'asc');
		}
		const found = await zammad(cfg, `tickets/search?${query}`);
		const tickets = Array.isArray(found) ? found : found?.records ?? found?.tickets;
		if (!Array.isArray(tickets)) throw Object.assign(new Error('Zammad вернул неожиданный формат списка тикетов.'), { status: 502 });
		if (!tickets.length) break;
		const ids = tickets.map((ticket) => Number(ticket.id ?? ticket)).filter(Number.isSafeInteger);
		const stored = await db(env, `supportos_zammad_tickets?id=in.(${ids.join(',')})&select=id,article_count,updated_at,articles_synced_at,group_id`);
		const byId = new Map(stored.map((row) => [row.id, row]));
		for (let offset = 0; offset < tickets.length; offset += 5) {
			if (Date.now() - started > budgetMs) { complete = false; break pages; }
			const batch = tickets.slice(offset, offset + 5);
			await Promise.all(batch.map((ticket) => {
				const full = typeof ticket === 'object' ? ticket : null;
				const id = Number(full?.id ?? ticket);
				const before = byId.get(id);
				if (full && before?.articles_synced_at && Date.parse(before.updated_at) >= Date.parse(full.updated_at)) return null;
				return syncTicket(env, cfg, id, { known: before ?? null, ticket: full?.title !== undefined ? full : undefined }).then(() => { copied += 1; });
			}));
			for (const ticket of batch) {
				const at = Date.parse(ticket?.updated_at ?? '');
				if (Number.isFinite(at) && (newest === null || at > newest)) newest = at;
			}
		}
		if (tickets.length < 50) break;
		if (page === 40) complete = false;
	}
	const finishedAt = new Date().toISOString();
	await saveSettings(env, {
		...(complete ? { last_sync_at: finishedAt } : {}),
		last_error: complete ? null : 'Догружается очередь обновлений Zammad.',
		sync_cursor: complete ? new Date(Math.max(newest ?? 0, now - 60_000)).toISOString() : newest ? new Date(newest).toISOString() : cfg.row?.sync_cursor ?? null,
	});
	return { copied, complete, at: finishedAt };
}
