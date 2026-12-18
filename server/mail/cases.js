import { addWorkingMinutes, workingMinutesBetween } from '../../shared/working-hours.js';
import { db } from '../supabase-rest.js';
import { addressOf, gmail, mailboxToken, mailError, mailMetadata, validAddress } from './google.js';
import { automateCases, loadAutomation } from './automation.js';
import { ratingStats } from './rating.js';
import { probeMailbox } from './live.js';
import { workPool } from './work-pool.js';
import { recoverMailboxPage, recoveryPending } from './recovery.js';

// Mail cases: every letter that reaches a connected mailbox becomes a light
// ticket on the Tickets page. Gmail's history tells which messages are new;
// the database keeps one row per thread (supportos_mail_threads) and one per
// message it has seen, so running the sync twice changes nothing.

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const threadPattern = /^[a-z0-9_-]{1,1600}$/i;
const historyPattern = /^\d{1,30}$/;
const backfillDays = 3;
const backfillThreads = 40;
const backfillPages = 20;
const backfillParallel = 10;
const syncReadMs = 32_000;
const dayMs = 86_400_000;
const messagesPerRun = 150;
const withSyncSlot = workPool(6);
const lastSync = new Map();
export const caseStatuses = new Set(['new', 'open', 'pending', 'closed', 'all', 'mine', 'active']);
const caseFields = [
	'mailbox_id', 'gmail_thread_id', 'case_number', 'status', 'assignee_id', 'subject', 'player_email', 'player_name', 'snippet',
	'tag_ids', 'first_inbound_at', 'last_inbound_at', 'inbound_count', 'first_reply_at', 'last_reply_at', 'reply_count', 'closed_at', 'updated_at',
].join(',');
const pageSize = 40;

const skipped = new Set(['SPAM', 'TRASH', 'DRAFT', 'CHAT']);

/** "Name <a@b>" → { email, name }. */
export function senderOf(value) {
	const text = String(value ?? '').trim();
	const parts = /^(.*?)\s*<([^<>]+)>$/.exec(text);
	const email = addressOf(parts?.[2] ?? text);
	const name = parts?.[1]?.trim().replace(/^"|"$/g, '').trim() || null;
	return { email: validAddress(email) ? email : null, name: name ? name.slice(0, 200) : null };
}

/** What the sync records for a Gmail message, or null for spam, drafts and the like. */
export function caseItem(message, mailboxAddress) {
	const meta = mailMetadata(message);
	const labels = meta.labels;
	if (!threadPattern.test(meta.threadId ?? '') || !threadPattern.test(meta.id ?? '')) return null;
	if (labels.some((label) => skipped.has(label))) return null;
	const from = senderOf(meta.from);
	const ours = labels.includes('SENT') || (from.email && from.email === addressOf(mailboxAddress));
	const at = Number.isFinite(meta.date) && meta.date > 0 ? new Date(meta.date).toISOString() : new Date().toISOString();
	if (ours) return { id: meta.id, threadId: meta.threadId, direction: 'out', at };
	return {
		id: meta.id, threadId: meta.threadId, direction: 'in', at,
		subject: meta.subject.slice(0, 500) || null, email: from.email, name: from.name, snippet: meta.snippet.slice(0, 400) || null,
		// Only the rules read it: support+risk@ tells which team the letter is for.
		to: String(meta.to ?? '').slice(0, 500),
	};
}

const metadataPath = (id) => `/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=To`;

async function release(env, mailbox) {
	await db(env, `supportos_mailboxes?id=eq.${mailbox.id}`, { cases_lock_until: null }, 'PATCH').catch(() => {});
}

