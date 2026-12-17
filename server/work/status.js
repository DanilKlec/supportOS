import { db } from '../supabase-rest.js';
import { can } from '../../shared/access.js';
import { fail, uuid } from './errors.js';

/**
 * Where the person is right now: on the line, on a break, in training or off shift.
 * The channels say what comes to them while on the line: "mail" — letters are assigned
 * automatically, "chats" — chats (the intake itself is the chat switch).
 */
export const workStatuses = ['online', 'break', 'training', 'offline'];
const known = new Set(workStatuses);
const presenceFresh = 90_000;

const isManager = (user) => can(user.access, 'tickets.manage') || can(user.access, 'team.stats');
const flag = (value) => (typeof value === 'boolean' ? value : null);

/**
 * Sets the person's status and channels. A field that is not sent stays as it is.
 * A shift lead may switch the mail channel of another person; status and chats stay theirs.
 */
export async function setStatus(env, user, body, now = new Date()) {
	const target = body?.user && body.user !== user.id ? String(body.user) : user.id;
	const other = target !== user.id;
	if (other) {
		if (!isManager(user)) throw fail('Менять каналы других может только старший смены.', 403);
		if (!uuid.test(target)) throw fail('Сотрудник не найден.');
	}
	const status = other ? null : (body?.status ?? null);
	if (status !== null && !known.has(status)) throw fail('Выберите статус.');
	const chats = other ? null : flag(body?.chats);
	const mail = flag(body?.mail);
	if (status === null && chats === null && mail === null) throw fail('Нечего менять.');
	const note = other || body?.note === undefined ? null : String(body.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
	await db(env, 'rpc/supportos_work_status_set', {
		p_user: target, p_status: status, p_note: note, p_chats: chats, p_mail: mail, p_by: user.id,
	});
	return { status: { user_id: target, status, chats, mail, since: now.toISOString() } };
}

/** People of the person's teams with status, channels and whether they take chats now; a manager sees everyone. */
export async function teamStatus(env, user, teams, now = Date.now()) {
	const manager = isManager(user);
	let people;
	if (manager) people = null;
	else {
		if (!teams.length) return { me: await myStatus(env, user.id), people: [], manager };
		people = [...new Set((await db(env, `supportos_team_membership?select=user_id&team_id=in.(${teams.join(',')})`) ?? []).map((row) => row.user_id))];
		if (!people.length) return { me: await myStatus(env, user.id), people: [], manager };
	}
	const ids = people ? people.filter((id) => uuid.test(id ?? '')).slice(0, 300).join(',') : '';
	const filter = people ? `&id=in.(${ids})` : '';
	const [users, rows, presence] = await Promise.all([
		db(env, `supportos_users?select=id,display_name,email&status=eq.active${filter}&order=display_name&limit=300`),
		db(env, `supportos_work_status?select=user_id,status,note,since,chats,mail${people ? `&user_id=in.(${ids})` : ''}&limit=300`),
		db(env, `supportos_chatwoot_presence?select=user_id,accepting,heartbeat_at${people ? `&user_id=in.(${ids})` : ''}&limit=300`).catch(() => []),
	]);
	const byUser = new Map((rows ?? []).map((row) => [row.user_id, row]));
	const inChats = new Set((presence ?? [])
		.filter((row) => row.accepting && now - Date.parse(row.heartbeat_at ?? '') < presenceFresh)
		.map((row) => row.user_id));
	return {
		manager,
		me: byUser.get(user.id) ?? null,
		people: (users ?? []).map((row) => {
			const status = byUser.get(row.id);
			return {
				id: row.id,
				name: row.display_name?.trim() || row.email,
				status: status?.status ?? null,
				note: status?.note ?? '',
				since: status?.since ?? null,
				chats: status?.chats ?? true,
				mail: status?.mail ?? true,
				inChats: inChats.has(row.id),
			};
		}),
	};
}

async function myStatus(env, userId) {
	const [row] = await db(env, `supportos_work_status?select=user_id,status,note,since,chats,mail&user_id=eq.${userId}&limit=1`) ?? [];
	return row ?? null;
}

/**
 * For automatic assignment of letters: who of these people does not take mail now —
 * away (break, training, off shift) or with the mail channel off. Without a row a person takes mail.
 */
export async function notOnMail(env, people) {
	if (!people.length) return new Set();
	try {
		const rows = await db(env, `supportos_work_status?select=user_id,status,mail&user_id=in.(${people.slice(0, 300).join(',')})`) ?? [];
		return new Set(rows.filter((row) => row.status !== 'online' || row.mail === false).map((row) => row.user_id));
	} catch {
		return new Set(); // Before the migration everyone takes mail.
	}
}
