import { randomBytes } from 'node:crypto';
import { db } from '../supabase-rest.js';
import { forgetCatalog, loadCatalog } from '../tickets/catalog.js';

// One team directory for tickets, chats and mail. Members are added by hand or
// come from the team's role; supportos_team_membership joins both.
export const teamIdPattern = /^[a-z][a-z0-9_-]{1,39}$/;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const roleIdPattern = /^[a-z][a-z0-9_]{1,39}$/;
const list = (ids) => `in.(${[...new Set(ids)].join(',')})`;
const teamFields = 'id,name,description,role_id,chatwoot_team_id,in_chats';

export function teamError(message, status = 400) {
	return Object.assign(new Error(message), { status, expose: true });
}

export const newTeamId = () => `t${randomBytes(6).toString('hex')}`;

/** "VIP-команда", "VIP" and "vip команда" are the same team. */
export function sameTeamName(name) {
	return String(name ?? '').toLowerCase().replace(/команда|team/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
}

export function teamName(value) {
	const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
	if (!name || name.length > 80) throw teamError('Введите название команды до 80 символов.');
	return name;
}

export function checkedTeamId(value) {
	if (typeof value !== 'string' || !teamIdPattern.test(value)) throw teamError('Выберите команду.');
	return value;
}

const duplicateName = (error) => {
	if (error.storageCode === '23505') throw teamError('Команда с таким названием уже есть.', 409);
	throw error;
};

export async function loadTeam(env, id) {
	const [team] = await db(env, `supportos_teams?select=${teamFields}&id=eq.${checkedTeamId(id)}&limit=1`) ?? [];
	if (!team) throw teamError('Команда не найдена.', 404);
	return team;
}

/** Teams with their people (by hand and by role) and mailboxes. */
export async function listTeams(env) {
	const [teams, membership, boxes] = await Promise.all([
		db(env, `supportos_teams?select=${teamFields},role:supportos_roles(id,name)&order=name`),
		db(env, 'supportos_team_membership?select=team_id,user_id,source'),
		db(env, 'supportos_mailbox_team_access?select=team_id,mailbox_id'),
	]);
	const ids = membership.map(({ user_id }) => user_id);
	const users = ids.length ? await db(env, `supportos_users?select=id,display_name,email,status&id=${list(ids)}`) : [];
	const byId = new Map(users.map((user) => [user.id, user]));
	const label = (user) => user.display_name || user.email || '';
	return teams.map(({ role, ...team }) => {
		const people = new Map();
		for (const row of membership) {
			if (row.team_id !== team.id || !byId.has(row.user_id)) continue;
			const person = people.get(row.user_id) ?? { ...byId.get(row.user_id), manual: false, byRole: false };
			if (row.source === 'manual') person.manual = true; else person.byRole = true;
			people.set(row.user_id, person);
		}
		return {
			...team,
			role: role ?? null,
			members: [...people.values()].sort((a, b) => label(a).localeCompare(label(b), 'ru')),
			mailboxes: boxes.filter(({ team_id }) => team_id === team.id).map(({ mailbox_id }) => mailbox_id),
		};
	});
}

/** Emails of everyone in the team, for the matching chat team. */
export async function teamEmails(env, id) {
	const rows = await db(env, `supportos_team_membership?select=user:supportos_users(email,status)&team_id=eq.${id}`);
	return [...new Set(rows.map(({ user }) => user?.status === 'active' ? user.email?.trim().toLowerCase() : '').filter(Boolean))];
}

export async function teamUserIds(env, id) {
	return [...new Set((await db(env, `supportos_team_membership?select=user_id&team_id=eq.${id}`)).map(({ user_id }) => user_id))];
}

export async function userTeamIds(env, userId) {
	return [...new Set((await db(env, `supportos_team_membership?select=team_id&user_id=eq.${userId}`) ?? []).map(({ team_id }) => team_id))];
}

export async function isTeamMember(env, team, userId) {
	const [row] = await db(env, `supportos_team_membership?select=user_id&team_id=eq.${team}&user_id=eq.${userId}&limit=1`) ?? [];
	return Boolean(row);
}

async function roleId(env, value) {
	if (value == null || value === '') return null;
	if (typeof value !== 'string' || !roleIdPattern.test(value)) throw teamError('Выберите роль.');
	const [role] = await db(env, `supportos_roles?select=id&id=eq.${value}&limit=1`) ?? [];
	if (!role) throw teamError('Роль не найдена.', 404);
	return role.id;
}

/** A team linked to a role joins chats only if that role may use chats; a team without a role is up to the admin. */
export async function roleAllowsChats(env, role) {
	if (!role) return true;
	const [grant] = await db(env, `supportos_role_permissions?select=role_id&role_id=eq.${role}&permission_id=eq.chats.use&limit=1`) ?? [];
	return Boolean(grant);
}

/** Creates or edits a team: name, description and the role whose people join it. */
export async function saveTeam(env, actor, body) {
	const name = teamName(body.name);
	const description = typeof body.description === 'string' ? body.description.trim() : '';
	if (description.length > 400) throw teamError('Описание команды должно быть не длиннее 400 символов.');
	const fields = { name, description, role_id: await roleId(env, body.roleId), updated_at: new Date().toISOString() };
	if (typeof body.inChats === 'boolean') {
		if (body.inChats && !await roleAllowsChats(env, fields.role_id))
			throw teamError('Роль команды не даёт доступа к чатам. Выберите другую роль или добавьте ей право «Чаты».', 409);
		fields.in_chats = body.inChats;
	}
	if (body.id) {
		const rows = await db(env, `supportos_teams?id=eq.${checkedTeamId(body.id)}`, fields, 'PATCH', { returnRows: true }).catch(duplicateName);
		if (!rows?.length) throw teamError('Команда не найдена.', 404);
		return rows[0];
	}
	const [team] = await db(env, 'supportos_teams', { id: newTeamId(), ...fields, created_by: actor }, 'POST', { returnRows: true }).catch(duplicateName);
	return team;
}

export async function activeUserId(env, body) {
	if (typeof body.userId === 'string') {
		if (!uuid.test(body.userId)) throw teamError('Выберите сотрудника.');
		const [user] = await db(env, `supportos_users?select=id&id=eq.${body.userId}&status=eq.active&limit=1`) ?? [];
		if (!user) throw teamError('Аккаунт сотрудника должен быть активным.', 409);
		return user.id;
	}
	const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
	if (!email || email.length > 254 || !email.includes('@')) throw teamError('Введите почту сотрудника в SupportOS.');
	const [user] = await db(env, `supportos_users?select=id&email=eq.${encodeURIComponent(email)}&status=eq.active&limit=1`) ?? [];
	if (!user) throw teamError('Аккаунт сотрудника должен быть активным.', 409);
	return user.id;
}

export async function addTeamMember(env, actor, team, userId) {
	await db(env, 'supportos_team_members', { team_id: team, user_id: userId, added_by: actor }).catch((error) => {
		if (error.storageCode !== '23505') throw error;
	});
}

export async function removeTeamMember(env, team, userId) {
	if (!uuid.test(userId ?? '')) throw teamError('Выберите сотрудника.');
	await db(env, `supportos_team_members?team_id=eq.${team}&user_id=eq.${userId}`, undefined, 'DELETE');
}

/** People added by hand become exactly these (used when a chat team's members change in chats). */
export async function setManualMembers(env, actor, team, userIds) {
	const current = new Set((await db(env, `supportos_team_members?select=user_id&team_id=eq.${team}`)).map(({ user_id }) => user_id));
	const wanted = new Set(userIds);
	const gone = [...current].filter((id) => !wanted.has(id));
	const added = [...wanted].filter((id) => !current.has(id));
	if (gone.length) await db(env, `supportos_team_members?team_id=eq.${team}&user_id=${list(gone)}`, undefined, 'DELETE');
	if (added.length) await db(env, 'supportos_team_members', added.map((user_id) => ({ team_id: team, user_id, added_by: actor })));
}

export async function usersByEmail(env, emails) {
	const wanted = [...new Set(emails.map((email) => String(email ?? '').trim().toLowerCase()).filter(Boolean))];
	if (!wanted.length) return new Map();
	const rows = await db(env, `supportos_users?select=id,email&email=in.(${wanted.map((email) => `"${email.replace(/"/g, '')}"`).map(encodeURIComponent).join(',')})`);
	return new Map(rows.map(({ id, email }) => [email.trim().toLowerCase(), id]));
}