/** Initial sync covers recent mail; recovery also covers time since the last successful sync. */
async function backfill(g, mailbox, recover) {
	const since = recover ? Date.parse(mailbox.cases_synced_at ?? '') : NaN;
	// An overlap covers Gmail's second precision and arrivals while we committed the old cursor.
	const now = Date.now();
	const query = Number.isFinite(since)
		? `after:${Math.floor(Math.min(since - dayMs, now - backfillDays * dayMs) / 1000)}`
		: `newer_than:${backfillDays}d`;
	const threads = new Set();
	const pages = new Set();
	let page = '';
	for (;;) {
		const params = new URLSearchParams({
			labelIds: 'INBOX', maxResults: String(backfillThreads), q: query, fields: 'nextPageToken,threads(id)',
		});
		if (page) params.set('pageToken', page);
		const list = await g(`/threads?${params}`);
		for (const { id } of list.threads ?? []) if (threadPattern.test(id ?? '')) threads.add(id);
		page = list.nextPageToken ?? '';
		if (!page) break;
		if (pages.has(page) || pages.size >= backfillPages - 1)
			throw mailError('Не удалось загрузить все страницы почты. Курсор не изменён.', 503, 'mail-cases-backfill-incomplete');
		pages.add(page);
	}

	const items = new Map();
	const ids = [...threads];
	const fields = encodeURIComponent('messages(id,threadId,labelIds,snippet,internalDate,payload(headers))');
	for (let offset = 0; offset < ids.length; offset += backfillParallel) {
		const batch = await Promise.all(ids.slice(offset, offset + backfillParallel).map((id) =>
			g(`/threads/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=To&fields=${fields}`)
				.catch((error) => { if (error.status === 404) return null; throw error; }),
		));
		for (const thread of batch) {
			for (const message of thread?.messages ?? []) {
				const item = caseItem(message, mailbox.address);
				if (item) items.set(item.id, item);
			}
		}
	}
	return [...items.values()];
}

async function unseen(env, mailbox, ids) {
	if (!ids.length) return [];
	const known = new Set();
	for (let offset = 0; offset < ids.length; offset += 100) {
		const chunk = ids.slice(offset, offset + 100);
		const rows = await db(env, `supportos_mail_case_messages?select=gmail_message_id&mailbox_id=eq.${mailbox.id}&gmail_message_id=in.(${chunk.join(',')})`);
		for (const row of rows ?? []) known.add(row.gmail_message_id);
	}
	return ids.filter((id) => !known.has(id));
}

/**
 * Turns the mailbox's new letters into cases. Returns the cases that were
 * opened or reopened. One run per mailbox at a time, across server instances.
 * @param {any} env
 * @param {any} cfg
 * @param {any} mailbox
 * @param {{ tokenFor?: typeof mailboxToken, signal?: AbortSignal, throwIfBusy?: boolean }} [options]
 */
