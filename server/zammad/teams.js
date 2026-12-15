// SupportOS teams are the source of truth for Zammad groups: every team has a
// group, and a team's members are agents of that group. Groups that no team
// owns, and people Zammad knows but SupportOS does not, are left alone.
import { allRows, db } from '../supabase-rest.js';
import { loadSettings, upsert, zammad, zammadError } from './client.js';
import { ensureUsers, syncDirectory } from './sync.js';

const groupName = (name) => String(name ?? '').replaceAll('::', ':').trim().slice(0, 150);
const key = (name) => groupName(name).toLowerCase();

/**
 * What to change so that every team has a Zammad group under its name.
 * A team's only group carries the team's name, so a renamed team renames
 * its group; an unlinked group with the team's name is taken over instead
 * of creating a twin.
 */
export function planGroups({ teams, links, groups }) {
	const linkedTeam = new Map(links.filter((link) => link.team_id).map((link) => [link.id, link.team_id]));
	const taken = new Set(linkedTeam.keys());
	const plan = { create: [], link: [], rename: [] };
	for (const team of teams) {
		const name = groupName(team.name);
		if (!name) continue;
		const own = groups.filter((group) => linkedTeam.get(group.id) === team.id);
		if (own.length === 1 && own[0].name !== name && !groups.some((group) => group.id !== own[0].id && key(group.name) === key(name)))
			plan.rename.push({ groupId: own[0].id, name });
		if (own.length) continue;
		const twin = groups.find((group) => !taken.has(group.id) && key(group.name) === key(name));
		if (twin) {
			taken.add(twin.id);
			plan.link.push({ groupId: twin.id, teamId: team.id });
		} else plan.create.push({ teamId: team.id, name });
	}
	return plan;
}

/**
 * A person's new Zammad group access: full access to the groups of their
 * teams, no access to other team groups, and anything else as it was.
 * Returns null when nothing changes.
 */
export function planAccess(current, managed, wanted) {
	const next = {};
	for (const [id, access] of Object.entries(current ?? {}))
		if (!managed.has(Number(id))) next[id] = access;
	for (const id of wanted) next[String(id)] = ['full'];
	const same = (a, b) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...(b ?? [])].sort());
	const keys = new Set([...Object.keys(current ?? {}), ...Object.keys(next)]);
	for (const id of keys) if (!same(current?.[id], next[id])) return next;
	return null;
}

function splitName(person) {
	const name = String(person.display_name ?? '').trim() || String(person.email).split('@')[0];
	const [first, ...rest] = name.split(/\s+/);
	return { firstname: first.slice(0, 100), lastname: (rest.join(' ') || '-').slice(0, 100) };
}

const message = (error) => String(error?.message ?? error).slice(0, 200);

