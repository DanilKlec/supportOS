import { db } from '../supabase-rest.js';

const table = 'supportos_zammad_notices';
/** Before the migration runs the table is missing: notices are skipped, nothing breaks. */
const missing = (error) => ['42P01', 'PGRST205'].includes(error?.storageCode);

/** SupportOS people mentioned as @Name in a message, among the linked Zammad agents. */
export function mentionedUsers(body, dir, authorId) {
	const text = String(body ?? '').toLowerCase();
	if (!text.includes('@')) return [];
	// At each "@" the longest name wins: "@Анна Котова" is not also "@Анна".
	const best = new Map();
	for (const person of dir.users) {
		if (!person.agent || !person.active || !person.user_id) continue;
		for (const value of [person.name, person.email].filter(Boolean)) {
			const name = `@${String(value).toLowerCase()}`;
			for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
				// The name must end there: "@Анна" is not "@Аннабель".
				if (/[\p{L}\p{N}]/u.test(text[at + name.length] ?? '')) continue;
				if ((best.get(at)?.length ?? 0) < name.length) best.set(at, { length: name.length, userId: person.user_id });
			}
		}
	}
	return [...new Set([...best.values()].map((match) => match.userId))].filter((id) => id !== authorId);
}

/** Who created the ticket in SupportOS, from the request that made it. */
export async function ticketCreator(env, ticketId) {
	const rows = await db(env, `supportos_zammad_source_requests?select=actor_id&result->>id=eq.${ticketId}&limit=1`);
	return rows?.[0]?.actor_id ?? null;
}

export async function addNotices(env, notices) {
	if (!notices.length) return;
	try {
		await db(env, table, notices.map((notice) => ({
			...notice,
			title: String(notice.title).slice(0, 300),
			detail: String(notice.detail ?? '').slice(0, 2000),
		})));
	} catch (error) {
		if (!missing(error)) console.warn('zammad: notices not saved', error?.storageCode ?? error?.message ?? '');
	}
}

/**
 * The person's notices after the cursor. Without a cursor only the current
 * cursor is returned, so a first visit does not replay old notices.
 */
export async function listNotices(env, userId, since) {
	try {
		if (since == null) {
			const [last] = await db(env, `${table}?select=id&user_id=eq.${userId}&order=id.desc&limit=1`);
			return { ready: true, cursor: last?.id ?? 0, notices: [] };
		}
		const rows = await db(env, `${table}?select=id,ticket_id,kind,title,detail,created_at&user_id=eq.${userId}&id=gt.${since}&order=id&limit=50`);
		return {
			ready: true,
			cursor: rows.at(-1)?.id ?? since,
			notices: rows.map((row) => ({ ...row, ticket_id: String(row.ticket_id) })),
		};
	} catch (error) {
		if (missing(error)) return { ready: false, cursor: since ?? 0, notices: [] };
		throw error;
	}
}
