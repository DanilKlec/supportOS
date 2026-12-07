// SupportOS teams are the source of truth for Zammad groups: every team has a
// group, and a team's members are agents of that group. Groups that no team
// owns, and people Zammad knows but SupportOS does not, are left alone.
import { allRows, db } from '../supabase-rest.js';
import { upsert, zammad } from './client.js';
import { directory, ensureUsers, syncDirectory } from './sync.js';

const groupName = (name) => String(name ?? '').replaceAll('::', ':').trim().slice(0, 150);
const key = (name) => groupName(name).toLowerCase();

/**
 * What to change so that every team has a Zammad group under its name.
 * A group already linked to a team keeps the link (and its own name); an
 * unlinked group with the team's name is taken over instead of creating a twin.
 */
export function planGroups({ teams, links, groups }) {
	const linkedTeam = new Map(links.filter((link) => link.team_id).map((link) => [link.id, link.team_id]));
	const taken = new Set(linkedTeam.keys());
	const plan = { create: [], link: [] };
	for (const team of teams) {
		const name = groupName(team.name);
		if (!name) continue;
		if (groups.some((group) => linkedTeam.get(group.id) === team.id)) continue;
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
	const result = { groupsCreated: 0, groupsLinked: 0, agentsCreated: 0, agentsUpdated: 0, problems: [] };
	const [teams, links, dir] = await Promise.all([
		db(env, 'supportos_teams?select=id,name&order=name'),
		db(env, 'supportos_zammad_groups?select=id,name,team_id'),
		directory(cfg, { fresh: true }),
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
	if (result.groupsCreated || result.agentsCreated || result.agentsUpdated) await syncDirectory(env, cfg);
	return result;
}