/** Creates and links team groups, then gives every member access to their teams' groups. */
export async function syncTeams(env, cfg) {
	const result = { groupsCreated: 0, groupsLinked: 0, groupsRenamed: 0, agentsCreated: 0, agentsUpdated: 0, problems: [] };
	// Groups made in Zammad itself must be in the copy before they can be linked to a team.
	const dir = await syncDirectory(env, cfg);
	const [teams, links] = await Promise.all([
		db(env, 'supportos_teams?select=id,name&order=name'),
		db(env, 'supportos_zammad_groups?select=id,name,team_id'),
	]);
	const plan = planGroups({ teams, links, groups: dir.groups });
	const now = new Date().toISOString();
	for (const { teamId, name } of plan.create) {
		try {
			const group = await zammad(cfg, 'groups', { method: 'POST', body: { name, active: true, follow_up_possible: 'yes' } });
			await upsert(env, 'supportos_zammad_groups', { id: group.id, name: group.name ?? name, active: true, team_id: teamId, updated_at: now });
			result.groupsCreated += 1;
		} catch (error) {
			result.problems.push(`Группа «${name}»: ${message(error)}`);
		}
	}
	for (const { groupId, teamId } of plan.link) {
		await db(env, `supportos_zammad_groups?id=eq.${groupId}`, { team_id: teamId, updated_at: now }, 'PATCH');
		result.groupsLinked += 1;
	}
	for (const { groupId, name } of plan.rename) {
		try {
			await zammad(cfg, `groups/${groupId}`, { method: 'PUT', body: { name } });
			await db(env, `supportos_zammad_groups?id=eq.${groupId}`, { name, updated_at: now }, 'PATCH');
			result.groupsRenamed += 1;
		} catch (error) {
			result.problems.push(`Группа «${name}»: ${message(error)}`);
		}
	}

	// Who should be in which group.
	const [groupLinks, membership, staff, known] = await Promise.all([
		db(env, 'supportos_zammad_groups?select=id,team_id&team_id=not.is.null'),
		allRows(env, 'supportos_team_membership?select=team_id,user_id'),
		allRows(env, 'supportos_users?select=id,email,display_name,status'),
		allRows(env, 'supportos_zammad_users?select=id,email,user_id'),
	]);
	const managed = new Set(groupLinks.map((link) => link.id));
	const groupsOfTeam = new Map();
	for (const link of groupLinks) groupsOfTeam.set(link.team_id, [...(groupsOfTeam.get(link.team_id) ?? []), link.id]);
	const wanted = new Map();
	for (const { team_id: team, user_id: user } of membership)
		for (const group of groupsOfTeam.get(team) ?? []) wanted.set(user, new Set([...(wanted.get(user) ?? []), group]));
	const zammadOf = new Map(known.filter((row) => row.user_id).map((row) => [row.user_id, row.id]));

	// The token's own user reads every team's tickets for SupportOS.
	const me = await zammad(cfg, 'users/me?expand=true');
	try {
		const access = planAccess(me.group_ids, managed, managed);
		if (access) {
			await zammad(cfg, `users/${me.id}`, { method: 'PUT', body: { group_ids: access } });
			result.agentsUpdated += 1;
		}
	} catch (error) {
		result.problems.push(`Доступ токена ко всем группам: ${message(error)}`);
	}

	for (const person of staff) {
		const email = String(person.email ?? '').toLowerCase();
		if (!email) continue;
		const groups = person.status === 'active' ? (wanted.get(person.id) ?? new Set()) : new Set();
		let id = zammadOf.get(person.id);
		if (!id && groups.size) {
			try {
				const [found] = await zammad(cfg, `users/search?query=${encodeURIComponent(`email:${email}`)}&limit=1`);
				if (found && String(found.email ?? '').toLowerCase() === email) id = found.id;
				else {
					const created = await zammad(cfg, 'users', {
						method: 'POST',
						body: { ...splitName(person), email, login: email, roles: ['Agent'], group_ids: Object.fromEntries([...groups].map((group) => [String(group), ['full']])) },
					});
					id = created.id;
					result.agentsCreated += 1;
				}
				await ensureUsers(env, cfg, [id], { refresh: true });
			} catch (error) {
				result.problems.push(`${email}: ${message(error)}`);
				continue;
			}
		}
		if (!id || id === me.id) continue;
		try {
			const current = await zammad(cfg, `users/${id}?expand=true`);
			const access = planAccess(current.group_ids, managed, groups);
			const roles = Array.isArray(current.roles) ? current.roles : [];
			const needsAgent = groups.size > 0 && !roles.includes('Agent');
			if (!access && !needsAgent) continue;
			const body = {};
			if (access) body.group_ids = access;
			if (needsAgent) body.roles = [...roles, 'Agent'];
			await zammad(cfg, `users/${id}`, { method: 'PUT', body });
			result.agentsUpdated += 1;
		} catch (error) {
			result.problems.push(`${email}: ${message(error)}`);
		}
	}
	// Fresh group members and names for the screens.
	if (result.groupsCreated || result.groupsRenamed || result.agentsCreated || result.agentsUpdated) await syncDirectory(env, cfg);
	return result;
}

/**
 * Runs right after a team changes in SupportOS, so Zammad does not lag
 * behind. Never fails the team change: problems are only logged.
 */
export async function syncTeamsNow(env) {
	try {
		const cfg = await loadSettings(env);
		if (!cfg.connected) return null;
		const result = await syncTeams(env, cfg);
		if (result.problems.length) console.warn('zammad teams sync problems', result.problems.slice(0, 5));
		return result;
	} catch (error) {
		console.warn('zammad teams sync failed', error?.status ?? '', error?.message ?? error);
		return null;
	}
}

