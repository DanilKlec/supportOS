import { nextMailCase } from './case-queue.js';
import { scheduleMailboxes } from './scheduler.js';
import { requireUser } from '../_auth.js';
import { config, db } from '../supabase-rest.js';
import { can } from '../../shared/access.js';
import { addressOf, completeGoogle, composeRaw, plainSnippet, forgetMailboxToken, gmail, googleConfig, mailboxToken, mailError, mailMetadata, readMessage, startGoogle, validAddress } from './google.js';
import { importTemplateHtml, mailTemplates } from './templates.js';
import { plainFromMailHtml } from './mail-html.js';
import { folderCount, invalidateFolderCounts } from './folder-counts.js';
import { accessibleMailboxIds, changeMailboxAccess, changeMailGroups, hasMailboxAccess, mailboxAccess, mailGroups } from './access.js';
import { chatContact, threadAddresses } from './player.js';
import { changeMailDepartment, mailDepartments } from './departments.js';
import { ensureWatch, pushConfig, pushProblems } from './push.js';
import { probeMailbox } from './live.js';
import { addQueueStates, addThreadStates, markReplied, threadAssignees, updateThreadState } from './thread-states.js';
import { workPool } from './work-pool.js';
import { caseArrivals, caseCounts, caseStats, casesSyncIsIncomplete, caseView, deleteTag, listCases, listTags, recordCaseReply, refreshCases, syncMailboxCases, saveTag, setCaseTags, overdueCases } from './cases.js';
import { autoCloseCases, deleteQuickReply, deleteRule, drafting, loadAutomation, saveQuickReply, saveRule, saveSettings } from './automation.js';
import { createRating, ratingUrl, withRatingLink } from './rating.js';
import { backgroundFresh } from '../work/background.js';

const mailboxFields = 'id,address,provider,updated_at,auth_status,auth_failed_at,department_id';
const authMarks = new Map();
const decoratedMailboxFields = `${mailboxFields},icon`;
// Server-only columns: the sealed token and the Gmail push (watch) state.
const privateMailboxFields = `${mailboxFields},encrypted_token,watch_expires_at,watch_topic,pushed_at,history_id`;
const pushedAt = (box) => Date.parse(box?.pushed_at ?? '') || 0;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const idPattern = /^[a-z0-9_-]{1,1600}$/i;
const pageSize = 16;
const senderTable = 'supportos_mail_senders';
const statsCache = new Map();
const labelColorCache = new Map();
const folderPages = new Map();
const queuePages = new Map();
const queueRefreshes = new Map();
const queueFilters = new Set(['attention', 'open', 'mine', 'unassigned', 'all']);
const withSnapshotSlot = workPool(8);
const withQueueSlot = workPool(8);

function labelColor(input) {
	const { backgroundColor, textColor } = input ?? {};
	const hex = /^#[0-9a-f]{6}$/i;
	if (typeof backgroundColor !== 'string' || !hex.test(backgroundColor) ||
		typeof textColor !== 'string' || !hex.test(textColor))
		throw mailError('Выберите цвет из палитры Gmail.');
	return { backgroundColor, textColor };
}

function mailboxIcon(value) {
	if (value === null) return null;
	const { text, tone, color, image } = value ?? {};
	if (typeof text !== 'string' || !/^[\p{L}\p{N}]{0,3}$/u.test(text.trim().toUpperCase()) ||
		!Number.isInteger(tone) || tone < 0 || tone > 6)
		throw mailError('Выберите цвет значка и укажите до трёх букв или цифр.');
	if (color != null && (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)))
		throw mailError('Введите цвет значка в формате RGB.');
	if (image != null) {
		const prefix = 'data:image/png;base64,';
		if (typeof image !== 'string' || image.length > 7800 || !image.startsWith(prefix) ||
			!/^[a-z0-9+/]+={0,2}$/i.test(image.slice(prefix.length)))
			throw mailError('Выберите изображение для значка заново.');
		const png = Buffer.from(image.slice(prefix.length), 'base64');
		if (png.length < 33 || png.subarray(0, 16).toString('hex') !== '89504e470d0a1a0a0000000d49484452' ||
			png.readUInt32BE(16) !== 36 || png.readUInt32BE(20) !== 36)
			throw mailError('Выберите изображение для значка заново.');
	}
	return { text: text.trim().toUpperCase(), tone, ...(color ? { color: color.toLowerCase() } : {}), ...(image ? { image } : {}) };
}

function safeId(raw) {
	if (typeof raw !== 'string' || !idPattern.test(raw)) throw mailError('Некорректный ID письма или ярлыка.');
	return raw;
}

const safeAttachmentId = (raw) => typeof raw === 'string' && /^inline-\d+(?:\.\d+){0,16}$/.test(raw) ? raw : safeId(raw);

async function collect(items, worker, concurrency = 6) {
	// Пул воркеров: медленный ящик не задерживает остальные (важно при 100+ ящиках).
	const results = new Array(items.length);
	let next = 0;
	const run = async () => {
		while (next < items.length) {
			const index = next++;
			results[index] = await worker(items[index], index);
		}
	};
	await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run));
	return results;
}

async function accessMailboxes(env, actor, admin, withToken = false) {
	const select = withToken ? privateMailboxFields : decoratedMailboxFields;
	if (admin) return db(env, `supportos_mailboxes?select=${select}&order=address`);
	const ids = await accessibleMailboxIds(env, actor);
	if (!ids.length) return [];
	return db(env, `supportos_mailboxes?select=${select}&id=in.(${ids.join(',')})&order=address`);
}

async function accessMailbox(env, actor, admin, mailboxId) {
	if (!uuid.test(mailboxId ?? '')) throw mailError('Выберите почтовый ящик.');
	if (!admin) {
		if (!await hasMailboxAccess(env, mailboxId, actor)) throw mailError('К этому ящику нет доступа.', 403);
	}
	const [mailbox] = await db(env, `supportos_mailboxes?select=${privateMailboxFields}&id=eq.${mailboxId}&limit=1`);
	if (!mailbox) throw mailError('Почтовый ящик не найден.', 404);
	return mailbox;
}

/**
 * Google revokes a mailbox's access after a password change, a 2FA reset or a
 * removed permission. Remember it on the mailbox, so the admin page shows it,
 * and clear it as soon as the mailbox works again. Writes only on a change.
 */
export async function recordMailboxAuth(env, mailbox, ok) {
	const status = ok ? 'ok' : 'reconnect';
	// The row was just read, so its status is the truth; the memo only covers rows read without it.
	const known = mailbox.auth_status ?? authMarks.get(mailbox.id) ?? 'ok';
	if (known === status) return;
	mailbox.auth_status = status;
	authMarks.set(mailbox.id, status);
	if (authMarks.size > 500) authMarks.delete(authMarks.keys().next().value);
	try {
		await db(env, `supportos_mailboxes?id=eq.${mailbox.id}`, ok
			? { auth_status: 'ok', auth_failed_at: null }
			: { auth_status: 'reconnect', auth_failed_at: new Date().toISOString() }, 'PATCH');
	} catch (error) {
		mailbox.auth_status = known;
		authMarks.delete(mailbox.id);
		console.error('Mailbox auth status failed', error.storageCode ?? error.name);
	}
}

