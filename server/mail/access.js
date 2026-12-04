import { db } from '../supabase-rest.js';
import { addressOf, mailError, validAddress } from './google.js';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const userFields = 'id,display_name,email,status';
const list = (ids) => `in.(${[...new Set(ids)].join(',')})`;

function id(value, message) {
	if (typeof value !== 'string' || !uuid.test(value)) throw mailError(message);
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

/** Everyone who can open the mailbox, why, and who is excluded from it. */
export async function mailboxAccess(env, boxId) {
	const [direct, grants, exclusions] = await Promise.all([
		db(env, `supportos_mailbox_members?select=user_id&mailbox_id=eq.${boxId}&order=created_at`),
		db(env, `supportos_mailbox_group_access?select=group_id,group:supportos_mail_groups(id,name)&mailbox_id=eq.${boxId}`),
		db(env, `supportos_mailbox_exclusions?select=user_id&mailbox_id=eq.${boxId}`),
	]);
	const groups = grants.map(({ group }) => group).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
	const groupMembers = groups.length
		? await db(env, `supportos_mail_group_members?select=group_id,user_id&group_id=${list(groups.map(({ id: groupId }) => groupId))}`)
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
	for (const { group_id, user_id } of groupMembers) {
		if (excluded.has(user_id)) continue;
		person(user_id).groups.push(names.get(group_id));
	}
	const viaGroups = (userId) => groupMembers.filter(({ user_id }) => user_id === userId).map(({ group_id }) => names.get(group_id));
	const label = (user) => user.display_name || user.email || '';
	return {
		members: [...people.values()].filter((user) => user.email).sort((a, b) => label(a).localeCompare(label(b), 'ru')),
		groups: groups.map((group) => ({ ...group, size: groupMembers.filter(({ group_id }) => group_id === group.id).length })),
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
		const groupId = id(body.group, 'Выберите группу.');
		if (body.remove === true)
			await db(env, `supportos_mailbox_group_access?mailbox_id=eq.${boxId}&group_id=eq.${groupId}`, undefined, 'DELETE');
		else {
			const [group] = await db(env, `supportos_mail_groups?select=id&id=eq.${groupId}&limit=1`);
			if (!group) throw mailError('Группа не найдена.', 404);
			await db(env, 'supportos_mailbox_group_access', { mailbox_id: boxId, group_id: groupId, granted_by: actor }).catch(ignoreDuplicate);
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

export async function mailGroups(env) {
	const rows = await db(env, 'supportos_mail_groups?select=id,name,' +
		'members:supportos_mail_group_members(user:supportos_users!supportos_mail_group_members_user_id_fkey(id,display_name,email,status)),' +
		'boxes:supportos_mailbox_group_access(mailbox_id)&order=name');
	return rows.map(({ members, boxes, ...group }) => ({
		...group,
		members: members.map(({ user }) => user).filter(Boolean)
			.sort((a, b) => (a.display_name || a.email).localeCompare(b.display_name || b.email, 'ru')),
		mailboxes: boxes.map(({ mailbox_id }) => mailbox_id),
	}));
}

export async function changeMailGroups(env, actor, action, body) {
	if (action === 'group-save') {
		const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
		if (!name || name.length > 80) throw mailError('Введите название группы до 80 символов.');
		const duplicate = (error) => {
			if (error.storageCode === '23505') throw mailError('Группа с таким названием уже есть.', 409);
			throw error;
		};
		if (body.id) {
			const rows = await db(env, `supportos_mail_groups?id=eq.${id(body.id, 'Выберите группу.')}`, { name }, 'PATCH', { returnRows: true }).catch(duplicate);
			if (!rows?.length) throw mailError('Группа не найдена.', 404);
		} else await db(env, 'supportos_mail_groups', { name, created_by: actor }).catch(duplicate);
	} else if (action === 'group-delete') {
		await db(env, `supportos_mail_groups?id=eq.${id(body.id, 'Выберите группу.')}`, undefined, 'DELETE');
	} else if (action === 'group-member') {
		const groupId = id(body.group, 'Выберите группу.');
		if (body.remove === true) {
			const userId = id(body.userId, 'Выберите сотрудника.');
			await db(env, `supportos_mail_group_members?group_id=eq.${groupId}&user_id=eq.${userId}`, undefined, 'DELETE');
		} else {
			const userId = await activeUser(env, body);
			const [group] = await db(env, `supportos_mail_groups?select=id&id=eq.${groupId}&limit=1`);
			if (!group) throw mailError('Группа не найдена.', 404);
			await db(env, 'supportos_mail_group_members', { group_id: groupId, user_id: userId, added_by: actor }).catch(ignoreDuplicate);
		}
	}
	return mailGroups(env);
}
