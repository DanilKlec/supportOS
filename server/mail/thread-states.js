import { db } from '../supabase-rest.js';
import { mailError } from './google.js';

const table = 'supportos_mail_threads';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const threadId = /^[a-z0-9_-]{1,1600}$/i;
export const threadStatuses = new Set(['open', 'pending', 'closed']);

const displayName = (user) => (user?.display_name?.trim() || user?.email?.trim() || 'Сотрудник').slice(0, 120);

async function names(env, ids) {
	const unique = [...new Set(ids.filter((id) => typeof id === 'string' && uuid.test(id)))];
	if (!unique.length) return new Map();
	const rows = await db(env, `supportos_users?select=id,display_name,email&id=in.(${unique.join(',')})`);
	return new Map((Array.isArray(rows) ? rows : []).filter((row) => row?.id).map((row) => [row.id, displayName(row)]));
}

const view = (status, assigneeId, people) => ({
	status: threadStatuses.has(status) ? status : 'open',
	assignee: assigneeId ? { id: assigneeId, name: people.get(assigneeId) ?? 'Сотрудник' } : null,
});

/**
 * A customer's message newer than the last status change brings a pending or
 * closed thread back to work: it shows as open (assignee kept) until someone acts.
 */
export function withCustomerReply(state, row, updatedAt) {
	if (state.status === 'open' || row?.customerLast !== true) return state;
	const changed = Date.parse(updatedAt ?? '');
	if (!Number.isFinite(changed) || !(Number(row.date) > changed)) return state;
	return { ...state, status: 'open', reopened: true };
}

/** Adds `state` (status + assignee) to folder rows. A storage error leaves the rows as they are. */
export async function addThreadStates(env, boxId, rows) {
	const ids = [...new Set(rows.map((row) => row.threadId).filter((id) => typeof id === 'string' && threadId.test(id)))];
	if (!ids.length) return rows;
	try {
		const query = new URLSearchParams({
			select: 'gmail_thread_id,status,assignee_id,updated_at', mailbox_id: `eq.${boxId}`, gmail_thread_id: `in.(${ids.join(',')})`,
		});
		const found = await db(env, `${table}?${query}`);
		const states = (Array.isArray(found) ? found : []).filter((row) => typeof row?.gmail_thread_id === 'string');
		if (!states.length) return rows;
		const people = await names(env, states.map((row) => row.assignee_id));
		const byThread = new Map(states.map((row) => [row.gmail_thread_id, row]));
		return rows.map((row) => {
			const found = byThread.get(row.threadId);
			return found ? { ...row, state: withCustomerReply(view(found.status, found.assignee_id, people), row, found.updated_at) } : row;
		});
	} catch (error) {
		console.error('Mail thread state lookup failed', error.storageCode ?? error.name);
		return rows;
	}
}

/** Fresh states for rows from many mailboxes (`row.boxId`), queried in chunks to keep URLs short. */
export async function addQueueStates(env, rows) {
	const valid = rows.filter((row) => uuid.test(row.boxId ?? '') && threadId.test(row.threadId ?? ''));
	const states = [];
	try {
	for (let offset = 0; offset < valid.length; offset += 120) {
		const chunk = valid.slice(offset, offset + 120);
		const query = new URLSearchParams({
			select: 'mailbox_id,gmail_thread_id,status,assignee_id,updated_at',
			mailbox_id: `in.(${[...new Set(chunk.map((row) => row.boxId))].join(',')})`,
			gmail_thread_id: `in.(${[...new Set(chunk.map((row) => row.threadId))].join(',')})`,
		});
		const found = await db(env, `${table}?${query}`);
		if (Array.isArray(found)) states.push(...found.filter((row) => typeof row?.gmail_thread_id === 'string'));
	}
	} catch (error) {
		console.error('Mail queue state lookup failed', error.storageCode ?? error.name);
		return rows;
	}
	const people = await names(env, states.map((row) => row.assignee_id)).catch(() => new Map());
	const byKey = new Map(states.map((row) => [`${row.mailbox_id}:${row.gmail_thread_id}`, row]));
	return rows.map(({ state: _old, ...row }) => {
		const found = byKey.get(`${row.boxId}:${row.threadId}`);
		return found ? { ...row, state: withCustomerReply(view(found.status, found.assignee_id, people), row, found.updated_at) } : row;
	});
}

