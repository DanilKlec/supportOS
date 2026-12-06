import { db } from '../supabase-rest.js';
import { addressOf, mailError, validAddress } from './google.js';
import { deleteChatTeam } from '../chatwoot/index.js';
import { syncTeamToChat } from '../teams/index.js';
import {
	addTeamMember, assertTeamDeletable, deleteTeam, listTeams, loadTeam, removeTeamMember, saveTeam, teamIdPattern,
} from '../teams/store.js';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const userFields = 'id,display_name,email,status';
const list = (ids) => `in.(${[...new Set(ids)].join(',')})`;

function id(value, message) {
	if (typeof value !== 'string' || !uuid.test(value)) throw mailError(message);
	return value;
}

function teamOf(value) {
	if (typeof value !== 'string' || !teamIdPattern.test(value)) throw mailError('Выберите команду.');
	return value;
}

const ignoreDuplicate = (error) => { if (error.storageCode !== '23505') throw error; };

/** Mailboxes the person can open: direct access, or a group's access minus exclusions. */
export async function accessibleMailboxIds(env, actor) {
	const rows = await db(env, `supportos_mailbox_access?select=mailbox_id&user_id=eq.${actor}`);
	return [...new Set(rows.map(({ mailbox_id }) => mailbox_id))];
}

export async function hasMailboxAccess(env, boxId, userId) {
	const [row] = await db(env, `supportos_mailbox_access?select=user_id&mailbox_id=eq.${boxId}&user_id=eq.${userId}&limit=1`) ?? [];
	return Boolean(row);
}

async function activeUser(env, body) {
	if (typeof body.userId === 'string') {
		const [user] = await db(env, `supportos_users?select=id&id=eq.${id(body.userId, 'Выберите сотрудника.')}&status=eq.active&limit=1`);
		if (!user) throw mailError('Аккаунт сотрудника должен быть активным.', 409);
		return user.id;
	}
	const email = addressOf(body.email);
	if (!validAddress(email)) throw mailError('Введите почту сотрудника в SupportOS.');
	const [user] = await db(env, `supportos_users?select=id&email=eq.${encodeURIComponent(email)}&status=eq.active&limit=1`);
	if (!user) throw mailError('Аккаунт сотрудника должен быть активным.', 409);
	return user.id;
}

/** Everyone who can open the mailbox, why, and who is excluded from it. Teams come from the shared directory. */
export async function mailboxAccess(env, boxId) {
	const [direct, grants, exclusions] = await Promise.all([
		db(env, `supportos_mailbox_members?select=user_id&mailbox_id=eq.${boxId}&order=created_at`),
		db(env, `supportos_mailbox_team_access?select=team_id,team:supportos_teams(id,name)&mailbox_id=eq.${boxId}`),
		db(env, `supportos_mailbox_exclusions?select=user_id&mailbox_id=eq.${boxId}`),
	]);
	const groups = grants.map(({ team }) => team).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
	const groupMembers = groups.length
		? await db(env, `supportos_team_membership?select=team_id,user_id&team_id=${list(groups.map(({ id: groupId }) => groupId))}`)
		: [];
	const excluded = new Set(exclusions.map(({ user_id }) => user_id));
	const ids = [...direct.map(({ user_id }) => user_id), ...groupMembers.map(({ user_id }) => user_id), ...excluded];
	const users = ids.length ? await db(env, `supportos_users?select=${userFields}&id=${list(ids)}`) : [];
	const byId = new Map(users.map((user) => [user.id, user]));
	const names = new Map(groups.map((group) => [group.id, group]));
	const people = new Map();
	const person = (userId) => {
		if (!people.has(userId)) people.set(userId, { ...byId.get(userId), id: userId, direct: false, groups: [] });
		return people.get(userId);
	};
	for (const { user_id } of direct) person(user_id).direct = true;
	const seen = new Set();
	for (const { team_id, user_id } of groupMembers) {
		if (excluded.has(user_id) || seen.has(`${team_id}:${user_id}`)) continue;
		seen.add(`${team_id}:${user_id}`);
		person(user_id).groups.push(names.get(team_id));
	}
	const viaGroups = (userId) => [...new Set(groupMembers.filter(({ user_id }) => user_id === userId).map(({ team_id }) => team_id))].map((teamId) => names.get(teamId));
	const label = (user) => user.display_name || user.email || '';
	const size = (teamId) => new Set(groupMembers.filter(({ team_id }) => team_id === teamId).map(({ user_id }) => user_id)).size;
	return {
		members: [...people.values()].filter((user) => user.email).sort((a, b) => label(a).localeCompare(label(b), 'ru')),
		groups: groups.map((group) => ({ ...group, size: size(group.id) })),
		excluded: [...excluded].filter((userId) => byId.has(userId))
			.map((userId) => ({ ...byId.get(userId), groups: viaGroups(userId) })),
	};
}

