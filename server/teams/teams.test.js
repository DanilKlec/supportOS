import { afterEach, expect, test, vi } from 'vitest';
import handler from './index.js';
import { sameTeamName } from './store.js';

const identities = vi.hoisted(() => ({ actor: undefined }));
vi.mock('../_auth.js', () => ({ requireUser: async () => identities.actor }));
const admin = '60000000-0000-4000-8000-000000000001';
const anna = '60000000-0000-4000-8000-00000000000a';
const boris = '60000000-0000-4000-8000-00000000000b';
const env = {
	SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test-only',
	CHATWOOT_BASE_URL: 'https://chat.example', CHATWOOT_ACCOUNT_ID: '7', CHATWOOT_ACCESS_TOKEN: 'chat-token',
};

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function call(method, action, body) {
	const res = { setHeader() {}, end(text) { this.body = JSON.parse(text); } };
	await handler({ method, url: `/api/teams?action=${action}`, body, headers: {} }, res);
	return { status: res.statusCode, body: res.body };
}

/** In-memory database and chats: a VIP team in SupportOS, "VIP" and a night shift in chats. */
function world({ types = [] } = {}) {
	const users = [
		{ id: anna, display_name: 'Анна', email: 'anna@example.test', status: 'active' },
		{ id: boris, display_name: 'Борис', email: 'boris@example.test', status: 'active' },
	];
	const teams = [{ id: 'vip', name: 'VIP-команда', description: '', role_id: null, chatwoot_team_id: null }];
	const members = [{ team_id: 'vip', user_id: anna }];
	const agents = [{ id: 10, email: 'anna@example.test' }, { id: 11, email: 'boris@example.test' }, { id: 99, email: 'vip-profile@managed.test' }];
	const chat = new Map([[5, { name: 'VIP', members: [11, 99] }], [6, { name: 'Ночная смена', members: [10] }]]);
	const calls = [];
	const eq = (url, key) => url.searchParams.get(key)?.replace(/^eq\./, '');
	vi.stubGlobal('fetch', vi.fn(async (href, options = {}) => {
		const url = new URL(href);
		const method = options.method ?? 'GET';
		const body = options.body ? JSON.parse(options.body) : undefined;
		if (url.hostname === 'chat.example') {
			const path = url.pathname.replace('/api/v1/accounts/7', '');
			if (method !== 'GET') calls.push(`${method} chat${path}`);
			if (path === '/agents') return Response.json(agents);
			if (path === '/teams' && method === 'GET') return Response.json([...chat].map(([id, team]) => ({ id, name: team.name })));
			if (path === '/teams' && method === 'POST') { chat.set(7, { name: body.name, members: [] }); return Response.json({ id: 7, name: body.name }); }
			const [, id, sub] = /^\/teams\/(\d+)(\/team_members)?$/.exec(path) ?? [];
			if (id && sub && method === 'GET') return Response.json(chat.get(Number(id)).members.map((agent) => ({ id: agent })));
			if (id && sub && method === 'PATCH') { chat.get(Number(id)).members = body.user_ids; return Response.json([]); }
			if (id && method === 'PATCH') { chat.get(Number(id)).name = body.name; return Response.json({}); }
			if (id && method === 'DELETE') { chat.delete(Number(id)); return new Response(null, { status: 204 }); }
			throw new Error(`Unexpected chat request ${method} ${path}`);
		}
		const table = url.pathname.split('/').at(-1);
		if (method !== 'GET') calls.push(`${method} ${table}`);
		if (table === 'supportos_teams') {
			if (method === 'POST') { const row = { description: '', role_id: null, chatwoot_team_id: null, ...body }; teams.push(row); return Response.json([row]); }
			const id = eq(url, 'id');
			if (method === 'PATCH') { const row = teams.find((team) => team.id === id); Object.assign(row, body); return Response.json([row]); }
			let rows = id ? teams.filter((team) => team.id === id) : teams;
			if (url.searchParams.get('in_chats') === 'is.true') rows = rows.filter((team) => team.in_chats);
			return Response.json(rows.map((team) => ({ ...team, role: null })));
		}
		if (table === 'supportos_team_members') {
			if (method === 'POST') { for (const row of [body].flat()) members.push(row); return Response.json(null); }
			if (method === 'DELETE') {
				const [team, user] = [eq(url, 'team_id'), eq(url, 'user_id')];
				members.splice(0, members.length, ...members.filter((row) => !(row.team_id === team && row.user_id === user)));
				return new Response(null, { status: 204 });
			}
		}
		if (table === 'supportos_team_membership') {
			const team = eq(url, 'team_id');
			const rows = members.filter((row) => !team || row.team_id === team);
			if (url.searchParams.get('select').startsWith('user:'))
				return Response.json(rows.map((row) => ({ user: users.find((user) => user.id === row.user_id) })));
			return Response.json(rows.map((row) => ({ ...row, source: 'manual' })));
		}
		if (table === 'supportos_users') {
			const filter = url.searchParams.get('email') ?? '';
			if (filter.startsWith('in.')) return Response.json(users.filter((user) => filter.includes(user.email)));
			const id = url.searchParams.get('id') ?? '';
			return Response.json(id ? users.filter((user) => id.includes(user.id)) : users);
		}
		if (table === 'supportos_role_permissions')
			return Response.json(url.searchParams.get('role_id') === 'eq.support' ? [{ role_id: 'support' }] : []);
		if (table === 'supportos_ticket_types' && method === 'GET') return Response.json(types);
		if (['supportos_mailbox_team_access', 'supportos_roles', 'supportos_ticket_types', 'supportos_ticket_macros', 'supportos_chatwoot_source_teams', 'supportos_chatwoot_widget_settings', 'supportos_tickets'].includes(table))
			return Response.json([]);
		throw new Error(`Unexpected request ${method} ${table}`);
	}));
	return { teams, members, chat, calls };
}