async function isMember(env, boxId, userId) {
	const [row] = await db(env, `supportos_mailbox_access?select=user_id&mailbox_id=eq.${boxId}&user_id=eq.${userId}&limit=1`) ?? [];
	return Boolean(row);
}

async function rpc(env, args) {
	const [row] = await db(env, 'rpc/supportos_mail_update_thread', args) ?? [];
	if (!row) throw mailError('Не удалось обновить письмо. Повторите.', 502);
	return row;
}

/**
 * Takes, transfers, releases a thread or changes its status.
 * body: { id, status?, assignee?: 'me' | uuid | null, expected?: uuid | null, force?: boolean }
 */
export async function updateThreadState(env, box, actor, body) {
	const id = typeof body?.id === 'string' && threadId.test(body.id) ? body.id : null;
	if (!id) throw mailError('Некорректный ID письма.');
	const status = body.status == null ? null : String(body.status);
	if (status && !threadStatuses.has(status)) throw mailError('Выберите статус письма из списка.');
	const changeAssignee = Object.hasOwn(body, 'assignee');
	let assignee = null;
	if (changeAssignee && body.assignee !== null) {
		assignee = body.assignee === 'me' ? actor : body.assignee;
		if (typeof assignee !== 'string' || !uuid.test(assignee)) throw mailError('Выберите сотрудника.');
		if (assignee !== actor && !await isMember(env, box.id, assignee))
			throw mailError('У сотрудника нет доступа к этому ящику.', 409);
	}
	if (!changeAssignee && !status) throw mailError('Нечего менять.');
	const expected = body.expected == null ? null : body.expected;
	if (expected !== null && (typeof expected !== 'string' || !uuid.test(expected))) throw mailError('Обновите письмо и повторите.');
	const row = await rpc(env, {
		mail_box: box.id, thread_id: id, actor, change_assignee: changeAssignee, new_assignee: assignee,
		new_status: status, check_expected: changeAssignee && body.force !== true, expected_assignee: expected,
	});
	const people = await names(env, [row.assignee_id]);
	const state = view(row.status, row.assignee_id, people);
	if (row.conflict) {
		const who = state.assignee?.name;
		throw Object.assign(mailError(who ? `Письмо уже взял(а) ${who}.` : 'Письмо уже освободили. Обновите и повторите.', 409), { code: 'assigned', state });
	}
	return state;
}

/**
 * After a reply goes out the thread waits for the customer. A free thread
 * becomes the sender's; somebody else's thread keeps its assignee.
 */
export async function markReplied(env, boxId, actor, id) {
	if (typeof id !== 'string' || !threadId.test(id)) return;
	try {
		const row = await rpc(env, {
			mail_box: boxId, thread_id: id, actor, change_assignee: true, new_assignee: actor,
			new_status: 'pending', check_expected: true, expected_assignee: null,
		});
		if (row.conflict) await rpc(env, {
			mail_box: boxId, thread_id: id, actor, change_assignee: false, new_assignee: null,
			new_status: 'pending', check_expected: false, expected_assignee: null,
		});
	} catch (error) {
		// Gmail already sent the message; the queue state is best effort.
		console.error('Mail thread reply state failed', error.storageCode ?? error.name);
	}
}

/** Staff who can receive a thread: everyone with access to the mailbox, directly or by group. */
export async function threadAssignees(env, boxId) {
	const access = await db(env, `supportos_mailbox_access?select=user_id&mailbox_id=eq.${boxId}`);
	const ids = [...new Set((Array.isArray(access) ? access : []).map(({ user_id }) => user_id))];
	const rows = ids.length ? await db(env, `supportos_users?select=id,display_name,email,status&id=in.(${ids.join(',')})`) : [];
	return (Array.isArray(rows) ? rows : [])
		.filter((user) => user?.id && user.status !== 'disabled')
		.map((user) => ({ id: user.id, name: displayName(user) }))
		.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}