/** Admin changes to one mailbox's access. */
export async function changeMailboxAccess(env, boxId, actor, action, body) {
	if (action === 'grant') {
		const userId = await activeUser(env, body);
		await db(env, 'supportos_mailbox_members', { mailbox_id: boxId, user_id: userId, granted_by: actor }).catch(ignoreDuplicate);
		// A direct grant wins over an exclusion; keep only one of them.
		await db(env, `supportos_mailbox_exclusions?mailbox_id=eq.${boxId}&user_id=eq.${userId}`, undefined, 'DELETE');
	} else if (action === 'revoke') {
		const userId = id(body.userId, 'Выберите сотрудника.');
		await db(env, `supportos_mailbox_members?mailbox_id=eq.${boxId}&user_id=eq.${userId}`, undefined, 'DELETE');
	} else if (action === 'box-group') {
		const groupId = teamOf(body.group);
		if (body.remove === true)
			await db(env, `supportos_mailbox_team_access?mailbox_id=eq.${boxId}&team_id=eq.${groupId}`, undefined, 'DELETE');
		else {
			const [group] = await db(env, `supportos_teams?select=id&id=eq.${groupId}&limit=1`);
			if (!group) throw mailError('Команда не найдена.', 404);
			await db(env, 'supportos_mailbox_team_access', { mailbox_id: boxId, team_id: groupId, granted_by: actor }).catch(ignoreDuplicate);
		}
	} else if (action === 'exclude') {
		const userId = id(body.userId, 'Выберите сотрудника.');
		if (body.remove === true)
			await db(env, `supportos_mailbox_exclusions?mailbox_id=eq.${boxId}&user_id=eq.${userId}`, undefined, 'DELETE');
		else {
			// An exclusion closes the mailbox for this person, including a direct grant.
			await db(env, 'supportos_mailbox_exclusions', { mailbox_id: boxId, user_id: userId, excluded_by: actor }).catch(ignoreDuplicate);
			await db(env, `supportos_mailbox_members?mailbox_id=eq.${boxId}&user_id=eq.${userId}`, undefined, 'DELETE');
		}
	}
	return mailboxAccess(env, boxId);
}

/** Teams of the shared directory, as the mail settings show them. */
export async function mailGroups(env) {
	return (await listTeams(env)).map(({ id: teamId, name, members, mailboxes, role }) => ({
		id: teamId, name, role: role?.name ?? null, members: members.map(({ manual, byRole, ...user }) => ({ ...user, byRole: byRole && !manual })), mailboxes,
	}));
}

export async function changeMailGroups(env, actor, action, body) {
	let changed = null;
	if (action === 'group-save') {
		// Mail settings rename a team; its role and description stay as the directory has them.
		const current = body.id ? await loadTeam(env, teamOf(body.id)) : null;
		changed = (await saveTeam(env, actor, { id: current?.id, name: body.name, description: current?.description ?? '', roleId: current?.role_id ?? null })).id;
	} else if (action === 'group-delete') {
		const team = await loadTeam(env, teamOf(body.id));
		await assertTeamDeletable(env, team.id);
		if (team.chatwoot_team_id) await deleteChatTeam(env, team.chatwoot_team_id);
		await deleteTeam(env, team.id);
	} else if (action === 'group-member') {
		changed = teamOf(body.group);
		await loadTeam(env, changed);
		if (body.remove === true) await removeTeamMember(env, changed, id(body.userId, 'Выберите сотрудника.'));
		else await addTeamMember(env, actor, changed, await activeUser(env, body));
	}
	if (changed) await syncTeamToChat(env, changed);
	return mailGroups(env);
}