export async function syncMailboxCases(env, cfg, mailbox, { tokenFor = mailboxToken, signal, throwIfBusy = false } = {}) {
	signal?.throwIfAborted();
	if (!mailbox?.encrypted_token || mailbox.auth_status === 'reconnect') return [];
	const [turn] = await db(env, 'rpc/supportos_mail_cases_claim', { mail_box: mailbox.id, hold_seconds: 45 }) ?? [];
	if (!turn?.claimed) {
		if (throwIfBusy) throw mailError('Ящик уже синхронизируется.', 409, 'mail-cases-busy');
		return [];
	}
	try {
		signal?.throwIfAborted();
		const token = await tokenFor(cfg, mailbox);
		// The read budget leaves time for the atomic ingest within the 45-second mailbox lock.
		const ownDeadline = AbortSignal.timeout(syncReadMs);
		const deadline = signal ? AbortSignal.any([signal, ownDeadline]) : ownDeadline;
		const g = async (path) => {
			deadline.throwIfAborted();
			return gmail(token, path, { signal: AbortSignal.any([deadline, AbortSignal.timeout(10_000)]) });
		};
		let cursor = historyPattern.test(turn.cursor ?? '') ? turn.cursor : null;
		let items = [];
		let next = cursor;
		let recovering = false;
		let backlog = false;
		if (cursor) {
			try {
				const ids = new Map();
				let page = '';
				for (let round = 0; round < 5; round++) {
					const params = new URLSearchParams({ startHistoryId: cursor, historyTypes: 'messageAdded', maxResults: '200' });
					if (page) params.set('pageToken', page);
					const history = await g(`/history?${params}`);
					for (const record of history.history ?? []) {
						for (const { message } of record.messagesAdded ?? []) {
							if (threadPattern.test(message?.id ?? '') && !(message.labelIds ?? []).some((label) => skipped.has(label))) ids.set(message.id, true);
						}
						if (historyPattern.test(String(record.id ?? ''))) next = String(record.id);
						if (ids.size >= messagesPerRun) break;
					}
					if (ids.size >= messagesPerRun) { backlog = true; break; }
					if (historyPattern.test(String(history.historyId ?? '')) && !history.nextPageToken) next = String(history.historyId);
					page = history.nextPageToken ?? '';
					if (!page) break;
					if (round === 4) backlog = true;
				}
				const fresh = await unseen(env, mailbox, [...ids.keys()]);
				for (let offset = 0; offset < fresh.length; offset += 12) {
					const messages = await Promise.all(fresh.slice(offset, offset + 12).map((id) => g(metadataPath(id)).catch((error) => {
						if (error.status === 404) return null;
						throw error;
					})));
					items.push(...messages.filter(Boolean).map((message) => caseItem(message, mailbox.address)).filter(Boolean));
				}
			} catch (error) {
				// Gmail can drop an old history cursor; reconcile the inbox before replacing it.
				if (error.status !== 404) throw error;
				recovering = true;
				cursor = null;
				backlog = false;
			}
		}
		if (!cursor) {
			// Push notifications can carry only minimal mailbox data; recover the last verified time from storage.
			let snapshot = mailbox;
			const schedulerTime = Date.parse(mailbox.cases_schedule_succeeded_at ?? '');
			const lastRead = Date.parse(mailbox.cases_synced_at ?? '');
			if (recovering && Number.isFinite(schedulerTime) && Number.isFinite(lastRead) && schedulerTime < lastRead)
				snapshot = { ...mailbox, cases_synced_at: mailbox.cases_schedule_succeeded_at };
			if (recovering && mailbox.cases_synced_at === undefined) {
				const [state] = await db(env, `supportos_mailboxes?id=eq.${mailbox.id}&select=cases_synced_at`) ?? [];
				snapshot = { ...mailbox, cases_synced_at: state?.cases_synced_at };
			}
			const original = historyPattern.test(turn.cursor ?? '') ? String(turn.cursor) : null;
			const page = await recoverMailboxPage({ env, mailbox: snapshot, base: original, g, toItem: caseItem });
			if (page) {
				await automateCases(env, mailbox, page.changed, page.items);
				if (!page.complete) {
					mailbox.cases_sync_incomplete = true;
					throw recoveryPending(true);
				}
				mailbox.cases_history_id = page.cursor;
				mailbox.cases_synced_at = new Date().toISOString();
				mailbox.cases_sync_incomplete = false;
				return page.changed.map((row) => ({ ...row, mailbox_id: mailbox.id, address: mailbox.address }));
			}
			// Compatibility for a small existing environment which has not installed the new schema yet.
			const profile = await g('/profile');
			if (!historyPattern.test(String(profile?.historyId ?? ''))) throw mailError('Gmail не вернул историю ящика.', 502);
			next = String(profile.historyId);
			items = await backfill(g, snapshot, recovering);
		}
		deadline.throwIfAborted();
		const changed = await db(env, 'rpc/supportos_mail_cases_ingest', { mail_box: mailbox.id, items, new_cursor: next }) ?? [];
		mailbox.cases_history_id = next;
		mailbox.cases_synced_at = new Date().toISOString();
		mailbox.cases_sync_incomplete = backlog;
		await automateCases(env, mailbox, changed, items);
		if (backlog && throwIfBusy) throw recoveryPending(true);
		return changed.map((row) => ({ ...row, mailbox_id: mailbox.id, address: mailbox.address }));
	} catch (error) {
		if (!error?.lockReleased) await release(env, mailbox);
		throw error;
	}
}

/** True when the board cannot treat an empty mailbox as fully synced. */
export function casesSyncIsIncomplete(box, now = Date.now()) {
	const syncedAt = Date.parse(box.cases_synced_at ?? '');
	const cursor = String(box.cases_history_id ?? '');
	const latest = String(box.history_id ?? '');
	return box.cases_sync_incomplete === true || box.auth_status === 'reconnect' ||
		!historyPattern.test(cursor) || (historyPattern.test(latest) && historyPattern.test(cursor) && BigInt(latest) > BigInt(cursor)) ||
		!Number.isFinite(syncedAt) || now - syncedAt > 15 * 60_000;
}

