import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { addGroup, removeGroup } from './teams.js';

const env = { SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test-only' };
const cfg = { connected: true, baseUrl: 'https://tickets.invalid', token: 't' };

beforeEach(() => { for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function world({ groups, refuse = false, users = [] }) {
	const calls = [];
	vi.stubGlobal('fetch', vi.fn(async (input, options = {}) => {
		const url = new URL(input);
		const method = options.method ?? 'GET';
		calls.push(`${method} ${url.hostname === 'tickets.invalid' ? url.pathname.replace('/api/v1/', 'zammad ') : url.pathname.split('/').at(-1)}`);
		if (url.hostname === 'tickets.invalid') {
			if (method === 'DELETE' && refuse) return Response.json({ error_human: 'has references' }, { status: 422 });
			if (method === 'GET' && url.pathname.startsWith('/api/v1/groups/')) return Response.json({ id: 5, active: false, user_ids: users.filter((user) => user.group_ids['5']).map((user) => user.id) });
			if (method === 'GET' && url.pathname.startsWith('/api/v1/users/')) return Response.json(users.find((user) => `/api/v1/users/${user.id}` === url.pathname));
			if (method === 'GET' && url.pathname === '/api/v1/users') return Response.json(url.searchParams.get('page') === '1' ? users : []);
			if (method === 'PUT' && url.pathname.startsWith('/api/v1/users/')) calls.push(`body ${options.body}`);
			if (method === 'POST') return Response.json({ id: 9, name: JSON.parse(options.body).name });
			return Response.json({});
		}
		const table = url.pathname.split('/').at(-1);
		if (table === 'supportos_zammad_groups' && method === 'GET') {
			const id = url.searchParams.get('id');
			return Response.json(id ? groups.filter((group) => `eq.${group.id}` === id) : groups);
		}
		if (table === 'supportos_teams') return Response.json([{ name: 'VIP' }]);
		return method === 'DELETE' || method === 'PATCH' ? new Response(null, { status: 204 }) : Response.json([]);
	}));
	return calls;
}

test('a group no team owns is deleted in Zammad and here, after its access is taken away', async () => {
	const users = [{ id: 3, group_ids: { 1: ['full'], 5: ['full'] } }, { id: 4, group_ids: { 1: ['full'] } }];
	const calls = world({ groups: [{ id: 5, name: 'Финансы', team_id: null }], users });
	expect(await removeGroup(env, cfg, 5)).toEqual({ deleted: true });
	expect(calls).toContain('DELETE zammad groups/5');
	expect(calls).toContain('DELETE supportos_zammad_groups');
	expect(calls.filter((call) => call.startsWith('PUT zammad users'))).toEqual(['PUT zammad users/3']);
	expect(calls).toContain('body {"group_ids":{"1":["full"]}}');
	expect(calls.indexOf('PUT zammad users/3')).toBeLessThan(calls.indexOf('DELETE zammad groups/5'));
	// A switched-off group is switched on first, so users' group lists show it.
	expect(calls.indexOf('PUT zammad groups/5')).toBeLessThan(calls.indexOf('PUT zammad users/3'));
});

test('a group with tickets is switched off instead', async () => {
	const calls = world({ groups: [{ id: 5, name: 'Финансы', team_id: null }], refuse: true });
	expect(await removeGroup(env, cfg, 5)).toEqual({ deleted: false, reason: 'has references' });
	expect(calls).toContain('PUT zammad groups/5');
	expect(calls).toContain('PATCH supportos_zammad_groups');
});

test('a team group goes only with its team', async () => {
	const calls = world({ groups: [{ id: 1, name: 'VIP', team_id: 'vip' }] });
	await expect(removeGroup(env, cfg, 1)).rejects.toMatchObject({ status: 409 });
	expect(calls.some((call) => call.includes('zammad groups'))).toBe(false);
});

test('a new group is created once per name', async () => {
	world({ groups: [{ id: 5, name: 'Финансы' }] });
	await expect(addGroup(env, cfg, { name: ' финансы ' })).rejects.toMatchObject({ status: 409 });
	const calls = world({ groups: [] });
	expect(await addGroup(env, cfg, { name: 'Партнёры' })).toEqual({ id: 9, name: 'Партнёры' });
	expect(calls).toContain('POST zammad groups');
});
