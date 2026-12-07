import { afterEach, expect, test, vi } from 'vitest';
import handler from './index.js';

const identities = vi.hoisted(() => ({ actor: undefined }));
vi.mock('../_auth.js', () => ({ requireUser: async () => identities.actor }));
const agent = '50000000-0000-4000-8000-000000000001';
const vipManager = '50000000-0000-4000-8000-000000000002';
const ticketId = '50000000-0000-4000-8000-0000000000aa';
const env = { SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test-only' };

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function call(method, action, body, query = '') {
	const res = { setHeader() {}, end(text) { this.body = JSON.parse(text); } };
	await handler({ method, url: `/api/tickets?action=${action}${query}`, body, headers: {} }, res);
	return { status: res.statusCode, body: res.body };
}

function storage({ teams = [], ticket } = {}) {
	const writes = [];
	vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
		const parsed = new URL(url);
		const table = parsed.pathname.split('/').at(-1);
		if (options.method && options.method !== 'GET') writes.push({ table, method: options.method, body: options.body ? JSON.parse(options.body) : undefined });
		if (table === 'supportos_team_membership') return Response.json(teams.map((team_id) => ({ team_id })));
		if (table === 'supportos_tickets' && options.method === 'POST') {
			const row = JSON.parse(options.body);
			return Response.json([{ id: ticketId, number: 12, status: 'new', ...row, author: { id: agent, display_name: 'Агент' } }]);
		}
		if (table === 'supportos_tickets' && options.method === 'PATCH') return Response.json([{ ...ticket, ...JSON.parse(options.body) }]);
		if (table === 'supportos_tickets') return Response.json(ticket ? [ticket] : []);
		if (table === 'supportos_ticket_events') return Response.json(options.method === 'POST' ? null : []);
		if (table === 'supportos_ticket_attachments') return Response.json([]);
		if (['supportos_ticket_types', 'supportos_ticket_macros'].includes(table)) return Response.json([]);
		throw new Error(`Unexpected request ${table}`);
	}));
	return writes;
}

test('an agent creates an account-closure ticket for the VIP team from a chat', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: agent, access: { status: 'active', permissions: ['work'] } };
	const writes = storage();
	const created = await call('POST', 'create', {
		type: 'account_closure', title: 'Игрок просит закрыть аккаунт', fields: { reason: 'Не устраивает сервис' },
		player: { login: 'Player1', email: 'PLAYER@Example.test' }, sourceKind: 'chat', source: { conversationId: 77 },
	});
	expect(created.status).toBe(201);
	expect(created.body.ticket).toMatchObject({ number: 12, teamId: 'vip', priority: 'high', player: { login: 'Player1', email: 'player@example.test' }, source: { conversationId: 77 } });
	expect(writes.map(({ table }) => table)).toEqual(['supportos_tickets', 'supportos_ticket_events']);
	expect(writes[0].body).toMatchObject({ type: 'account_closure', team_id: 'vip', author_id: agent, source_kind: 'chat' });
	expect((await call('POST', 'create', { type: 'account_closure', title: 'x', player: { login: 'P' }, fields: {} })).status).toBe(400);
	expect((await call('POST', 'create', { type: 'account_closure', title: 'x', player: {}, fields: { reason: 'Другое' } })).status).toBe(400);
	expect((await call('POST', 'create', { type: 'unknown', title: 'x', player: { login: 'P' } })).status).toBe(400);
});

test('only the receiving team changes a ticket; the author can read and comment', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	const ticket = { id: ticketId, number: 12, type: 'account_closure', team_id: 'vip', status: 'need_info', priority: 'high', title: 'T',
		player: {}, fields: {}, source: {}, source_kind: 'chat', author: { id: agent }, assignee: null };
	identities.actor = { id: agent, access: { status: 'active', permissions: ['work'] } };
	let writes = storage({ ticket });
	expect((await call('POST', 'update', { id: ticketId, status: 'resolved' })).status).toBe(403);
	expect((await call('GET', 'get', undefined, `&id=${ticketId}`)).body).toMatchObject({ canWork: false, ticket: { number: 12 } });
	expect((await call('POST', 'comment', { id: ticketId, body: 'Игрок прислал документы' })).status).toBe(200);
	// The author's answer returns a "need info" ticket to the team.
	expect(writes.find(({ method }) => method === 'PATCH').body).toMatchObject({ status: 'in_progress' });

	identities.actor = { id: vipManager, access: { status: 'active', permissions: ['work'] } };
	writes = storage({ teams: ['vip'], ticket: { ...ticket, status: 'new' } });
	const taken = await call('POST', 'update', { id: ticketId, assignee: 'me' });
	expect(taken.status).toBe(200);
	expect(writes.find(({ method }) => method === 'PATCH').body).toMatchObject({ assignee_id: vipManager, status: 'in_progress' });

	identities.actor = { id: agent, access: { status: 'active', permissions: ['work'] } };
	storage({ teams: [], ticket: { ...ticket, author: { id: vipManager } } });
	expect((await call('GET', 'get', undefined, `&id=${ticketId}`)).status).toBe(403);
	expect((await call('GET', 'list', undefined, '&scope=team&team=vip')).status).toBe(403);
	expect((await call('POST', 'team-add', { team: 'vip', email: 'a@example.test' })).status).toBe(403);
});