/** Syncs the mailboxes whose Gmail changed since their cases were last read. Never throws. */
export async function refreshCases(env, cfg, mailboxes, { budget = 8_000, probe = probeMailbox, sync = syncMailboxCases } = {}) {
	const due = mailboxes.filter((box) => box.encrypted_token && box.auth_status !== 'reconnect');
	const work = Promise.all(due.map((mailbox) => withSyncSlot(async () => {
		try {
			const last = lastSync.get(mailbox.id) ?? 0;
			if (Date.now() - last < 4_000) return;
			await probe(env, cfg, mailbox, undefined, due.length >= 100 ? 15_000 : 5_000);
			const stale = !mailbox.cases_history_id || mailbox.history_id !== mailbox.cases_history_id ||
				Date.now() - (Date.parse(mailbox.cases_synced_at ?? '') || 0) > 10 * 60_000;
			if (!stale) return;
			lastSync.set(mailbox.id, Date.now());
			if (lastSync.size > 2000) lastSync.delete(lastSync.keys().next().value);
			await sync(env, cfg, mailbox);
		} catch (error) {
			mailbox.cases_sync_incomplete = true;
			if (error?.code !== 'reconnect') console.error('Mail case sync failed', error?.status ?? error?.storageCode ?? error?.name);
		}
	})));
	await Promise.race([work, new Promise((resolve) => setTimeout(resolve, budget).unref?.())]);
}

/** A reply sent from SupportOS counts at once, with its sender, before the sync sees it. */
export async function recordCaseReply(env, boxId, result, sender) {
	if (!threadPattern.test(result?.id ?? '') || !threadPattern.test(result?.threadId ?? '')) return;
	try {
		await db(env, 'rpc/supportos_mail_cases_ingest', {
			mail_box: boxId, new_cursor: null,
			items: [{ id: result.id, threadId: result.threadId, direction: 'out', at: new Date().toISOString(), sender }],
		});
	} catch (error) {
		// Gmail already sent the letter; the sync will still count it.
		console.error('Mail case reply record failed', error.storageCode ?? error.name);
	}
}

export function caseStatus(row) {
	if (row.status === 'open' && !row.reply_count) return 'new';
	return ['open', 'pending', 'closed'].includes(row.status) ? row.status : 'open';
}

export function caseView(row, mailboxes) {
	const box = mailboxes.get(row.mailbox_id);
	return {
		boxId: row.mailbox_id, address: box?.address ?? '', threadId: row.gmail_thread_id, number: Number(row.case_number),
		status: caseStatus(row), subject: row.subject ?? '', snippet: row.snippet ?? '',
		player: { email: row.player_email ?? null, name: row.player_name ?? null },
		tags: Array.isArray(row.tag_ids) ? row.tag_ids : [], assigneeId: row.assignee_id ?? null, teamId: row.team_id ?? null,
		receivedAt: row.first_inbound_at, lastInboundAt: row.last_inbound_at, firstReplyAt: row.first_reply_at,
		lastReplyAt: row.last_reply_at, closedAt: row.closed_at, inbound: row.inbound_count ?? 0, replies: row.reply_count ?? 0,
	};
}