/** Gmail refused the mailbox's access token: Google revoked it, so ask for a new one next time. */
async function mailboxRevoked(env, mailbox) {
	forgetMailboxToken(mailbox.id);
	await recordMailboxAuth(env, mailbox, false);
}

async function mailboxAccessToken(env, cfg, mailbox, options) {
	try {
		const token = await mailboxToken(cfg, mailbox, options);
		await recordMailboxAuth(env, mailbox, true);
		return token;
	} catch (error) {
		if (error.code === 'reconnect') await mailboxRevoked(env, mailbox);
		throw error;
	}
}

async function addStaffSenders(env, boxId, messages) {
	const ids = messages.filter(({ id, labels }) => labels.includes('SENT') && typeof id === 'string' && idPattern.test(id)).map(({ id }) => id);
	if (!ids.length) return messages;
	const query = new URLSearchParams({
		select: 'gmail_message_id,sender_name', mailbox_id: `eq.${boxId}`, gmail_message_id: `in.(${ids.join(',')})`,
	});
	try {
		const rows = await db(env, `${senderTable}?${query}`);
		const senders = new Map(rows.map(({ gmail_message_id, sender_name }) => [gmail_message_id, sender_name]));
		return messages.map((message) => senders.has(message.id)
			? { ...message, staffSender: senders.get(message.id) }
			: message);
	} catch (error) {
		console.error('Mail sender lookup failed', error.storageCode ?? error.name);
		return messages;
	}
}

async function threadRow(g, item, label) {
	try {
		const filter = encodeURIComponent('id,messages(id,threadId,labelIds,snippet,internalDate,payload(headers))');
		const thread = await g(`/threads/${safeId(item.id)}?format=metadata&fields=${filter}`);
		const messages = thread.messages ?? [];
		const message = label === 'SENT'
			? messages.findLast(({ labelIds }) => labelIds?.includes('SENT'))
			: messages.at(-1);
		return message ? {
			...mailMetadata(message), count: messages.length,
			customerLast: label !== 'SENT' && !message.labelIds?.some((id) => id === 'SENT' || id === 'DRAFT'),
			snippet: plainSnippet(label === 'SENT' ? message.snippet : item.snippet ?? message.snippet),
			threadLabels: [...new Set(messages.flatMap(({ labelIds }) => labelIds ?? []))],
		} : null;
	} catch (error) { if (error.status === 404) return null; throw error; }
}

async function folder(env, boxId, g, url, withStates = true) {
	const label = url.searchParams.get('label') ?? 'INBOX';
	const search = (url.searchParams.get('q') ?? '').trim();
	const token = url.searchParams.get('page');
	if (search.length > 300 || (token && token.length > 512)) throw mailError('Слишком длинный поисковый запрос.');
	const params = new URLSearchParams({ maxResults: String(pageSize) });
	if (token) params.set('pageToken', token);
	if (search) params.set('q', search);
	if (label === 'DRAFT') {
		const result = await g(`/drafts?${params}`);
		const rows = await collect(result.drafts ?? [], async (item) => {
			try {
				const fields = encodeURIComponent('id,message(id,threadId,labelIds,snippet,internalDate,payload(headers))');
				const draft = await g(`/drafts/${safeId(item.id)}?format=full&fields=${fields}`);
				return { ...mailMetadata(draft.message), draftId: draft.id, count: 1 };
			} catch (error) { if (error.status === 404) return null; throw error; }
		});
		return { rows: rows.filter(Boolean), next: result.nextPageToken ?? null };
	}
	if (label === 'STARRED') params.set('q', `${search} is:starred`.trim());
	else if (label === 'SNOOZED') params.set('q', `${search} in:snoozed`.trim());
	// Unread across the mailbox, spam included (the row carries SPAM, the screen marks it); the trash stays out.
	else if (label === 'UNREAD') {
		params.append('labelIds', 'UNREAD');
		params.set('q', `${search} -in:trash`.trim());
	}
	else if (label !== 'ALL') {
		params.append('labelIds', safeId(label));
		if (label.startsWith('CATEGORY_')) params.append('labelIds', 'INBOX');
	}
	if (label === 'TRASH' || label === 'SPAM' || label === 'UNREAD') params.set('includeSpamTrash', 'true');
	params.set('fields', 'threads(id,snippet),nextPageToken');
	const result = await g(`/threads?${params}`);
	const rows = await collect(result.threads ?? [], (item) => threadRow(g, item, label));
	const senders = await addStaffSenders(env, boxId, rows.filter(Boolean));
	const messages = withStates ? await addThreadStates(env, boxId, senders) : senders;
	return { rows: messages.map(({ threadLabels, ...row }) => ({ ...row, labels: threadLabels })), next: result.nextPageToken ?? null };
}

function folderPage(env, cfg, box, url) {
	const load = async () => {
		const token = await mailboxAccessToken(env, cfg, box);
		return folder(env, box.id, (path) => gmail(token, path), url);
	};
	const label = url.searchParams.get('label') ?? 'INBOX';
	if (label === 'DRAFT' || url.searchParams.get('page') || url.searchParams.get('q')?.trim()) return load();
	safeId(label);
	let mailbox = folderPages.get(box.id);
	if (mailbox?.version !== box.encrypted_token) {
		if (!mailbox && folderPages.size >= 600) folderPages.delete(folderPages.keys().next().value);
		mailbox = { version: box.encrypted_token, pages: new Map() };
		folderPages.set(box.id, mailbox);
	}
	const { pages } = mailbox;
	const cached = pages.get(label);
	// Gmail pushed a change after this page was read: read it again now.
	if (cached?.expires > Date.now() && !(pushedAt(box) > cached.started)) return cached.promise;
	if (!cached && pages.size >= 6) pages.delete(pages.keys().next().value);
	const entry = { expires: Infinity, started: Date.now() };
	entry.promise = load().then((result) => {
		entry.expires = Date.now() + 8_000;
		return result;
	}).catch((error) => {
		if (pages.get(label) === entry) pages.delete(label);
		throw error;
	});
	pages.set(label, entry);
	return entry.promise;
}

