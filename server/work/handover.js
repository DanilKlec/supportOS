import { db } from '../supabase-rest.js';
import { can } from '../../shared/access.js';
import { fail, uuid } from './errors.js';

/**
 * Shift hand-over: what the person leaves open, with a note for the next shift.
 * Colleagues from the same teams see it on "My work" until they mark it read.
 */

const kinds = new Set(['chat', 'ticket', 'mail']);
const clean = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Only what the next shift needs to find the item again: kind, link key, title, player. */
export function handoverItems(items) {
	if (!Array.isArray(items)) return [];
	return items.slice(0, 100).flatMap((item) => {
		const kind = item?.kind;
		const key = clean(item?.key, 200);
		if (!kinds.has(kind) || !key.startsWith(`${kind}:`)) return [];
		return [{ kind, key, title: clean(item.title, 160), who: clean(item.who, 80), ours: item.ours === true, released: item.released === true }];
	});
}

export async function listHandovers(env, user, teams, now = Date.now()) {
	const since = new Date(now - 36 * 3_600_000).toISOString();
	const manager = can(user.access, 'tickets.manage');
	if (!manager && !teams.length) return [];
	// Hand-overs of the person's teams, or every hand-over for a manager.
	const scope = manager ? '' : `&team_ids=ov.{${teams.join(',')}}`;
	const rows = await db(env, `supportos_shift_handovers?select=id,author_id,team_ids,note,items,read_by,created_at&created_at=gte.${since}${scope}&order=created_at.desc&limit=20`) ?? [];
	const people = [...new Set(rows.map((row) => row.author_id))];
	const names = people.length
		? new Map((await db(env, `supportos_users?select=id,display_name,email&id=in.(${people.join(',')})`) ?? []).map((row) => [row.id, row.display_name?.trim() || row.email]))
		: new Map();
	return rows.map((row) => ({
		id: row.id,
		author: { id: row.author_id, name: names.get(row.author_id) ?? 'Сотрудник' },
		mine: row.author_id === user.id,
		note: row.note,
		items: row.items ?? [],
		read: (row.read_by ?? []).includes(user.id),
		readCount: (row.read_by ?? []).length,
		createdAt: row.created_at,
	}));
}

export async function saveHandover(env, user, teams, body) {
	const note = String(body?.note ?? '').trim().slice(0, 4000);
	const items = handoverItems(body?.items);
	if (!note && !items.length) throw fail('Напишите заметку для следующей смены.');
	const [row] = await db(env, 'supportos_shift_handovers', { author_id: user.id, team_ids: teams, note, items }, 'POST', { returnRows: true }) ?? [];
	return { id: row?.id ?? null };
}

export async function readHandover(env, user, body) {
	const id = String(body?.id ?? '');
	if (!uuid.test(id)) throw fail('Передача смены не найдена.', 404);
	await db(env, 'rpc/supportos_shift_handover_read', { p_id: id, p_user: user.id });
	return { ok: true };
}
