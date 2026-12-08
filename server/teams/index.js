import { requireUser } from '../_auth.js';
import { config, db } from '../supabase-rest.js';
import { chatTeamsForDirectory, deleteChatTeam, pushTeamToChat } from '../chatwoot/index.js';
import { loadCatalog } from '../tickets/catalog.js';
import { retireTeamGroups, syncTeamsNow } from '../zammad/teams.js';
import {
	activeUserId, addTeamMember, assertTeamDeletable, checkedTeamId, deleteTeam, importChatTeams, listTeams, loadTeam, removeTeamMember,
	saveTeam, teamEmails,
} from './store.js';

const postActions = new Set(['save', 'member', 'delete']);

async function staffEmails(env) {
	return (await db(env, 'supportos_users?select=email')).map(({ email }) => email?.trim().toLowerCase()).filter(Boolean);
}

/** Puts one team's people into its chat team. A chat failure never undoes the saved team. */
export async function syncTeamToChat(env, teamId, staff) {
	try {
		const team = await loadTeam(env, teamId);
		// A team switched off for chats keeps no chat team.
		if (!team.in_chats) {
			if (team.chatwoot_team_id) {
				await deleteChatTeam(env, team.chatwoot_team_id);
				await db(env, `supportos_teams?id=eq.${team.id}`, { chatwoot_team_id: null }, 'PATCH');
			}
			return { ok: true, missing: [] };
		}
		const result = await pushTeamToChat(env, team, await teamEmails(env, team.id), staff ?? await staffEmails(env));
		if (result.chatwootTeamId && Number(team.chatwoot_team_id) !== result.chatwootTeamId)
			await db(env, `supportos_teams?id=eq.${team.id}`, { chatwoot_team_id: result.chatwootTeamId }, 'PATCH');
		return { ok: true, missing: result.missing };
	} catch (error) {
		console.warn('team chat sync failed', teamId, error?.status ?? '', error?.message ?? error);
		return { ok: false, error: error?.status && error.status < 500 ? error.message : 'Не удалось обновить команду в чатах.' };
	}
}

/**
 * Directory with chats brought in line: chat teams that are not in the
 * directory yet join it, and chat teams whose people differ are updated.
 */
async function directory(env) {
	let chat = { connected: false, error: '' };
	const missing = {};
	try {
		const state = await chatTeamsForDirectory();
		if (state) {
			chat = { connected: true, error: '' };
			const teams = await db(env, 'supportos_teams?select=id,name,chatwoot_team_id');
			await importChatTeams(env, state.teams, teams);
			const staff = await staffEmails(env);
			const staffSet = new Set(staff);
			const agentEmails = new Set(state.agents.map(({ email }) => email));
			const chatById = new Map(state.teams.map((team) => [team.id, team]));
			for (const team of await db(env, 'supportos_teams?select=id,chatwoot_team_id&in_chats=is.true')) {
				const emails = await teamEmails(env, team.id);
				const inChats = emails.filter((email) => agentEmails.has(email));
				const current = chatById.get(Number(team.chatwoot_team_id));
				const now = new Set((current?.emails ?? []).filter((email) => staffSet.has(email)));
				const differs = !current || inChats.length !== now.size || inChats.some((email) => !now.has(email));
				if (differs) {
					const result = await syncTeamToChat(env, team.id, staff);
					if (!result.ok) chat.error = result.error;
				}
				const absent = emails.filter((email) => !agentEmails.has(email));
				if (absent.length) missing[team.id] = absent;
			}
		}
	} catch (error) {
		console.warn('team directory chat sync failed', error?.status ?? '', error?.message ?? error);
		chat = { connected: true, error: 'Чаты сейчас недоступны. Команды сохранятся и попадут в чаты при следующем открытии.' };
	}
	const [teams, roles, people, catalog] = await Promise.all([
		listTeams(env),
		db(env, 'supportos_roles?select=id,name,grants:supportos_role_permissions(permission_id)&order=name'),
		db(env, 'supportos_users?select=id,display_name,email&status=eq.active&order=email'),
		loadCatalog(env),
	]);
	return {
		teams: teams.map((team) => ({
			...team,
			noChatAccount: missing[team.id] ?? [],
			ticketTypes: catalog.types.filter((type) => type.team === team.id && !type.archived).map(({ id, name }) => ({ id, name })),
		})),
		roles: roles.map(({ grants, ...role }) => ({ ...role, chats: (grants ?? []).some(({ permission_id }) => permission_id === 'chats.use') })),
		people,
		chat,
	};
}

export default async function handler(req, res) {
	res.setHeader('Cache-Control', 'private, no-store');
	res.setHeader('Content-Type', 'application/json; charset=utf-8');
	res.setHeader('X-Content-Type-Options', 'nosniff');
	const send = (status, data) => { res.statusCode = status; return res.end(JSON.stringify(data)); };
	try {
		const url = new URL(req.url ?? '/', 'http://localhost');
		const action = url.searchParams.get('action') ?? 'list';
		if (req.method !== (postActions.has(action) ? 'POST' : 'GET')) return send(405, { error: 'Метод не поддерживается.' });
		const user = await requireUser(req, { permission: 'users.manage' });
		const env = config();
		const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body ?? {});
		if (action === 'list') return send(200, await directory(env));
		if (action === 'save') {
			const team = await saveTeam(env, user.id, body);
			const chat = await syncTeamToChat(env, team.id);
			await syncTeamsNow(env);
			return send(200, { team, chat });
		}
		if (action === 'member') {
			const team = checkedTeamId(body.team);
			await loadTeam(env, team);
			if (body.remove === true) await removeTeamMember(env, team, body.userId);
			else await addTeamMember(env, user.id, team, await activeUserId(env, body));
			const chat = await syncTeamToChat(env, team);
			await syncTeamsNow(env);
			return send(200, { chat });
		}
		if (action === 'delete') {
			const team = await loadTeam(env, body.id);
			const heir = body.moveTo == null || body.moveTo === '' ? null : checkedTeamId(body.moveTo);
			await assertTeamDeletable(env, team.id, heir);
			// The chat team goes first: if chats refuse, the team stays whole everywhere.
			if (team.chatwoot_team_id) await deleteChatTeam(env, team.chatwoot_team_id);
			await retireTeamGroups(env, team.id);
			await deleteTeam(env, team.id, heir);
			return send(200, { ok: true });
		}
		return send(404, { error: 'Действие не найдено.' });
	} catch (error) {
		if (error instanceof SyntaxError) return send(400, { error: 'Некорректный запрос.' });
		return send(error.status ?? 502, { error: error.status ? error.message : 'Справочник команд временно недоступен.' });
	}
}
