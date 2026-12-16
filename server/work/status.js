import { db } from '../supabase-rest.js';
import { can } from '../../shared/access.js';
import { fail } from './errors.js';

/**
 * Where the person is right now: on the line, on a break, in training or off shift.
 * Automatic assignment gives new work only to people on the line.
 */
export const workStatuses = ['online', 'break', 'training', 'offline'];
const known = new Set(workStatuses);

export async function setStatus(env, user, body, now = new Date()) {
	const status = body?.status;
	if (!known.has(status)) throw fail('Выберите статус.');
	const note = String(body?.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
	const row = { user_id: user.id, status, note, since: now.toISOString() };
	await db(env, 'rpc/supportos_work_status_set', { p_user: user.id, p_status: status, p_note: note });
	return { status: row };
}

/** People of the person's teams with their status; a manager sees everyone. */
export async function teamStatus(env, user, teams) {
	const manager = can(user.access, 'tickets.manage') || can(user.access, 'team.stats');
	let people;
	if (manager) people = null;
	else {
		if (!teams.length) return { me: await myStatus(env, user.id), people: [] };
		people = [...new Set((await db(env, `supportos_team_membership?select=user_id&team_id=in.(${teams.join(',')})`) ?? []).map((row) => row.user_id))];
		if (!people.length) return { me: await myStatus(env, user.id), people: [] };
	}
	const filter = people ? `&id=in.(${people.slice(0, 300).join(',')})` : '';
	const [users, rows] = await Promise.all([
		db(env, `supportos_users?select=id,display_name,email&status=eq.active${filter}&order=display_name&limit=300`),
		db(env, `supportos_work_status?select=user_id,status,note,since${people ? `&user_id=in.(${people.slice(0, 300).join(',')})` : ''}&limit=300`),
	]);
	const byUser = new Map((rows ?? []).map((row) => [row.user_id, row]));
	return {
		me: byUser.get(user.id) ?? null,
		people: (users ?? []).map((row) => {
			const status = byUser.get(row.id);
			return {
				id: row.id,
				name: row.display_name?.trim() || row.email,
				status: status?.status ?? null,
				note: status?.note ?? '',
				since: status?.since ?? null,
			};
		}),
	};
}

async function myStatus(env, userId) {
	const [row] = await db(env, `supportos_work_status?select=user_id,status,note,since&user_id=eq.${userId}&limit=1`) ?? [];
	return row ?? null;
}

/** For automatic assignment: who of these people is away (break, training, off shift). */
export async function awayPeople(env, people) {
	if (!people.length) return new Set();
	try {
		const rows = await db(env, `supportos_work_status?select=user_id&status=neq.online&user_id=in.(${people.slice(0, 300).join(',')})`) ?? [];
		return new Set(rows.map((row) => row.user_id));
	} catch {
		return new Set(); // Before the migration everyone counts as on the line.
	}
}