const like = (value) => value.replace(/[\\%_,.()*"]/g, ' ').trim();

/** PostgREST query of a page of cases in the given mailboxes. */
export function caseQuery(boxIds, params, actor) {
	const status = params.get('status') ?? 'new';
	if (!caseStatuses.has(status)) throw mailError('Неизвестный фильтр обращений.');
	const query = new URLSearchParams({ select: caseFields, first_inbound_at: 'not.is.null', order: 'last_inbound_at.desc.nullslast,case_number.desc' });
	query.set('mailbox_id', `in.(${boxIds.join(',')})`);
	if (status === 'new') { query.set('status', 'eq.open'); query.set('reply_count', 'eq.0'); }
	else if (status === 'open') query.set('status', 'eq.open');
	else if (status === 'pending' || status === 'closed') query.set('status', `eq.${status}`);
	else if (status === 'active') query.set('status', 'in.(open,pending)');
	else if (status === 'mine') { query.set('first_reply_by', `eq.${actor}`); query.set('status', 'neq.closed'); }
	const tag = params.get('tag');
	if (tag) {
		if (!uuid.test(tag)) throw mailError('Выберите тег.');
		query.set('tag_ids', `cs.{${tag}}`);
	}
	const search = like(String(params.get('q') ?? '').slice(0, 100));
	if (search) {
		const number = /^#?(\d{1,15})$/.exec(search)?.[1];
		query.set('or', `(${[number && `case_number.eq.${number}`, `subject.ilike."*${search}*"`, `player_email.ilike."*${search}*"`, `player_name.ilike."*${search}*"`].filter(Boolean).join(',')})`);
	}
	const offset = Number(params.get('offset') ?? 0);
	if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100_000) throw mailError('Проверьте номер страницы.');
	// The tickets board shows every letter still in work at once, so it asks for a longer page.
	const size = params.has('size') ? Number(params.get('size')) : pageSize;
	if (!Number.isSafeInteger(size) || size < 1 || size > 200) throw mailError('Проверьте размер страницы.');
	query.set('limit', String(size + 1));
	query.set('offset', String(offset));
	return { query, offset, size };
}

// The team column comes with the automation migration; until it runs the list reads without it.
let teamColumn = true;
async function readThreads(env, query) {
	if (teamColumn) {
		const withTeam = new URLSearchParams(query);
		withTeam.set('select', `${query.get('select')},team_id`);
		try {
			return await db(env, `supportos_mail_threads?${withTeam}`) ?? [];
		} catch (error) {
			if (error?.storageCode !== '42703') throw error;
			teamColumn = false;
		}
	}
	return await db(env, `supportos_mail_threads?${query}`) ?? [];
}

/** Letters new and unanswered for longer than the team's target: the notifications warn about them. */
export async function overdueCases(env, mailboxes, slaMinutes, now = Date.now(), hours = null) {
	const ids = [...mailboxes.keys()];
	if (!slaMinutes || !ids.length) return [];
	const before = new Date(now - slaMinutes * 60_000).toISOString();
	const rows = [];
	for (let start = 0; start < ids.length && rows.length < 20; start += 120) {
		const query = new URLSearchParams({
			select: caseFields, status: 'eq.open', reply_count: 'eq.0', first_inbound_at: 'not.is.null',
			last_inbound_at: `lt.${before}`, mailbox_id: `in.(${ids.slice(start, start + 120).join(',')})`,
			order: 'last_inbound_at.asc', limit: '20',
		});
		rows.push(...await db(env, `supportos_mail_threads?${query}`) ?? []);
	}
	// Outside working hours the timer stands still: keep only letters past the target in working time.
	return rows
		.filter((row) => !hours || addWorkingMinutes(row.last_inbound_at, slaMinutes, hours) <= now)
		.slice(0, 20).map((row) => caseView(row, mailboxes));
}

export async function listCases(env, mailboxes, params, actor) {
	const boxId = params.get('box');
	if (boxId && !mailboxes.has(boxId)) throw mailError('К этому ящику нет доступа.', 403);
	const ids = boxId ? [boxId] : [...mailboxes.keys()];
	if (!ids.length) return { cases: [], next: null, counts: {} };
	const { query, offset, size } = caseQuery(ids, params, actor);
	const rows = [];
	// Long lists of mailboxes go in chunks so the URL stays short.
	for (let start = 0; start < ids.length; start += 120) {
		if (start) query.set('mailbox_id', `in.(${ids.slice(start, start + 120).join(',')})`);
		else query.set('mailbox_id', `in.(${ids.slice(0, 120).join(',')})`);
		if (ids.length > 120) { query.set('offset', '0'); query.set('limit', String(offset + size + 1)); }
		rows.push(...await readThreads(env, query));
	}
	if (ids.length > 120) rows.sort((a, b) => (Date.parse(b.last_inbound_at ?? '') || 0) - (Date.parse(a.last_inbound_at ?? '') || 0));
	const page = ids.length > 120 ? rows.slice(offset, offset + size + 1) : rows;
	return {
		cases: page.slice(0, size).map((row) => caseView(row, mailboxes)),
		next: page.length > size ? offset + size : null,
	};
}

/** Counts of the queue tabs, for the mailboxes the person works with. */
export async function caseCounts(env, boxIds) {
	if (!boxIds.length) return { new: 0, open: 0, pending: 0 };
	try {
		const counts = await db(env, 'rpc/supportos_mail_case_counts', { box_ids: boxIds });
		if (counts && ['new', 'open', 'pending'].every((key) => Number.isInteger(counts[key]))) return counts;
		throw new Error('Invalid mail case counts');
	} catch (error) {
		if (!['PGRST202', '42883'].includes(error?.storageCode)) throw error;
		// Small legacy environments can still open the board during rollout.
	}
	const counts = { new: 0, open: 0, pending: 0 };
	for (let start = 0; start < boxIds.length; start += 120) {
		const query = new URLSearchParams({
			select: 'status,reply_count', first_inbound_at: 'not.is.null', status: 'in.(open,pending)',
			mailbox_id: `in.(${boxIds.slice(start, start + 120).join(',')})`, limit: '10000',
		});
		for (const row of await db(env, `supportos_mail_threads?${query}`) ?? []) {
			const status = caseStatus(row);
			counts[status === 'new' ? 'new' : status] += 1;
			if (status === 'new') counts.open += 1;
		}
	}
	return counts;
}

/** Open cases with a letter newer than `since`: what the notifications announce. */
export async function caseArrivals(env, mailboxes, since) {
	const ids = [...mailboxes.keys()];
	const from = Date.parse(since ?? '');
	if (!ids.length || !Number.isFinite(from)) return [];
	const rows = [];
	for (let start = 0; start < ids.length; start += 120) {
		const query = new URLSearchParams({
			select: caseFields, status: 'eq.open', last_inbound_at: `gt.${new Date(from).toISOString()}`,
			mailbox_id: `in.(${ids.slice(start, start + 120).join(',')})`, order: 'last_inbound_at.desc', limit: '20',
		});
		rows.push(...await db(env, `supportos_mail_threads?${query}`) ?? []);
	}
	return rows.slice(0, 20).map((row) => caseView(row, mailboxes));
}

// Tags

const tagFields = 'id,name,color';

export async function listTags(env) {
	return await db(env, `supportos_mail_tags?select=${tagFields}&order=name`) ?? [];
}

export async function saveTag(env, actor, body) {
	const name = typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
	if (!name || name.length > 40 || /[\u0000-\u001f]/.test(name)) throw mailError('Введите название тега до 40 символов.');
	const color = Number(body.color ?? 0);
	if (!Number.isInteger(color) || color < 0 || color > 7) throw mailError('Выберите цвет тега.');
	try {
		if (body.id != null) {
			if (!uuid.test(body.id)) throw mailError('Выберите тег.');
			const [tag] = await db(env, `supportos_mail_tags?id=eq.${body.id}&select=${tagFields}`, { name, color }, 'PATCH', { returnRows: true }) ?? [];
			if (!tag) throw mailError('Тег не найден.', 404);
			return tag;
		}
		const [tag] = await db(env, `supportos_mail_tags?select=${tagFields}`, { name, color, created_by: actor }, 'POST', { returnRows: true }) ?? [];
		return tag;
	} catch (error) {
		if (error.storageCode === '23505') throw mailError('Тег с таким названием уже есть.', 409);
		throw error;
	}
}

export async function deleteTag(env, body) {
	if (!uuid.test(body?.id ?? '')) throw mailError('Выберите тег.');
	await db(env, `supportos_mail_tags?id=eq.${body.id}`, undefined, 'DELETE');
	return { ok: true };
}

export async function setCaseTags(env, boxId, body) {
	const threadId = typeof body?.threadId === 'string' && threadPattern.test(body.threadId) ? body.threadId : null;
	if (!threadId) throw mailError('Некорректный ID письма.');
	const ids = Array.isArray(body.tags) ? [...new Set(body.tags)] : null;
	if (!ids || ids.length > 20 || ids.some((id) => typeof id !== 'string' || !uuid.test(id))) throw mailError('Выберите до 20 тегов.');
	if (ids.length) {
		const found = await db(env, `supportos_mail_tags?select=id&id=in.(${ids.join(',')})`) ?? [];
		if (found.length !== ids.length) throw mailError('Один из тегов удалён. Обновите страницу.', 409);
	}
	const [row] = await db(env, `supportos_mail_threads?mailbox_id=eq.${boxId}&gmail_thread_id=eq.${threadId}&first_inbound_at=not.is.null&select=tag_ids`,
		{ tag_ids: ids }, 'PATCH', { returnRows: true }) ?? [];
	if (!row) throw mailError('Обращение не найдено.', 404);
	return { tags: row.tag_ids };
}

// Analytics

const day = (iso) => iso.slice(0, 10);
const minutesBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / 60_000;

function percentile(sorted, share) {
	if (!sorted.length) return null;
	const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1));
	return Math.round(sorted[index]);
}