export async function teamByChatId(env, chatId) {
	const [team] = await db(env, `supportos_teams?select=${teamFields}&chatwoot_team_id=eq.${Number(chatId)}&limit=1`) ?? [];
	return team ?? null;
}

/**
 * Brings chat teams into the directory: a chat team with the same name as a
 * team joins it, any other one becomes a new team. Members are merged, so
 * nobody loses access. Returns the ids of teams whose chat side needs an update.
 */
export async function importChatTeams(env, chatTeams, teams) {
	const linked = new Set(teams.map((team) => Number(team.chatwoot_team_id)).filter(Boolean));
	const touched = [];
	for (const chat of chatTeams) {
		if (linked.has(Number(chat.id))) continue;
		const users = await usersByEmail(env, chat.emails);
		let team = teams.find((item) => !item.chatwoot_team_id && sameTeamName(item.name) && sameTeamName(item.name) === sameTeamName(chat.name));
		if (team) {
			await db(env, `supportos_teams?id=eq.${team.id}`, { chatwoot_team_id: Number(chat.id), in_chats: true, updated_at: new Date().toISOString() }, 'PATCH');
			team.chatwoot_team_id = Number(chat.id);
			team.in_chats = true;
		} else {
			let name = String(chat.name ?? '').trim().slice(0, 80) || `Чат-команда ${chat.id}`;
			if (teams.some((item) => item.name.toLowerCase() === name.toLowerCase())) name = `${name.slice(0, 70)} (чаты)`;
			[team] = await db(env, 'supportos_teams', {
				id: newTeamId(), name, description: String(chat.description ?? '').slice(0, 400), chatwoot_team_id: Number(chat.id), in_chats: true,
			}, 'POST', { returnRows: true });
			teams.push(team);
		}
		for (const userId of users.values()) await addTeamMember(env, null, team.id, userId);
		linked.add(Number(chat.id));
		touched.push(team.id);
	}
	return touched;
}