test('"VIP" in chats and "VIP-команда" in SupportOS are one team', () => {
	expect(sameTeamName('VIP-команда')).toBe(sameTeamName('VIP'));
	expect(sameTeamName('Финансы')).not.toBe(sameTeamName('Риск'));
});

test('opening the directory brings chat teams in and puts each team\'s people into chats', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: admin, access: { status: 'active', permissions: ['work', 'users.manage'] } };
	const state = world();
	const listed = await call('GET', 'list');
	expect(listed.status).toBe(200);
	// "VIP" from chats joined the VIP team; the night shift became a team of its own.
	expect(state.teams.map(({ name, chatwoot_team_id }) => [name, chatwoot_team_id])).toEqual([['VIP-команда', 5], ['Ночная смена', 6]]);
	expect(listed.body.teams.find(({ id }) => id === 'vip').members.map(({ id }) => id)).toEqual([anna, boris]);
	// Anna joined VIP in chats; the VIP profile account nobody owns in SupportOS stayed.
	expect(state.chat.get(5).members).toEqual([10, 11, 99]);
	expect(state.chat.get(6).members).toEqual([10]);
	expect(listed.body.chat).toEqual({ connected: true, error: '' });
});

test('a new team and its people appear in chats; removing someone takes them out there too', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: admin, access: { status: 'active', permissions: ['work', 'users.manage'] } };
	const state = world();
	const created = await call('POST', 'save', { name: 'Финансы', description: '', roleId: null, inChats: true });
	expect(created.status).toBe(200);
	expect(created.body.chat.ok).toBe(true);
	expect(state.calls).toContain('POST chat/teams');
	const team = state.teams.find(({ name }) => name === 'Финансы');
	expect(team.chatwoot_team_id).toBe(7);
	await call('POST', 'member', { team: team.id, userId: boris });
	expect(state.chat.get(7).members).toEqual([11]);
	await call('POST', 'member', { team: team.id, userId: boris, remove: true });
	expect(state.chat.get(7).members).toEqual([]);
	// Ticket teams stay: a team that gets a ticket type cannot be deleted.
	expect((await call('POST', 'delete', { id: 'vip' })).status).toBe(409);
	// With a heir it goes, and its ticket types and tickets move to the heir first.
	const gone = await call('POST', 'delete', { id: 'vip', moveTo: team.id });
	expect(gone.status).toBe(200);
	expect(state.calls).toContain('PATCH supportos_ticket_types');
	expect(state.calls).toContain('PATCH supportos_tickets');
	expect(state.calls.indexOf('PATCH supportos_ticket_types')).toBeLessThan(state.calls.indexOf('DELETE supportos_teams'));
	expect((await call('POST', 'delete', { id: team.id, moveTo: team.id })).status).toBe(400);
});

test('a team joins chats only when its role allows chats, and leaves them when switched off', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: admin, access: { status: 'active', permissions: ['work', 'users.manage'] } };
	const state = world();
	const roles = [{ id: 'kyc', name: 'KYC' }, { id: 'support', name: 'Support' }];
	const fetch = globalThis.fetch;
	vi.stubGlobal('fetch', vi.fn(async (href, options) => {
		const url = new URL(href);
		if (url.pathname.endsWith('/supportos_roles') && url.searchParams.get('id')) return Response.json(roles.filter(({ id }) => `eq.${id}` === url.searchParams.get('id')));
		return fetch(href, options);
	}));
	// KYC only opens tickets: its team stays out of chats.
	const refused = await call('POST', 'save', { name: 'KYC', description: '', roleId: 'kyc', inChats: true });
	expect(refused.status).toBe(409);
	const quiet = await call('POST', 'save', { name: 'KYC', description: '', roleId: 'kyc', inChats: false });
	expect(quiet.status).toBe(200);
	expect(state.calls).not.toContain('POST chat/teams');
	// Support may use chats: switched on, its chat team appears; switched off, it goes away.
	const team = (await call('POST', 'save', { name: 'Support', description: '', roleId: 'support', inChats: true })).body.team;
	expect(state.teams.find(({ id }) => id === team.id).chatwoot_team_id).toBe(7);
	await call('POST', 'save', { id: team.id, name: 'Support', description: '', roleId: 'support', inChats: false });
	expect(state.chat.has(7)).toBe(false);
	expect(state.teams.find(({ id }) => id === team.id).chatwoot_team_id).toBe(null);
});

test('a team with only archived ticket types is deleted together with them', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: admin, access: { status: 'active', permissions: ['work', 'users.manage'] } };
	const row = { name: 'Тип', priority: 'normal', fields: [], position: 10 };
	const state = world({ types: [
		{ ...row, id: 'technical', team_id: 'vip', archived: true },
		{ ...row, id: 'other', team_id: 'kyc', archived: false },
	] });
	const gone = await call('POST', 'delete', { id: 'vip' });
	expect(gone.status).toBe(200);
	expect(state.calls.indexOf('DELETE supportos_ticket_types')).toBeLessThan(state.calls.indexOf('DELETE supportos_teams'));
});