/** A deleted team's groups are switched off in Zammad; their tickets stay. */
export async function retireTeamGroups(env, teamId) {
	try {
		const cfg = await loadSettings(env);
		if (!cfg.connected) return;
		const groups = await db(env, `supportos_zammad_groups?select=id&team_id=eq.${encodeURIComponent(teamId)}`);
		for (const { id } of groups) {
			await zammad(cfg, `groups/${id}`, { method: 'PUT', body: { active: false } });
			await db(env, `supportos_zammad_groups?id=eq.${id}`, { active: false, team_id: null, updated_at: new Date().toISOString() }, 'PATCH');
		}
	} catch (error) {
		console.warn('zammad group retire failed', error?.status ?? '', error?.message ?? error);
	}
}

/** Adds a Zammad group, optionally linked to a team. */
export async function addGroup(env, cfg, { name, teamId = null }) {
	const clean = groupName(name);
	if (!clean) throw zammadError('Введите название группы.');
	const known = await db(env, 'supportos_zammad_groups?select=id,name');
	if (known.some((group) => key(group.name) === key(clean))) throw zammadError('Группа с таким названием уже есть.', 409);
	const group = await zammad(cfg, 'groups', { method: 'POST', body: { name: clean, active: true, follow_up_possible: 'yes' } });
	await upsert(env, 'supportos_zammad_groups', { id: group.id, name: group.name ?? clean, active: true, team_id: teamId, updated_at: new Date().toISOString() });
	return { id: group.id, name: group.name ?? clean };
}

/**
 * Deletes a Zammad group that no team owns. Zammad refuses to delete a group
 * that still has tickets; such a group is switched off instead.
 */
export async function removeGroup(env, cfg, groupId) {
	const [group] = await db(env, `supportos_zammad_groups?select=id,name,team_id&id=eq.${groupId}`);
	if (!group) throw zammadError('Группа не найдена.', 404);
	if (group.team_id) {
		const [team] = await db(env, `supportos_teams?select=name&id=eq.${encodeURIComponent(group.team_id)}`);
		throw zammadError(`Это группа команды «${team?.name ?? group.team_id}». Она удаляется вместе с командой в разделе «Команды».`, 409);
	}
	// Zammad refuses to delete a group someone still has access to, so take that access away first.
	// Users' group lists leave out switched-off groups, so switch the group on for that.
	const current = await zammad(cfg, `groups/${groupId}`).catch((error) => {
		if (error.status === 404) return null;
		throw error;
	});
	if (current && current.active === false) await zammad(cfg, `groups/${groupId}`, { method: 'PUT', body: { active: true } });
	await dropGroupAccess(cfg, groupId, current?.user_ids ?? []);
	try {
		await zammad(cfg, `groups/${groupId}`, { method: 'DELETE' });
	} catch (error) {
		if (error.status === 404) {
			await db(env, `supportos_zammad_groups?id=eq.${groupId}`, undefined, 'DELETE');
			return { deleted: true };
		}
		if (error.status !== 422) throw error;
		await zammad(cfg, `groups/${groupId}`, { method: 'PUT', body: { active: false } });
		await db(env, `supportos_zammad_groups?id=eq.${groupId}`, { active: false, updated_at: new Date().toISOString() }, 'PATCH');
		return { deleted: false, reason: String(error.message ?? '').replace(/^Zammad отклонил изменение:\s*/, '') };
	}
	await db(env, `supportos_zammad_groups?id=eq.${groupId}`, undefined, 'DELETE');
	return { deleted: true };
}

/** Removes one group from the group access of every Zammad user who has it. */
async function dropGroupAccess(cfg, groupId, userIds = []) {
	const id = String(groupId);
	const done = new Set();
	const drop = async (user) => {
		if (done.has(user.id) || !user.group_ids || !(id in user.group_ids)) return;
		done.add(user.id);
		const { [id]: _gone, ...rest } = user.group_ids;
		await zammad(cfg, `users/${user.id}`, { method: 'PUT', body: { group_ids: rest } });
	};
	// The group names its members; the user list is a fallback for older Zammad versions.
	for (const userId of userIds) await drop(await zammad(cfg, `users/${userId}`));
	for (let page = 1; page <= 50; page += 1) {
		const users = await zammad(cfg, `users?per_page=100&page=${page}`);
		if (!Array.isArray(users) || !users.length) break;
		for (const user of users) await drop(user);
		if (users.length < 100) break;
	}
}