function responseSummary(values) {
	const sorted = values.filter((value) => Number.isFinite(value) && value >= 0).sort((a, b) => a - b);
	return {
		count: sorted.length,
		median: percentile(sorted, 0.5),
		p90: percentile(sorted, 0.9),
		average: sorted.length ? Math.round(sorted.reduce((sum, value) => sum + value, 0) / sorted.length) : null,
	};
}

/** Pure part of the analytics, from rows already read. */
export function summarizeCases({ cases, replies, closed, backlog, from, to, tags, mailboxes, people, sla = null, ratings = null, teams = new Map() }) {
	const days = new Map();
	for (let at = Date.parse(`${day(from)}T00:00:00Z`); at <= Date.parse(to); at += 86_400_000) {
		days.set(day(new Date(at).toISOString()), { day: day(new Date(at).toISOString()), received: 0, replies: 0, closed: 0 });
	}
	const bump = (iso, key) => { const entry = iso && days.get(day(iso)); if (entry) entry[key] += 1; };
	const byTag = new Map(tags.map((tag) => [tag.id, { id: tag.id, name: tag.name, color: tag.color, cases: 0, open: 0 }]));
	const byBox = new Map();
	const firstResponses = [];
	let answered = 0;
	for (const row of cases) {
		bump(row.first_inbound_at, 'received');
		const box = byBox.get(row.mailbox_id) ?? { id: row.mailbox_id, address: mailboxes.get(row.mailbox_id)?.address ?? '', received: 0, answered: 0, responses: [] };
		box.received += 1;
		if (row.first_reply_at) {
			const minutes = minutesBetween(row.first_inbound_at, row.first_reply_at);
			if (minutes >= 0) { firstResponses.push(minutes); box.responses.push(minutes); }
			answered += 1;
			box.answered += 1;
		}
		byBox.set(row.mailbox_id, box);
		for (const tagId of row.tag_ids ?? []) {
			const tag = byTag.get(tagId);
			if (!tag) continue;
			tag.cases += 1;
			if (row.status !== 'closed') tag.open += 1;
		}
	}
	const agents = new Map();
	const agent = (id) => {
		if (!agents.has(id))
			agents.set(id, { id, name: people.get(id) ?? 'Сотрудник', replies: 0, closed: 0, firstReplies: 0, slaBreached: 0, rated: { good: 0, bad: 0 } });
		return agents.get(id);
	};
	// The response target in working time: answered late, or still unanswered past it.
	const target = { minutes: sla?.minutes ?? 0, met: 0, breached: 0 };
	const byTeam = new Map();
	if (target.minutes) {
		const now = Date.parse(to);
		for (const row of cases) {
			const end = row.first_reply_at ? Date.parse(row.first_reply_at) : now;
			const late = workingMinutesBetween(row.first_inbound_at, end, sla.hours) > target.minutes;
			if (!late && !row.first_reply_at) continue; // Still within the target.
			target[late ? 'breached' : 'met'] += 1;
			if (late && row.first_reply_by) agent(row.first_reply_by).slaBreached += 1;
			if (row.team_id) {
				const team = byTeam.get(row.team_id) ?? { id: row.team_id, name: teams.get(row.team_id) ?? row.team_id, met: 0, breached: 0 };
				team[late ? 'breached' : 'met'] += 1;
				byTeam.set(row.team_id, team);
			}
		}
	}
	const rated = { good: ratings?.good ?? 0, bad: ratings?.bad ?? 0 };
	for (const [id, score] of ratings?.byAgent ?? []) if (id) Object.assign(agent(id).rated, score);
	for (const reply of replies) {
		bump(reply.sent_at, 'replies');
		if (reply.sender_id) agent(reply.sender_id).replies += 1;
	}
	for (const row of closed) {
		bump(row.closed_at, 'closed');
		if (row.closed_by) agent(row.closed_by).closed += 1;
	}
	for (const row of cases) if (row.first_reply_by) agent(row.first_reply_by).firstReplies += 1;
	const waiting = { new: 0, open: 0, pending: 0, oldestNew: null };
	for (const row of backlog) {
		const status = caseStatus(row);
		waiting[status] = (waiting[status] ?? 0) + 1;
		if (status === 'new' && (!waiting.oldestNew || row.first_inbound_at < waiting.oldestNew)) waiting.oldestNew = row.first_inbound_at;
	}
	return {
		from, to,
		totals: { received: cases.length, answered, replies: replies.length, closed: closed.length },
		firstResponse: responseSummary(firstResponses),
		waiting,
		days: [...days.values()],
		tags: [...byTag.values()].sort((a, b) => b.cases - a.cases),
		mailboxes: [...byBox.values()].map(({ responses, ...box }) => ({ ...box, firstResponse: responseSummary(responses).median }))
			.sort((a, b) => b.received - a.received),
		agents: [...agents.values()].sort((a, b) => b.replies - a.replies || b.closed - a.closed),
		sla: { ...target, teams: [...byTeam.values()].sort((a, b) => b.breached - a.breached) },
		ratings: rated,
	};
}