test('the ticket feed tells each person only about events meant for them', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: agent, access: { status: 'active', permissions: ['work'] } };
	const other = '50000000-0000-4000-8000-000000000003';
	const ticket = (extra) => ({ id: ticketId, number: 12, title: 'Закрыть аккаунт', team_id: 'vip', author_id: agent, assignee_id: vipManager, ...extra });
	const requests = [];
	vi.stubGlobal('fetch', vi.fn(async (url) => {
		const parsed = new URL(url);
		const table = parsed.pathname.split('/').at(-1);
		requests.push(parsed);
		if (table === 'supportos_team_membership') return Response.json([]);
		if (table === 'supportos_ticket_events' && !parsed.searchParams.has('id')) return Response.json([{ id: 40 }]);
		if (table === 'supportos_ticket_events') return Response.json([
			{ id: 41, kind: 'comment', data: {}, created_at: '2026-12-04T10:00:00Z', actor: { id: vipManager, display_name: 'Мария' }, ticket: ticket() },
			{ id: 42, kind: 'status', data: { from: 'in_progress', to: 'need_info' }, created_at: '2026-12-04T10:01:00Z', actor: null, ticket: ticket() },
			{ id: 43, kind: 'priority', data: { to: 'urgent' }, created_at: '2026-12-04T10:02:00Z', actor: null, ticket: ticket() },
			{ id: 44, kind: 'created', data: {}, created_at: '2026-12-04T10:03:00Z', actor: null, ticket: ticket({ id: other, author_id: other, assignee_id: null }) },
			{ id: 45, kind: 'assignee', data: { to: agent }, created_at: '2026-12-04T10:04:00Z', actor: null, ticket: ticket({ assignee_id: agent }) },
		]);
		if (['supportos_ticket_types', 'supportos_ticket_macros'].includes(table)) return Response.json([]);
		throw new Error(`Unexpected request ${table}`);
	}));
	const start = await call('GET', 'feed');
	expect(start.body).toEqual({ cursor: 40, events: [] });
	const next = await call('GET', 'feed', undefined, '&after=40');
	expect(next.status).toBe(200);
	expect(next.body.cursor).toBe(45);
	expect(next.body.events.map(({ id, title }) => [id, title])).toEqual([
		[41, 'Мария ответил(а) в тикете T-12'],
		[42, 'Тикет T-12: Нужна информация'],
		[45, 'Вам назначен тикет T-12'],
	]);
	const query = requests.at(-1).searchParams;
	expect(query.get('actor_id')).toBe(`neq.${agent}`);
	expect(query.get('ticket.or')).toBe(`(author_id.eq.${agent},assignee_id.eq.${agent})`);
	expect((await call('GET', 'feed', undefined, '&after=-1')).status).toBe(400);
});

test('only someone with "tickets.delete" deletes a ticket, its rows go through the database function and its files are removed', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	const calls = [];
	const stub = (removed) => vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
		const parsed = new URL(url);
		const table = parsed.pathname.split('/').at(-1);
		calls.push({ path: parsed.pathname, method: options.method ?? 'GET', body: options.body });
		if (table === 'supportos_team_membership') return Response.json([]);
		if (table === 'supportos_delete_ticket') return new Response(JSON.stringify(removed), { headers: { 'Content-Type': 'application/json' } });
		if (parsed.pathname.includes('/storage/')) return Response.json([]);
		throw new Error(`Unexpected request ${parsed.pathname}`);
	}));

	// A team lead who manages every queue still cannot delete.
	identities.actor = { id: vipManager, access: { status: 'active', permissions: ['work', 'tickets.use', 'tickets.manage'] } };
	stub(null);
	expect((await call('POST', 'delete', { id: ticketId })).status).toBe(403);
	expect(calls.some(({ path }) => path.endsWith('supportos_delete_ticket'))).toBe(false);
	expect((await call('GET', 'delete', undefined, `&id=${ticketId}`)).status).toBe(405);

	identities.actor = { id: agent, access: { status: 'active', permissions: ['work', 'tickets.use', 'tickets.manage', 'tickets.delete'] } };
	calls.length = 0;
	stub({ number: 12, paths: [`${ticketId}/50000000-0000-4000-8000-0000000000bb`] });
	const deleted = await call('POST', 'delete', { id: ticketId });
	expect(deleted).toEqual({ status: 200, body: { ok: true, number: 12 } });
	const rpc = calls.find(({ path }) => path.endsWith('supportos_delete_ticket'));
	expect(JSON.parse(rpc.body)).toEqual({ p_actor: agent, p_ticket: ticketId });
	expect(calls.some(({ path, method }) => path.includes('/storage/') && method === 'DELETE')).toBe(true);

	stub(null);
	expect((await call('POST', 'delete', { id: ticketId })).status).toBe(404);
	expect((await call('POST', 'delete', { id: 'nope' })).status).toBe(400);
});