// Inbox of one mailbox for the shared queue. One cheap probe per poll; when the
// newest inbox message changed, the thread list is read again, but only threads
// whose historyId changed are fetched (so a deep queue stays cheap).
const queueDepth = 60;
async function readQueuePage(env, cfg, box, cached, refresh, signal) {
	signal.throwIfAborted();
	const started = Date.now();
	const pushed = pushedAt(box);
	const token = await mailboxAccessToken(env, cfg, box);
	const g = (path) => gmail(token, path, { signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
	const probe = await g('/messages?labelIds=INBOX&maxResults=1&fields=messages(id)');
	const latest = probe.messages?.[0]?.id ?? '';
	if (cached && cached.latest === latest && pushed <= cached.at && started - cached.at < 45_000) {
		cached.probedAt = started;
		return cached.rows;
	}
	const known = cached?.threads;
	const list = await g(`/threads?labelIds=INBOX&maxResults=${queueDepth}&fields=${encodeURIComponent('threads(id,snippet,historyId)')}`);
	const threads = new Map();
	const rows = await collect(list.threads ?? [], async (item) => {
		const hit = known?.get(item.id);
		const row = hit && item.historyId && hit.historyId === item.historyId ? hit.row : await threadRow(g, item, 'INBOX');
		if (row) threads.set(item.id, { historyId: item.historyId, row });
		return row;
	}, 8);
	const senders = await addStaffSenders(env, box.id, rows.filter(Boolean));
	const page = senders.map(({ threadLabels, ...row }) => ({ ...row, labels: threadLabels, boxId: box.id }));
	if (queueRefreshes.get(box.id) === refresh) {
		if (!queuePages.has(box.id) && queuePages.size >= 1000) queuePages.delete(queuePages.keys().next().value);
		queuePages.set(box.id, { version: box.encrypted_token, latest, rows: page, threads, at: started, probedAt: started });
	}
	return page;
}

function queueRows(env, cfg, box, signal) {
	const page = queuePages.get(box.id);
	const cached = page?.version === box.encrypted_token ? page : undefined;
	if (cached && Date.now() - cached.probedAt < 10_000 && pushedAt(box) <= cached.probedAt) return Promise.resolve(cached.rows);
	const pending = queueRefreshes.get(box.id);
	if (pending?.version === box.encrypted_token) return pending.promise;
	const refresh = { version: box.encrypted_token };
	refresh.promise = withQueueSlot(() => readQueuePage(env, cfg, box, cached, refresh, signal)).finally(() => {
		if (queueRefreshes.get(box.id) === refresh) queueRefreshes.delete(box.id);
	});
	queueRefreshes.set(box.id, refresh);
	return refresh.promise;
}

function invalidateQueue(boxId) {
	queuePages.delete(boxId);
	queueRefreshes.delete(boxId);
}

export function queueMatches(row, filter, actor) {
	const state = row.state ?? { status: 'open', assignee: null };
	if (filter === 'all') return true;
	if (state.status === 'closed') return false;
	// Every letter that is not closed, whoever took it: for teams that do not assign letters.
	if (filter === 'open') return true;
	if (filter === 'mine') return state.assignee?.id === actor;
	if (filter === 'unassigned') return !state.assignee;
	return !state.assignee || state.assignee.id === actor;
}

async function readSnapshot(env, cfg, mailbox, previous) {
	const signal = AbortSignal.timeout(4_000);
	const expired = new Promise((_, reject) => {
		signal.addEventListener('abort', () => reject(signal.reason), { once: true });
	});
	const token = await Promise.race([mailboxAccessToken(env, cfg, mailbox), expired]);
	const g = (path) => gmail(token, path, { signal });
	const [label, latest, spam] = await Promise.allSettled([
		g('/labels/INBOX?fields=messagesUnread'),
		g('/messages?labelIds=INBOX&maxResults=1&fields=messages(id,threadId)'),
		// Gmail files some customer letters as spam; the queue warns about them so they are not lost.
		g('/labels/SPAM?fields=messagesUnread'),
	]);
	if (label.status === 'rejected') throw label.reason;
	if (latest.status === 'rejected') throw latest.reason;
	const recent = latest.value.messages?.[0];
	const recentId = recent?.id;
	const spamUnread = spam.status === 'fulfilled' ? (spam.value.messagesUnread ?? 0) : null;
	const snapshot = { id: mailbox.id, unread: label.value.messagesUnread ?? 0, spam: spamUnread, recentId, recentDate: null };
	if (!recentId) return snapshot;
	if (previous?.recentId === recentId && previous.recentDate != null) return { ...previous, unread: snapshot.unread, spam: spamUnread };
	// The newest letter is read once per change: its date drives the alert, its sender and subject name it, its thread opens it.
	const fields = encodeURIComponent('threadId,internalDate,payload(headers)');
	const message = await g(`/messages/${safeId(recentId)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&fields=${fields}`);
	const { from, subject } = mailMetadata(message);
	return {
		...snapshot,
		recentDate: Number(message.internalDate) || null,
		recentThreadId: message.threadId ?? recent.threadId ?? recentId,
		recentFrom: from.slice(0, 200),
		recentSubject: subject.slice(0, 300),
	};
}

function unreadSnapshot(env, cfg, mailbox) {
	const cached = statsCache.get(mailbox.id);
	const sameMailbox = cached?.version === mailbox.encrypted_token;
	if (sameMailbox && cached.expires > Date.now() && !(pushedAt(mailbox) > cached.started)) return cached.promise;
	const entry = { version: mailbox.encrypted_token, started: Date.now(), expires: Infinity, previous: sameMailbox ? cached.previous : undefined };
	entry.promise = withSnapshotSlot(async () => {
		try {
			entry.previous = await readSnapshot(env, cfg, mailbox, entry.previous);
			entry.expires = Date.now() + 30_000;
			return entry.previous;
		} catch (error) {
			const reconnect = error.code === 'reconnect';
			if (reconnect) await mailboxRevoked(env, mailbox);
			entry.expires = Date.now() + (reconnect ? 75_000 : 15_000);
			return { id: mailbox.id, unread: null, reconnect };
		}
	});
	if (!cached && statsCache.size >= 1000) {
		for (const [id, value] of statsCache) {
			if (value.expires === Infinity) continue;
			statsCache.delete(id);
			break;
		}
	}
	statsCache.set(mailbox.id, entry);
	return entry.promise;
}

async function getAttachment(g, mid, id) {
	if (!id.startsWith('inline-')) return g(`/messages/${mid}/attachments/${id}`);
	const message = await g(`/messages/${mid}?format=full`);
	const parts = [message.payload];
	for (const part of parts) {
		if (`inline-${part?.partId}` === id) return part.body;
		parts.push(...(part?.parts ?? []));
	}
	return null;
}

/**
 * The letter a ticket was created from, read for someone who may see the
 * ticket but not the mailbox. The caller checks the ticket access first.
 */
async function ticketMailbox(env, mailboxId) {
	const cfg = googleConfig();
	if (!cfg) throw mailError('Почта не настроена.', 503);
	if (!uuid.test(mailboxId ?? '')) throw mailError('Почтовый ящик не найден.', 404);
	const [box] = await db(env, `supportos_mailboxes?select=${privateMailboxFields}&id=eq.${mailboxId}&limit=1`) ?? [];
	if (!box) throw mailError('Почтовый ящик не найден.', 404);
	const token = await mailboxAccessToken(env, cfg, box);
	return (path) => gmail(token, path, { signal: AbortSignal.timeout(20_000) });
}

const ticketMessageLimit = 20;
const ticketTextLimit = 30_000;

export async function ticketMailThread(env, mailboxId, threadId) {
	const g = await ticketMailbox(env, mailboxId);
	const thread = await g(`/threads/${safeId(threadId)}?format=full`);
	// Drafts are the team's unsent work, not part of the letter.
	const messages = (thread.messages ?? []).filter((message) => !(message.labelIds ?? []).includes('DRAFT')).slice(-ticketMessageLimit);
	return messages.map(readMessage).map((message) => {
		const text = (message.text || (message.html ? plainFromMailHtml(message.html) : '')).trim();
		return {
			id: message.id, date: message.date, from: message.from, to: message.to, cc: message.cc, subject: message.subject,
			sent: message.labels.includes('SENT'), text: text.slice(0, ticketTextLimit), clipped: text.length > ticketTextLimit,
			attachments: message.attachments,
		};
	});
}

export async function ticketMailAttachment(env, mailboxId, threadId, messageId, attachmentId) {
	const g = await ticketMailbox(env, mailboxId);
	const mid = safeId(messageId);
	const message = await g(`/messages/${mid}?format=full`);
	// Only a file of a letter in this ticket's thread.
	if (message.threadId !== threadId) throw mailError('Вложение не найдено.', 404);
	const file = readMessage(message).attachments.find(({ id }) => id === attachmentId);
	if (!file) throw mailError('Вложение не найдено.', 404);
	const attachment = await getAttachment(g, mid, safeAttachmentId(attachmentId));
	if (!attachment?.data) throw mailError('Вложение не найдено.', 404);
	if (attachment.data.length > 3_900_000) throw mailError('Большие вложения можно открыть в Gmail.', 413);
	return { name: file.name, type: file.type, data: attachment.data };
}

const caseMailboxFields = `${privateMailboxFields},icon,cases_history_id,cases_synced_at`;
const caseReads = new Set(['case-queue-next', 'cases', 'case-poll', 'case-tag-list', 'case-stats']);
const caseWrites = new Set(['case-tag-save', 'case-tag-delete']);
const automationActions = new Set(['case-automation', 'case-rule-save', 'case-rule-delete', 'case-settings-save', 'case-quick-save', 'case-quick-delete']);
// Before the migration the case columns are missing: answer so the screen can say what to run.
const missingCaseSchema = (error) => ['42703', '42P01', 'PGRST202', 'PGRST205', 'PGRST204'].includes(error?.storageCode);

async function caseMailboxes(env, actor, admin) {
	if (admin) return db(env, `supportos_mailboxes?select=${caseMailboxFields}&order=address`);
	const ids = await accessibleMailboxIds(env, actor);
	if (!ids.length) return [];
	return db(env, `supportos_mailboxes?select=${caseMailboxFields}&id=in.(${ids.join(',')})&order=address`);
}

/** Names of the people and teams a list of cases mentions. */
async function caseNames(env, cases) {
	const users = [...new Set(cases.map((item) => item.assigneeId).filter(Boolean))];
	const teams = [...new Set(cases.map((item) => item.teamId).filter(Boolean))];
	const [userRows, teamRows] = await Promise.all([
		users.length ? db(env, `supportos_users?select=id,display_name,email&id=in.(${users.join(',')})`).catch(() => []) : [],
		teams.length ? db(env, `supportos_teams?select=id,name&id=in.(${teams.join(',')})`).catch(() => []) : [],
	]);
	return {
		users: Object.fromEntries((userRows ?? []).map((row) => [row.id, row.display_name?.trim() || row.email || 'Сотрудник'])),
		teams: Object.fromEntries((teamRows ?? []).map((row) => [row.id, row.name])),
	};
}

/** Adds the rating link to an answer to a player's letter when ratings are on. */
async function rated(env, req, box, threadId, userId, input) {
	try {
		const { settings } = await loadAutomation(env);
		if (!settings.csat) return input;
		const host = String(req.headers?.['x-forwarded-host'] ?? req.headers?.host ?? '').split(',')[0].trim();
		if (!/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) return input;
		const token = await createRating(env, { mailboxId: box.id, threadId: safeId(threadId), agentId: userId });
		return token ? withRatingLink(input, ratingUrl(`https://${host}`, token)) : input;
	} catch {
		return input;
	}
}

/** Rules, the response target and the switches; only managers change them. */
async function automationAction(env, user, admin, action, body) {
	const canManage = admin || can(user.access, 'tickets.manage');
	if (action === 'case-automation') {
		const [automation, teams, mailboxes] = await Promise.all([
			loadAutomation(env, { fresh: true }),
			db(env, 'supportos_teams?select=id,name&order=name').catch(() => []),
			caseMailboxes(env, user.id, admin),
		]);
		return { ...automation, teams: teams ?? [], mailboxes: (mailboxes ?? []).map(({ id, address }) => ({ id, address })), canManage };
	}
	if (!canManage) throw mailError('Правила писем настраивает руководитель или администратор почты.', 403);
	if (action === 'case-rule-save') return saveRule(env, body, user.id);
	if (action === 'case-rule-delete') return deleteRule(env, body?.id);
	if (action === 'case-quick-save') return saveQuickReply(env, body, user.id);
	if (action === 'case-quick-delete') return deleteQuickReply(env, body?.id);
	return saveSettings(env, body, user.id);
}

/** Cases across the person's mailboxes: the queue, its counters, notifications, tags and analytics. */
async function caseAction(env, cfg, user, admin, action, url, body) {
	const canTag = admin || can(user.access, 'tickets.manage');
	if (caseWrites.has(action)) {
		if (!canTag) throw mailError('Теги настраивает руководитель или администратор почты.', 403);
		return action === 'case-tag-save' ? saveTag(env, user.id, body) : deleteTag(env, body);
	}
	if (action === 'case-tag-list') return { tags: await listTags(env), canManage: canTag };
	const rows = await caseMailboxes(env, user.id, admin) ?? [];
	const mailboxes = new Map(rows.map((box) => [box.id, box]));
	if (action === 'case-stats') return caseStats(env, mailboxes, url.searchParams);
	if (action === 'case-queue-next') {
		const [row, automation] = await Promise.all([
			nextMailCase(env, mailboxes, [url.searchParams.get('team'), url.searchParams.get('teamLabel')].filter(Boolean), url.searchParams.get('exclude') ?? ''),
			loadAutomation(env).catch(() => ({ settings: { slaMinutes: 0 } })),
		]);
		const cases = row ? [caseView(row, mailboxes)] : [];
		return {
			cases, next: null, counts: {}, people: await caseNames(env, cases),
			slaMinutes: automation.settings.slaMinutes, workingHours: automation.settings.workingHours ?? null,
		};
	}
	// The minute timer keeps the cases fresh for everyone (backgroundMailSync); the screens then
	// only read. Without it, reading the queue is what keeps it fresh when Gmail push is not set up,
	// and the notification poll in every open tab keeps the Gmail push watches alive.
	const background = await backgroundFresh(env, 'mail');
	if (!background) {
		const fallback = rows
			.filter((box) => box.encrypted_token && box.auth_status !== 'reconnect')
			.sort((a, b) => (Date.parse(a.cases_synced_at ?? '') || 0) - (Date.parse(b.cases_synced_at ?? '') || 0))
			.slice(0, 6);
		await Promise.all([
			refreshCases(env, cfg, fallback, { budget: action === 'case-poll' ? 6_000 : 8_000 }),
			action === 'case-poll' ? collect(fallback, (mailbox) => ensureWatch(env, cfg, mailbox), 4) : null,
		]);
		await autoCloseCases(env);
	}
	const { settings, quickReplies = [] } = await loadAutomation(env).catch(() => ({ settings: { slaMinutes: 0 } }));
	if (action === 'case-poll') {
		const [arrivals, overdue] = await Promise.all([
			caseArrivals(env, mailboxes, url.searchParams.get('since')),
			overdueCases(env, mailboxes, settings.slaMinutes, Date.now(), settings.workingHours).catch(() => []),
		]);
		return { arrivals, overdue, slaMinutes: settings.slaMinutes, background, at: new Date().toISOString() };
	}
	const [page, counts] = await Promise.all([listCases(env, mailboxes, url.searchParams, user.id), caseCounts(env, [...mailboxes.keys()])]);
	return {
		...page, counts, slaMinutes: settings.slaMinutes, workingHours: settings.workingHours ?? null,
		csat: Boolean(settings.csat), quickReplies,
		people: await caseNames(env, page.cases),
		sync: { incomplete: (!background && rows.length > 6) || rows.some((box) => casesSyncIsIncomplete(box)) },
		mailboxes: rows.map(({ id, address, icon, auth_status, department_id }) => ({ id, address, provider: 'gmail', icon: icon ?? null, auth_status, department_id })),
	};
}

/** The minute timer drives a durable, fair queue, separate from request fallback. */
export async function backgroundMailSync(env, { budget = 40_000, dryRun = false } = {}) {
	const cfg = googleConfig();
	const skipped = (reason) => ({ mailboxes: 0, processed: 0, succeeded: 0, failed: 0, deferred: 0, healthy: false, skipped: reason });
	if (!cfg && !dryRun) return skipped('gmail-not-configured');
	const deadline = Date.now() + budget;
	let result;
	try {
		result = await scheduleMailboxes({
			budget, dryRun,
			claim: (batch_size) => db(env, 'rpc/supportos_mail_schedule_claim', { batch_size }),
			finish: (outcomes) => db(env, 'rpc/supportos_mail_schedule_finish', { outcomes }),
			status: () => db(env, 'rpc/supportos_mail_schedule_status', {}),
			sync: async (mailbox, signal, stop) => {
				await syncMailboxCases(env, cfg, mailbox, { signal, throwIfBusy: true });
				// Renew already-configured push watches opportunistically with ample slack.
				if (Date.now() + 12_000 < stop) await ensureWatch(env, cfg, mailbox);
			},
			onError: (error) => console.error('Scheduled mail case sync failed', error?.status ?? error?.storageCode ?? error?.name),
		});
	} catch (error) {
		if (error?.storageCode === 'PGRST202' || error?.storageCode === '42883') return skipped('mail-scheduler-not-installed');
		throw error;
	}
	if (!dryRun && Date.now() + 6_000 < deadline) await autoCloseCases(env);
	return result;
}

const adminOnly = new Set(['oauth-start', 'oauth-finish', 'set-mailbox-icon', 'members', 'grant', 'revoke', 'box-group', 'exclude', 'groups', 'group-save', 'group-delete', 'group-member', 'health-check']);
const groupActions = new Set(['group-save', 'group-delete', 'group-member']);
const accessActions = new Set(['grant', 'revoke', 'box-group', 'exclude']);
const folderManagement = new Set(['create-label', 'edit-label', 'delete-label', 'set-label-color', 'department-save', 'department-delete', 'save-folder-order']);
const templateActions = new Set(['templates', 'save-template', 'delete-template']);
const postActions = new Set(['case-rule-save', 'case-rule-delete', 'case-settings-save', 'case-quick-save', 'case-quick-delete', 'case-drafting', 'case-tag-save', 'case-tag-delete', 'case-tags', 'save-settings', 'save-folder-order', 'department-save', 'department-delete', 'oauth-start', 'oauth-finish', 'set-mailbox-icon', 'grant', 'revoke', 'box-group', 'exclude', 'group-save', 'group-delete', 'group-member', 'health-check', 'create-label', 'edit-label', 'delete-label', 'set-label-color', 'change-thread', 'save-draft', 'send', 'delete-draft', 'save-template', 'delete-template', 'import-template-html', 'thread-state']);

const mailFolderIds = new Set(['INBOX', 'UNREAD', 'STARRED', 'SENT', 'DRAFT', 'ALL', 'IMPORTANT', 'SNOOZED', 'SPAM', 'TRASH']);

/** Team-wide order of the Gmail folders; an empty list keeps the built-in order. */
async function mailFolderOrder(env) {
	try {
		const [row] = await db(env, 'supportos_mail_team_settings?select=folder_order&singleton=eq.true&limit=1') ?? [];
		return Array.isArray(row?.folder_order) ? row.folder_order : [];
	} catch {
		return [];
	}
}

export default async function handler(req, res) {
	res.setHeader('Cache-Control', 'private, no-store');
	res.setHeader('Content-Type', 'application/json; charset=utf-8');
	res.setHeader('X-Content-Type-Options', 'nosniff');
	const send = (status, data) => { res.statusCode = status; return res.end(JSON.stringify(data)); };
	let currentBox;
	let currentEnv;
	try {
		const url = new URL(req.url ?? '/', 'http://localhost');
		const action = url.searchParams.get('action') ?? 'list';
		if (req.method !== (postActions.has(action) ? 'POST' : 'GET')) return send(405, { error: 'Метод не поддерживается.' });
		const user = await requireUser(req, { permission: 'mail.use' });
		const admin = can(user.access, 'mail.manage');
		const canManageFolders = can(user.access, 'mail.folders.manage');
		if (folderManagement.has(action) && !canManageFolders) throw mailError('Для управления папками нужно право «Папки и ярлыки почты».', 403);
		if (adminOnly.has(action) && !admin) throw mailError('Подключение и выдача доступа доступны администратору.', 403);
		const cfg = googleConfig();
		if (!cfg) {
			if (action === 'list') return send(200, { configured: false, admin, canManageFolders, mailboxes: [] });
			throw mailError('Подключение Gmail ещё не настроено на сервере.', 503);
		}
		const env = config();
		currentEnv = env;
		const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body ?? {});
		if (action === 'settings') {
			// Personal reading settings; images show until the agent turns them off.
			const [row] = await db(env, `supportos_mail_user_settings?select=show_images&user_id=eq.${user.id}&limit=1`) ?? [];
			return send(200, { showImages: row?.show_images ?? true });
		}
		if (action === 'save-settings') {
			if (typeof body?.showImages !== 'boolean') throw mailError('Некорректные настройки почты.');
			const change = { show_images: body.showImages, updated_at: new Date().toISOString() };
			const updated = await db(env, `supportos_mail_user_settings?user_id=eq.${user.id}`, change, 'PATCH', { returnRows: true });
			if (!updated?.length) await db(env, 'supportos_mail_user_settings', { user_id: user.id, ...change });
			return send(200, { showImages: body.showImages });
		}
		if (action === 'list') {
			const [mailboxes, folderOrder] = await Promise.all([accessMailboxes(env, user.id, admin), mailFolderOrder(env)]);
			return send(200, { configured: true, admin, canManageFolders, folderOrder, mailboxes, departments: await mailDepartments(env, mailboxes, canManageFolders) });
		}
		if (action === 'save-folder-order') {
			const order = body?.order;
			if (!Array.isArray(order) || order.length > 32 || order.some((id) => !mailFolderIds.has(id)) || new Set(order).size !== order.length)
				throw mailError('Некорректный порядок папок.');
			const updated = await db(env, 'supportos_mail_team_settings?singleton=eq.true', { folder_order: order, updated_by: user.id, updated_at: new Date().toISOString() }, 'PATCH', { returnRows: true });
			if (!updated?.length) throw mailError('Настройки почты ещё не готовы на сервере.', 503);
			return send(200, { folderOrder: order });
		}
		if (action === 'department-save' || action === 'department-delete') return send(200, await changeMailDepartment(env, action, body));
		if (automationActions.has(action)) {
			try {
				return send(200, await automationAction(env, user, admin, action, body));
			} catch (error) {
				if (!missingCaseSchema(error)) throw error;
				return send(200, { ready: false, error: 'Правила писем заработают после миграции 20261215210000_mail_automation.sql.' });
			}
		}
		if (caseReads.has(action) || caseWrites.has(action)) {
			try {
				return send(200, await caseAction(env, cfg, user, admin, action, url, body));
			} catch (error) {
				if (!missingCaseSchema(error)) throw error;
				return send(200, { ready: false, error: 'Обращения из писем заработают после миграции 20261215150000_mail_cases.sql.' });
			}
		}
		if (action === 'oauth-start') {
			const address = addressOf(body.address);
			if (!validAddress(address)) throw mailError('Введите адрес Gmail или Google Workspace.');
			return send(200, startGoogle(cfg, `${user.id}:${user.sessionId}`, address));
		}
		if (action === 'oauth-finish') {
			const icon = Object.hasOwn(body, 'icon') ? mailboxIcon(body.icon) : undefined;
			const { address, sealedToken } = await completeGoogle(cfg, `${user.id}:${user.sessionId}`, body.code, body.state);
			const args = { mail_address: address, sealed_token: sealedToken, actor: user.id };
			const id = icon === undefined
				? await db(env, 'rpc/supportos_connect_gmail_mailbox', args)
				: await db(env, 'rpc/supportos_connect_gmail_mailbox_with_icon', { ...args, mail_icon: icon });
			// A fresh connection replaces the revoked one.
			await db(env, `supportos_mailboxes?id=eq.${id}`, { auth_status: 'ok', auth_failed_at: null }, 'PATCH')
				.catch((error) => console.error('Mailbox auth status reset failed', error.storageCode ?? error.name));
			authMarks.set(id, 'ok');
			return send(200, { id, address, provider: 'gmail', icon, auth_status: 'ok', auth_failed_at: null });
		}
		if (action === 'set-mailbox-icon') {
			const id = url.searchParams.get('box');
			if (!uuid.test(id ?? '')) throw mailError('Выберите почтовый ящик.');
			const [mailbox] = await db(env, `supportos_mailboxes?select=${decoratedMailboxFields}&id=eq.${id}`,
				{ icon: mailboxIcon(body.icon) }, 'PATCH', { returnRows: true });
			if (!mailbox) throw mailError('Почтовый ящик не найден.', 404);
			return send(200, mailbox);
		}
		if (action === 'groups') return send(200, { groups: await mailGroups(env) });
		if (groupActions.has(action)) return send(200, { groups: await changeMailGroups(env, user.id, action, body) });
		if (action === 'health-check') {
			// OAuth alone does not prove that the Gmail API can read this mailbox.
			const mailboxes = await accessMailboxes(env, user.id, true, true);
			const results = await collect(mailboxes, async (mailbox) => {
				try {
					const token = await mailboxToken(cfg, mailbox, { fresh: true });
					const profile = await gmail(token, '/profile?fields=emailAddress');
					if (addressOf(profile.emailAddress) !== addressOf(mailbox.address))
						throw mailError('Google вернул другой почтовый ящик.', 409, 'reconnect');
					await gmail(token, '/labels/INBOX?fields=id');
					await recordMailboxAuth(env, mailbox, true);
					return { id: mailbox.id, auth_status: 'ok' };
				} catch (error) {
					if (error.code === 'reconnect') await mailboxRevoked(env, mailbox);
					return { id: mailbox.id, auth_status: error.code === 'reconnect' ? 'reconnect' : 'unknown' };
				}
			}, 8);
			statsCache.clear();
			return send(200, { mailboxes: results });
		}
		if (action === 'stats') {
			const mailboxes = await accessMailboxes(env, user.id, admin, true);
			// Counters poll every open SupportOS tab, so this is where Gmail push watches are kept alive.
			const [stats] = await Promise.all([
				Promise.all(mailboxes.map((mailbox) => unreadSnapshot(env, cfg, mailbox))),
				collect(mailboxes, (mailbox) => ensureWatch(env, cfg, mailbox), 4),
			]);
			return send(200, { stats });
		}
		if (action === 'changes') {
			// Cheap poll for the browser: when any of the agent's mailboxes last changed.
			// Gmail push stamps pushed_at when it reaches us; the probe does the same by
			// reading each mailbox's historyId, so changes show within seconds either way.
			const mailboxes = await accessMailboxes(env, user.id, admin, true);
			const push = pushConfig();
			await collect(mailboxes, (mailbox) => {
				const watched = push && mailbox.watch_topic === push.topic && Date.parse(mailbox.watch_expires_at ?? '') > Date.now();
				const interval = watched ? 60_000 : mailboxes.length >= 100 ? 15_000 : 3_000;
				return probeMailbox(env, cfg, mailbox, undefined, interval);
			}, 8);
			const at = mailboxes.reduce((latest, box) => Math.max(latest, pushedAt(box)), 0);
			const problems = push ? [] : pushProblems();
			return send(200, { push: true, at: at ? new Date(at).toISOString() : null, ...(admin && problems.length ? { problems } : {}) });
		}
		if (action === 'queue') {
			const filter = url.searchParams.get('filter') ?? 'attention';
			if (!queueFilters.has(filter)) throw mailError('Неизвестный фильтр очереди.');
			const wanted = new Set((url.searchParams.get('boxes') ?? '').split(',').filter(Boolean));
			if (wanted.size > 300 || [...wanted].some((id) => !uuid.test(id))) throw mailError('Выберите до 300 ящиков.');
			const boxes = (await accessMailboxes(env, user.id, admin, true)).filter(({ id }) => !wanted.size || wanted.has(id));
			const failed = [];
			const signal = AbortSignal.timeout(35_000);
			const pages = await collect(boxes, async (mailbox) => {
				try {
					return await queueRows(env, cfg, mailbox, signal);
				} catch (error) {
					failed.push(mailbox.id);
					if (error.code === 'reconnect') {
						await mailboxRevoked(env, mailbox);
						return [];
					}
					if (!signal.aborted && error.status !== 401 && error.status !== 403) console.error('Mail queue page failed', error.status ?? error.name);
					const cached = queuePages.get(mailbox.id);
					return cached?.version === mailbox.encrypted_token ? cached.rows : [];
				}
			}, 16);
			const inbox = pages.flat().sort((a, b) => b.date - a.date);
			const rows = [];
			for (let offset = 0; offset < inbox.length && rows.length < 600; offset += 600) {
				const page = await addQueueStates(env, inbox.slice(offset, offset + 600));
				rows.push(...page.filter((row) => queueMatches(row, filter, user.id)));
			}
			return send(200, { rows: rows.slice(0, 600), failed });
		}
		const box = await accessMailbox(env, user.id, admin, url.searchParams.get('box'));
		currentBox = box;
		if (action === 'import-template-html') return send(200, importTemplateHtml(body.html));
		if (templateActions.has(action)) return send(200, await mailTemplates(env, box.id, user.id, action, url.searchParams, body));
		if (action === 'members') return send(200, await mailboxAccess(env, box.id));
		if (accessActions.has(action)) return send(200, await changeMailboxAccess(env, box.id, user.id, action, body));
		if (action === 'folder') return send(200, await folderPage(env, cfg, box, url));
		if (action === 'assignees') return send(200, { assignees: await threadAssignees(env, box.id) });
		if (action === 'case-tags') return send(200, await setCaseTags(env, box.id, body));
		if (action === 'case-drafting')
			return send(200, await drafting(env, { mailboxId: box.id, threadId: body.threadId, userId: user.id, writing: body.writing === true }));
		if (action === 'thread-state') {
			const state = await updateThreadState(env, box, user.id, body);
			folderPages.delete(box.id);
			return send(200, { state });
		}
		const token = await mailboxAccessToken(env, cfg, box);
		const g = (path, options) => gmail(token, path, options);
		if (action === 'player') {
			// Only a person on this thread; the agent already sees the letters, the card adds who they are in chats.
			const email = addressOf(url.searchParams.get('email'));
			const addresses = await threadAddresses(g, safeId(url.searchParams.get('id')));
			if (!validAddress(email) || !addresses.has(email) || email === addressOf(box.address)) throw mailError('Этого адреса нет в переписке.', 404);
			try {
				return send(200, await chatContact(email));
			} catch (error) {
				console.error('Mail player lookup failed', error.status ?? error.name);
				return send(200, { chats: true, contact: null, unavailable: true });
			}
		}
		if (action === 'labels') return send(200, await g('/labels?fields=labels(id,name,type)'));
		if (action === 'folder-counts') {
			const ids = [...new Set((url.searchParams.get('ids') ?? '').split(',').filter(Boolean))].map(safeId);
			if (!ids.length || ids.length > 32 || ids.some((id) => id.length > 80)) throw mailError('Выберите до 32 папок.');
			const values = await collect(ids, async (id) => {
				try {
					return [id, await folderCount(g, box, id)];
				} catch {
					return [id, null];
				}
			});
			return send(200, { counts: Object.fromEntries(values) });
		}
		if (action === 'label-colors') {
			const ids = [...new Set((url.searchParams.get('ids') ?? '').split(',').filter(Boolean))].map(safeId);
			if (ids.length > 32 || ids.some((id) => id.length > 80)) throw mailError('Выберите до 32 ярлыков.');
			const entries = await collect(ids, async (id) => {
				const key = `${box.id}:${id}`;
				const cached = labelColorCache.get(key);
				if (cached?.expires > Date.now()) return [id, await cached.get];
				const record = {
					expires: Date.now() + 5 * 60_000,
					get: g(`/labels/${id}?fields=color`).then(({ color }) => color ?? null).catch(() => {
						if (labelColorCache.get(key) === record) labelColorCache.delete(key);
						return null;
					}),
				};
				if (labelColorCache.size >= 2000) labelColorCache.delete(labelColorCache.keys().next().value);
				labelColorCache.set(key, record);
				return [id, await record.get];
			});
			return send(200, { colors: Object.fromEntries(entries) });
		}
		if (action === 'delete-label' || action === 'edit-label') {
			const id = safeId(body.id);
			const label = await g(`/labels/${id}?fields=type`);
			if (label.type !== 'user') throw mailError('Можно изменять только пользовательские папки.');
			if (action === 'delete-label') {
				await g(`/labels/${id}`, { method: 'DELETE' });
				labelColorCache.delete(`${box.id}:${id}`);
				invalidateFolderCounts(box.id, [id]);
				folderPages.delete(box.id);
				return send(200, { ok: true });
			}
		}
		if (action === 'create-label' || action === 'edit-label') {
			const name = typeof body.name === 'string' ? body.name.trim() : '';
			if (!name || name.length > 225 || /[\r\n\t\0]/.test(name))
				throw mailError('Введите название ярлыка длиной до 225 символов.');
			if (action === 'edit-label') {
				const edited = await g(`/labels/${safeId(body.id)}`, {
					method: 'PATCH', body: { name, ...(body.color ? { color: labelColor(body.color) } : {}) },
				});
				labelColorCache.delete(`${box.id}:${body.id}`);
				return send(200, edited);
			}
			return send(200, await g('/labels', {
				method: 'POST',
				body: { name, labelListVisibility: 'labelShow', messageListVisibility: 'show', ...(body.color ? { color: labelColor(body.color) } : {}) },
			}));
		}
		if (action === 'set-label-color') {
			const id = safeId(body.id);
			const edited = await g(`/labels/${id}`, { method: 'PATCH', body: { color: labelColor(body.color) } });
			labelColorCache.delete(`${box.id}:${id}`);
			return send(200, edited);
		}
		if (action === 'thread') {
			const id = safeId(url.searchParams.get('id'));
			const thread = await g(`/threads/${id}?format=full`);
			const rows = thread.messages ?? [];
			const rawBefore = url.searchParams.get('before');
			const byId = rawBefore ? rows.findIndex((message) => message.id === rawBefore) : rows.length;
			const end = byId < 0 ? rows.length : byId;
			const start = Math.max(0, end - 8);
			const messages = rows.slice(start, end).map(readMessage).map((message) => ({
				...message, clipped: message.text.length > 160_000 || message.html.length > 220_000,
				text: message.text.slice(0, 160_000), html: message.html.slice(0, 220_000),
			}));
			// Bound the envelope while continuing to page by message id.
			while (messages.length > 1 && Buffer.byteLength(JSON.stringify(messages)) > 3_000_000) messages.shift();
			const first = rows.findIndex((message) => message.id === messages[0]?.id);
			return send(200, { id, messages: await addStaffSenders(env, box.id, messages), before: first > 0 ? messages[0].id : null });
		}
		if (action === 'draft') {
			const draft = await g(`/drafts/${safeId(url.searchParams.get('id'))}?format=full`);
			return send(200, { id: draft.id, message: readMessage(draft.message) });
		}
		if (action === 'attachment') {
			const mid = safeId(url.searchParams.get('message'));
			const id = safeAttachmentId(url.searchParams.get('id'));
			const attachment = await getAttachment(g, mid, id);
			if (!attachment?.data) throw mailError('Вложение не найдено.', 404);
			if (attachment.data.length > 3_900_000) throw mailError('Большие вложения можно открыть в Gmail.', 413);
			return send(200, attachment);
		}
		if (action === 'change-thread') {
			const id = safeId(body.id);
			const operation = body.operation;
			let affected;
			let thread;
			if (operation === 'trash' || operation === 'untrash') await g(`/threads/${id}/${operation}`, { method: 'POST' });
			else if (operation === 'move-label') {
				const destination = safeId(body.label);
				const source = body.source == null ? null : safeId(body.source);
				const { labels = [] } = await g('/labels?fields=labels(id,type)');
				const folders = new Set(['INBOX', ...labels.filter(({ type }) => type === 'user').map(({ id }) => id)]);
				if (!folders.has(destination) || (source && !folders.has(source)) || source === destination)
					throw mailError('Выберите другую папку из списка.');
				await g(`/threads/${id}/modify`, {
					method: 'POST',
					body: { addLabelIds: [destination], removeLabelIds: source ? [source] : [] },
				});
				affected = source ? [source, destination] : [destination];
			} else if (operation === 'set-labels') {
				if (!Array.isArray(body.add) || !Array.isArray(body.remove) || body.add.length + body.remove.length > 100)
					throw mailError('Выберите до 100 изменений ярлыков за раз.');
				const addLabelIds = [...new Set(body.add.map(safeId))];
				const removeLabelIds = [...new Set(body.remove.map(safeId))];
				if (addLabelIds.length || removeLabelIds.length) {
					const { labels = [] } = await g('/labels?fields=labels(id,type)');
					const editable = new Set(labels.filter(({ type }) => type === 'user').map(({ id }) => id));
					if ([...addLabelIds, ...removeLabelIds].some((id) => !editable.has(id)) ||
						addLabelIds.some((id) => removeLabelIds.includes(id)))
						throw mailError('Обновите список ярлыков и повторите.');
					await g(`/threads/${id}/modify`, { method: 'POST', body: { addLabelIds, removeLabelIds } });
					affected = [...addLabelIds, ...removeLabelIds];
				}
			} else {
				const changes = {
					read: [[], ['UNREAD']], unread: [['UNREAD'], []], star: [['STARRED'], []], unstar: [[], ['STARRED']],
					archive: [[], ['INBOX']], inbox: [['INBOX'], []], spam: [['SPAM'], ['INBOX']], unspam: [['INBOX'], ['SPAM']],
				};
				const [addLabelIds, removeLabelIds] = operation === 'add-label' ? [[safeId(body.label)], []]
					: operation === 'remove-label' ? [[], [safeId(body.label)]]
					: Object.hasOwn(changes, operation) ? changes[operation] : (() => { throw mailError('Неизвестное действие.'); })();
				thread = await g(`/threads/${id}/modify`, { method: 'POST', body: { addLabelIds, removeLabelIds } });
				if (!['read', 'unread', 'spam', 'unspam'].includes(operation))
					affected = [...addLabelIds, ...removeLabelIds];
			}
			if (!affected && (operation === 'read' || operation === 'unread') && Array.isArray(thread?.messages) && thread.messages.length &&
				thread.messages.every(({ labelIds }) => Array.isArray(labelIds))) {
				affected = ['ALL', 'UNREAD', 'INBOX', 'SNOOZED', 'SPAM', 'TRASH', ...new Set(thread.messages.flatMap(({ labelIds }) => labelIds ?? []))];
			}
			invalidateFolderCounts(box.id, affected);
			statsCache.delete(box.id);
			folderPages.delete(box.id);
			invalidateQueue(box.id);
			return send(200, { ok: true });
		}
		if (action === 'delete-draft') {
			await g(`/drafts/${safeId(body.id)}`, { method: 'DELETE' });
			invalidateFolderCounts(box.id, ['DRAFT']);
			return send(200, { ok: true });
		}
		if (action === 'save-draft' || action === 'send') {
			const draftId = body.draftId ? safeId(body.draftId) : null;
			let input = body;
			if (draftId && body.preservedAttachments === true) {
				const current = await g(`/drafts/${draftId}?format=full`);
				const { id, attachments } = readMessage(current.message);
				if (attachments.reduce((sum, item) => sum + item.size, 0) > 2_500_000)
					throw mailError('Откройте черновик с большими вложениями в Gmail.', 413);
				const preserved = await collect(attachments, async (item) => {
					const content = await getAttachment(g, safeId(id), safeAttachmentId(item.id));
					if (!content?.data) throw mailError('Не удалось прочитать вложения черновика.', 502);
					return { name: item.name, data: Buffer.from(content.data, 'base64url').toString('base64') };
				});
				input = { ...body, attachments: [...preserved, ...(Array.isArray(body.attachments) ? body.attachments : [])] };
			}
			if (action === 'send' && body.rate === true && body.threadId) input = await rated(env, req, box, body.threadId, user.id, input);
			const message = { raw: composeRaw(box.address, input, action === 'save-draft'), ...(body.threadId ? { threadId: safeId(body.threadId) } : {}) };
			if (action === 'save-draft') {
				const saved = await g(draftId ? `/drafts/${draftId}` : '/drafts', { method: draftId ? 'PUT' : 'POST', body: { message } });
				invalidateFolderCounts(box.id, ['DRAFT']);
				return send(200, saved);
			}
			if (draftId) await g(`/drafts/${draftId}`, { method: 'PUT', body: { message } });
			const result = await (draftId ? g('/drafts/send', { method: 'POST', body: { id: draftId } }) : g('/messages/send', { method: 'POST', body: message }));
			if (draftId) invalidateFolderCounts(box.id, ['DRAFT']);
			await markReplied(env, box.id, user.id, result.threadId ?? body.threadId);
			await recordCaseReply(env, box.id, result, user.id);
			try {
				await db(env, senderTable, {
					mailbox_id: box.id, gmail_message_id: result.id, sender_id: user.id,
					sender_name: (user.access.display_name?.trim() || user.email?.trim() || 'Сотрудник SupportOS').slice(0, 320),
				});
			} catch (error) {
				// Gmail already accepted the message. Do not turn an attribution error into a failed send.
				if (error.storageCode !== '23505') {
					console.error('Mail sender recording failed', error.storageCode ?? error.name);
					return send(200, { ...result, staffSenderMissing: true });
				}
			} finally {
				folderPages.delete(box.id);
				invalidateQueue(box.id);
			}
			return send(200, result);
		}
		return send(404, { error: 'Неизвестное действие.' });
	} catch (error) {
		if (error.code === 'reconnect' && currentBox && currentEnv) await mailboxRevoked(currentEnv, currentBox);
		return send(error.status ?? 502, { error: error.status ? error.message : 'Почтовый сервис временно недоступен.', code: error.code, ...(error.state ? { state: error.state } : {}) });
	}
}