async function chunked(env, table, ids, build) {
	const rows = [];
	for (let start = 0; start < ids.length; start += 120) {
		const query = build(`in.(${ids.slice(start, start + 120).join(',')})`);
		rows.push(...await db(env, `${table}?${query}`) ?? []);
	}
	return rows;
}

export async function caseStats(env, mailboxes, params) {
	const span = Number(params.get('days') ?? 7);
	if (![1, 7, 30, 90].includes(span)) throw mailError('Выберите период.');
	const boxId = params.get('box');
	if (boxId && !mailboxes.has(boxId)) throw mailError('К этому ящику нет доступа.', 403);
	const ids = boxId ? [boxId] : [...mailboxes.keys()];
	// One person's own work: letters they answered first, their replies and closings.
	const agent = params.get('agent');
	if (agent && !uuid.test(agent)) throw mailError('Сотрудник не найден.');
	const to = new Date().toISOString();
	const from = new Date(Date.now() - span * 86_400_000).toISOString();
	const tags = await listTags(env);
	if (!ids.length) return summarizeCases({ cases: [], replies: [], closed: [], backlog: [], from, to, tags, mailboxes, people: new Map() });
	const [allCases, allReplies, allClosed, backlog] = await Promise.all([
		chunked(env, 'supportos_mail_threads', ids, (inBoxes) => new URLSearchParams({
			select: 'mailbox_id,status,tag_ids,first_inbound_at,first_reply_at,first_reply_by,team_id', mailbox_id: inBoxes,
			first_inbound_at: `gte.${from}`, limit: '20000',
		})).catch((error) => {
			if (error?.storageCode !== '42703') throw error;
			return chunked(env, 'supportos_mail_threads', ids, (inBoxes) => new URLSearchParams({
				select: 'mailbox_id,status,tag_ids,first_inbound_at,first_reply_at,first_reply_by', mailbox_id: inBoxes,
				first_inbound_at: `gte.${from}`, limit: '20000',
			}));
		}),
		chunked(env, 'supportos_mail_case_messages', ids, (inBoxes) => new URLSearchParams({
			select: 'sender_id,sent_at', mailbox_id: inBoxes, direction: 'eq.out', sent_at: `gte.${from}`, limit: '50000',
		})),
		chunked(env, 'supportos_mail_threads', ids, (inBoxes) => new URLSearchParams({
			select: 'closed_at,closed_by', mailbox_id: inBoxes, closed_at: `gte.${from}`, first_inbound_at: 'not.is.null', limit: '20000',
		})),
		chunked(env, 'supportos_mail_threads', ids, (inBoxes) => new URLSearchParams({
			select: 'status,reply_count,first_inbound_at', mailbox_id: inBoxes, first_inbound_at: 'not.is.null', status: 'in.(open,pending)', limit: '20000',
		})),
	]);
	const cases = agent ? allCases.filter((row) => row.first_reply_by === agent) : allCases;
	const replies = agent ? allReplies.filter((row) => row.sender_id === agent) : allReplies;
	const closed = agent ? allClosed.filter((row) => row.closed_by === agent) : allClosed;
	const [{ settings }, ratings, teamRows] = await Promise.all([
		loadAutomation(env).catch(() => ({ settings: { slaMinutes: 0 } })),
		ratingStats(env, { from, to, mailboxes: ids, agent }),
		db(env, 'supportos_teams?select=id,name').catch(() => []),
	]);
	const staff = [...new Set([...replies.map((row) => row.sender_id), ...closed.map((row) => row.closed_by), ...cases.map((row) => row.first_reply_by), ...ratings.byAgent.keys()]
		.filter((id) => typeof id === 'string' && uuid.test(id)))];
	const people = new Map();
	for (let start = 0; start < staff.length; start += 120) {
		const rows = await db(env, `supportos_users?select=id,display_name,email&id=in.(${staff.slice(start, start + 120).join(',')})`) ?? [];
		for (const row of rows) people.set(row.id, (row.display_name?.trim() || row.email || 'Сотрудник').slice(0, 120));
	}
	return summarizeCases({
		cases, replies, closed, backlog, from, to, tags, mailboxes, people, ratings,
		sla: settings.slaMinutes ? { minutes: settings.slaMinutes, hours: settings.workingHours } : null,
		teams: new Map((teamRows ?? []).map((row) => [row.id, row.name])),
	});
}