/**
 * A team that gets tickets hands them to another team before it goes, so no ticket
 * type or ticket is left without a queue. Without a heir such a team stays.
 */
export async function assertTeamDeletable(env, id, heir = null) {
	if (heir) {
		if (heir === id) throw teamError('Выберите другую команду, которой передать тикеты.');
		await loadTeam(env, heir);
		return;
	}
	const { types } = await loadCatalog(env, { fresh: true });
	// Archived types no longer make tickets, so they do not keep a team alive.
	if (types.some((type) => type.team === id && !type.archived)) throw teamError('Команда получает тикеты своего типа. Выберите, какой команде их передать.', 409);
	const [ticket] = await db(env, `supportos_tickets?select=id&team_id=eq.${id}&limit=1`) ?? [];
	if (ticket) throw teamError('В этой команде есть тикеты. Выберите, какой команде их передать.', 409);
}

/** Moves the team's ticket types and tickets to the heir team. */
export async function handOverTickets(env, id, heir) {
	const at = new Date().toISOString();
	await db(env, `supportos_ticket_types?team_id=eq.${id}`, { team_id: heir, updated_at: at }, 'PATCH');
	await db(env, `supportos_tickets?team_id=eq.${id}`, { team_id: heir }, 'PATCH');
	forgetCatalog();
}

export async function deleteTeam(env, id, heir = null) {
	await assertTeamDeletable(env, id, heir);
	if (heir) await handOverTickets(env, id, heir);
	else {
		// Only archived types can be left here; they go with the team.
		await db(env, `supportos_ticket_types?team_id=eq.${id}&archived=is.true`, undefined, 'DELETE');
		forgetCatalog();
	}
	await db(env, `supportos_teams?id=eq.${id}`, undefined, 'DELETE');
}
