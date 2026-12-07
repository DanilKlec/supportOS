import { afterEach, expect, test, vi } from 'vitest';
import handler, { applySla, decodeAttachment, searchFilter, teamReport } from './index.js';
import { ticketSlaDeadlines, ticketSlaState } from '../../shared/ticket-types.js';

const identities = vi.hoisted(() => ({ actor: undefined }));
vi.mock('../_auth.js', () => ({ requireUser: async () => identities.actor }));
const agent = '50000000-0000-4000-8000-000000000001';
const vipManager = '50000000-0000-4000-8000-000000000002';
const ticketId = '50000000-0000-4000-8000-0000000000aa';
const fileId = '50000000-0000-4000-8000-0000000000bb';
const env = { SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test-only' };
const minute = 60_000;
const created = '2026-12-05T10:00:00.000Z';
const at = (minutes) => Date.parse(created) + minutes * minute;

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

test('deadlines follow the priority and the reaction clock comes first', () => {
	expect(ticketSlaDeadlines('urgent', created)).toEqual({ responseDueAt: '2026-12-05T10:15:00.000Z', resolveDueAt: '2026-12-05T12:00:00.000Z' });
	const ticket = { status: 'new', priority: 'urgent', firstResponseAt: null, ...ticketSlaDeadlines('urgent', created), slaPausedAt: null };
	expect(ticketSlaState(ticket, at(5))).toMatchObject({ kind: 'response', level: 'ok' });
	expect(ticketSlaState(ticket, at(12))).toMatchObject({ kind: 'response', level: 'warning' });
	expect(ticketSlaState(ticket, at(20))).toMatchObject({ kind: 'response', level: 'breached', leftMs: -5 * minute });
	expect(ticketSlaState({ ...ticket, firstResponseAt: created }, at(20))).toMatchObject({ kind: 'resolve', level: 'ok' });
	expect(ticketSlaState({ ...ticket, slaPausedAt: created }, at(500))).toMatchObject({ kind: 'paused', level: 'paused' });
	expect(ticketSlaState({ ...ticket, status: 'resolved' }, at(500))).toBeNull();
});

test('the team reacts once, need_info pauses the resolution clock and a new priority keeps the pause', () => {
	const row = { status: 'new', priority: 'normal', created_at: created, first_response_at: null, sla_paused_at: null,
		response_due_at: '2026-12-05T14:00:00.000Z', resolve_due_at: '2026-12-06T10:00:00.000Z' };
	// The author writing in their own ticket is not a reaction.
	expect(applySla(row, {}, false, at(10))).toEqual({});
	const paused = applySla(row, { status: 'need_info' }, true, at(30));
	expect(paused).toMatchObject({ first_response_at: new Date(at(30)).toISOString(), sla_paused_at: new Date(at(30)).toISOString() });
	// The author answers two hours later: the resolve deadline moves by those two hours.
	const resumed = applySla({ ...row, status: 'need_info', first_response_at: paused.first_response_at, sla_paused_at: paused.sla_paused_at },
		{ status: 'in_progress' }, false, at(150));
	expect(resumed).toEqual({ status: 'in_progress', sla_paused_at: null, resolve_due_at: '2026-12-06T12:00:00.000Z' });
	// Raised to urgent later: new deadlines from creation, the two paused hours kept.
	const raised = applySla({ ...row, first_response_at: created, resolve_due_at: '2026-12-06T12:00:00.000Z' }, { priority: 'urgent' }, true, at(200));
	expect(raised).toEqual({ priority: 'urgent', response_due_at: '2026-12-05T10:15:00.000Z', resolve_due_at: '2026-12-05T14:00:00.000Z' });
});

test('attachments must be a known, harmless type whose bytes match the name', () => {
	const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64');
	expect(decodeAttachment('../../Скрин 1.PNG', png)).toMatchObject({ name: '.._.._Скрин 1.PNG', mime: 'image/png', inline: true });
	expect(decodeAttachment('выписка.csv', Buffer.from('a;b\n1;2').toString('base64'))).toMatchObject({ mime: 'text/csv', inline: false });
	expect(() => decodeAttachment('page.html', Buffer.from('<script>').toString('base64'))).toThrow(/тип файла/);
	expect(() => decodeAttachment('logo.svg', Buffer.from('<svg/>').toString('base64'))).toThrow(/тип файла/);
	expect(() => decodeAttachment('fake.pdf', png)).toThrow(/не совпадает/);
	expect(() => decodeAttachment('a.txt', Buffer.from([0x41, 0, 0x42]).toString('base64'))).toThrow(/не совпадает/);
	expect(() => decodeAttachment('a.png', 'not base64!')).toThrow(/прочитать/);
	expect(() => decodeAttachment('big.png', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(2.5 * 1024 * 1024)]).toString('base64'))).toThrow(/2,5 МБ/);
});

async function call(method, action, body, query = '') {
	const res = { setHeader() {}, end(text) { this.body = JSON.parse(text); } };
	await handler({ method, url: `/api/tickets?action=${action}${query}`, body, headers: {} }, res);
	return { status: res.statusCode, body: res.body };
}

function backend({ teams = [], ticket, files = [], tickets, requests = [] }) {
	const writes = [];
	vi.stubGlobal('fetch', vi.fn(async (input, options = {}) => {
		const parsed = new URL(typeof input === 'string' ? input : input.url);
		const method = options.method ?? 'GET';
		if (parsed.pathname.startsWith('/storage/v1/object/sign/')) {
			writes.push({ storage: 'sign', path: parsed.pathname, body: JSON.parse(options.body) });
			return Response.json({ signedURL: `/object/sign/ticket-attachments/x?token=t` });
		}
		if (parsed.pathname.startsWith('/storage/v1/')) {
			writes.push({ storage: method, path: parsed.pathname });
			return Response.json({ Key: 'ticket-attachments/x', Id: 'x' });
		}
		const table = parsed.pathname.split('/').at(-1);
		requests.push(parsed);
		if (tickets && table === 'supportos_tickets' && method === 'GET') {
			const id = parsed.searchParams.get('id')?.slice(3);
			const number = parsed.searchParams.get('number')?.slice(3);
			return Response.json(tickets.filter((row) => (!id || row.id === id) && (!number || String(row.number) === number)));
		}
		if (method !== 'GET') writes.push({ table, method, body: options.body ? JSON.parse(options.body) : undefined });
		if (table === 'supportos_team_membership') return Response.json(teams.map((team_id) => ({ team_id })));
		if (table === 'supportos_teams') return Response.json(['vip', 'finance', 'risk', 'tech'].includes(parsed.searchParams.get('id')?.slice(3)) ? [{ id: 'x' }] : []);
		if (table === 'supportos_ticket_attachments') return Response.json(method === 'GET' ? files : null);
		if (table === 'supportos_tickets' && method === 'PATCH') return Response.json([{ ...ticket, ...JSON.parse(options.body) }]);
		if (table === 'supportos_tickets' && method === 'POST') return Response.json([{ id: ticketId, number: 12, status: 'new', ...JSON.parse(options.body) }]);
		if (table === 'supportos_tickets') return Response.json(ticket ? [ticket] : []);
		if (table === 'supportos_ticket_events') return Response.json(method === 'POST' ? null : []);
		if (['supportos_ticket_types', 'supportos_ticket_macros'].includes(table)) return Response.json([]);
		throw new Error(`Unexpected request ${parsed.pathname}`);
	}));
	return writes;
}

const baseTicket = { id: ticketId, number: 12, type: 'payment', team_id: 'finance', status: 'new', priority: 'high', title: 'T',
	player: {}, fields: {}, source: {}, source_kind: 'manual', author: { id: agent }, assignee: null, created_at: created,
	first_response_at: null, response_due_at: '2026-12-05T11:00:00.000Z', resolve_due_at: '2026-12-05T18:00:00.000Z', sla_paused_at: null };

test('a new ticket gets its SLA deadlines from the priority', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: agent, access: { status: 'active', permissions: ['work'] } };
	const writes = backend({});
	const result = await call('POST', 'create', { type: 'payment', title: 'Вывод завис', player: { login: 'P1' }, fields: {} });
	expect(result.status).toBe(201);
	const insert = writes.find(({ table, method }) => table === 'supportos_tickets' && method === 'POST').body;
	expect(Date.parse(insert.response_due_at) - Date.parse(insert.created_at)).toBe(60 * minute);
	expect(Date.parse(insert.resolve_due_at) - Date.parse(insert.created_at)).toBe(480 * minute);
	expect(result.body.ticket).toMatchObject({ firstResponseAt: null, responseDueAt: insert.response_due_at });
});

test('the author attaches a screenshot and the team opens it through a short signed link', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: agent, access: { status: 'active', permissions: ['work'], display_name: 'Агент' } };
	let writes = backend({ ticket: baseTicket });
	const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 9]).toString('base64');
	const attached = await call('POST', 'attach', { id: ticketId, name: 'чек.png', data: png });
	expect(attached.status).toBe(201);
	expect(attached.body.attachment).toMatchObject({ name: 'чек.png', mime: 'image/png', size: 6, uploadedBy: { id: agent, name: 'Агент' } });
	expect(writes.find(({ storage }) => storage === 'POST').path).toMatch(new RegExp(`^/storage/v1/object/ticket-attachments/${ticketId}/[0-9a-f-]{36}$`));
	expect(writes.find(({ table }) => table === 'supportos_ticket_attachments').body).toMatchObject({ ticket_id: ticketId, size: 6, uploaded_by: agent });
	expect(writes.find(({ table }) => table === 'supportos_ticket_events').body).toMatchObject({ kind: 'attachment', body: 'чек.png' });
	// The author's own file doesn't count as the team's reaction.
	expect(writes.find(({ method }) => method === 'PATCH').body).not.toHaveProperty('first_response_at');

	// Someone outside the team and not involved can neither attach nor open.
	identities.actor = { id: '50000000-0000-4000-8000-000000000009', access: { status: 'active', permissions: ['work'] } };
	const stored = { id: fileId, ticket_id: ticketId, name: 'выписка.pdf', mime: 'application/pdf', path: `${ticketId}/${fileId}` };
	backend({ ticket: baseTicket, files: [stored] });
	expect((await call('POST', 'attach', { id: ticketId, name: 'x.png', data: png })).status).toBe(403);
	expect((await call('GET', 'attachment', undefined, `&id=${fileId}`)).status).toBe(403);

	identities.actor = { id: vipManager, access: { status: 'active', permissions: ['work'] } };
	writes = backend({ teams: ['finance'], ticket: baseTicket, files: [stored] });
	const link = await call('GET', 'attachment', undefined, `&id=${fileId}`);
	expect(link.status).toBe(200);
	expect(link.body.url).toContain('/storage/v1/object/sign/ticket-attachments/');
	// A PDF downloads under its own name instead of opening on the storage domain.
	expect(link.body.url).toContain('download=');
	expect(writes.find(({ storage }) => storage === 'sign').body).toEqual({ expiresIn: 120 });
});

test('a team member taking the ticket stops the reaction clock', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: vipManager, access: { status: 'active', permissions: ['work'] } };
	const writes = backend({ teams: ['finance'], ticket: baseTicket });
	expect((await call('POST', 'update', { id: ticketId, assignee: 'me' })).status).toBe(200);
	expect(writes.find(({ method }) => method === 'PATCH').body).toMatchObject({ assignee_id: vipManager, first_response_at: expect.any(String) });
});

test('the author can hand a new ticket to one person on the receiving team', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: agent, access: { status: 'active', permissions: ['work'] } };
	let writes = backend({ teams: ['finance'] });
	const created = await call('POST', 'create', { type: 'payment', title: 'Вывод завис', player: { login: 'P1' }, fields: {}, assignee: vipManager });
	expect(created.status).toBe(201);
	expect(writes.find(({ table, method }) => table === 'supportos_tickets' && method === 'POST').body).toMatchObject({ assignee_id: vipManager, team_id: 'finance' });
	// The assignee hears about it through the usual "assigned to you" event.
	expect(writes.filter(({ table }) => table === 'supportos_ticket_events').map(({ body }) => [body.kind, body.data]))
		.toEqual([['created', {}], ['assignee', { from: null, to: vipManager }]]);

	writes = backend({ teams: [] });
	expect((await call('POST', 'create', { type: 'payment', title: 'x', player: { login: 'P1' }, fields: {}, assignee: vipManager })).status).toBe(409);
	expect((await call('POST', 'create', { type: 'payment', title: 'x', player: { login: 'P1' }, fields: {}, assignee: 'boss' })).status).toBe(400);
	expect(writes.some(({ table }) => table === 'supportos_tickets')).toBe(false);
});

test('the author can send a ticket to another team than its type suggests', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: agent, access: { status: 'active', permissions: ['work'] } };
	let writes = backend({ teams: ['risk'] });
	const created = await call('POST', 'create', { type: 'payment', team: 'risk', title: 'Проверить платёж', player: { login: 'P1' }, fields: {}, assignee: vipManager });
	expect(created.status).toBe(201);
	expect(writes.find(({ table, method }) => table === 'supportos_tickets' && method === 'POST').body).toMatchObject({ team_id: 'risk', assignee_id: vipManager });
	writes = backend({});
	expect((await call('POST', 'create', { type: 'payment', team: 'nobody', title: 'x', player: { login: 'P1' }, fields: {} })).status).toBe(400);
	expect((await call('POST', 'create', { type: 'payment', team: 'Bad Team!', title: 'x', player: { login: 'P1' }, fields: {} })).status).toBe(400);
	expect(writes.some(({ table }) => table === 'supportos_tickets')).toBe(false);
});

test('search finds a ticket by number or by every word in its text and player', () => {
	expect(searchFilter('T-12')).toEqual({ number: 'eq.12' });
	expect(searchFilter(' 12 ')).toEqual({ number: 'eq.12' });
	expect(searchFilter('')).toBeNull();
	expect(searchFilter('(),*')).toBeNull();
	const { and } = searchFilter('ivan77 вывод');
	expect(and).toBe('(or(title.ilike.*ivan77*,details.ilike.*ivan77*,player->>login.ilike.*ivan77*,player->>email.ilike.*ivan77*,player->>name.ilike.*ivan77*),'
		+ 'or(title.ilike.*вывод*,details.ilike.*вывод*,player->>login.ilike.*вывод*,player->>email.ilike.*вывод*,player->>name.ilike.*вывод*))');
	// Filter syntax typed into the box can't reach PostgREST.
	expect(searchFilter('a),status.eq.closed,or(b').and).not.toMatch(/status\.eq/);
});

test('the list passes the search to the database within the person\'s own queues', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: vipManager, access: { status: 'active', permissions: ['work'] } };
	const requests = [];
	backend({ teams: ['finance'], tickets: [], requests });
	expect((await call('GET', 'list', undefined, '&scope=team&state=all&q=T-7')).status).toBe(200);
	const query = requests.at(-1).searchParams;
	expect(query.get('number')).toBe('eq.7');
	expect(query.get('team_id')).toBe('in.(finance)');
});

test('the team closes a duplicate and its request moves to the main ticket', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: vipManager, access: { status: 'active', permissions: ['work'] } };
	const main = { ...baseTicket, id: '50000000-0000-4000-8000-0000000000cc', number: 7, status: 'in_progress' };
	const duplicate = { ...baseTicket, details: 'Игрок написал повторно' };
	let writes = backend({ teams: ['finance'], tickets: [duplicate, main] });
	const merged = await call('POST', 'merge', { id: ticketId, into: 'T-7' });
	expect(merged.status).toBe(200);
	expect(merged.body.into).toEqual({ id: main.id, number: 7 });
	expect(writes.find(({ table, method }) => table === 'supportos_tickets' && method === 'PATCH').body)
		.toMatchObject({ status: 'closed', resolution: 'Дубликат T-7', resolved_at: expect.any(String) });
	const events = writes.filter(({ table }) => table === 'supportos_ticket_events').map(({ body }) => [body.ticket_id, body.kind, body.body]);
	expect(events).toContainEqual([ticketId, 'comment', 'Объединён с T-7']);
	expect(events).toContainEqual([main.id, 'comment', 'Присоединён дубликат T-12: T\n\nИгрок написал повторно']);

	writes = backend({ teams: ['finance'], tickets: [duplicate, main] });
	expect((await call('POST', 'merge', { id: ticketId, into: '12' })).status).toBe(400);
	expect((await call('POST', 'merge', { id: ticketId, into: 'T-99' })).status).toBe(404);
	expect((await call('POST', 'merge', { id: ticketId, into: 'abc' })).status).toBe(400);
	// Only the handling team merges.
	identities.actor = { id: agent, access: { status: 'active', permissions: ['work'] } };
	backend({ teams: [], tickets: [duplicate, main] });
	expect((await call('POST', 'merge', { id: ticketId, into: 'T-7' })).status).toBe(403);
});

test('the report counts load, SLA hits and the median reaction per team', async () => {
	const now = at(24 * 60);
	const row = (extra) => ({ status: 'resolved', created_at: created, response_due_at: new Date(at(60)).toISOString(),
		resolve_due_at: new Date(at(480)).toISOString(), first_response_at: new Date(at(30)).toISOString(), resolved_at: new Date(at(300)).toISOString(), sla_paused_at: null, ...extra });
	expect(teamReport([
		row(),
		row({ first_response_at: new Date(at(90)).toISOString(), resolved_at: new Date(at(600)).toISOString() }),
		row({ status: 'new', first_response_at: null, resolved_at: null }),
		row({ status: 'need_info', resolved_at: null, sla_paused_at: new Date(at(100)).toISOString() }),
	], now)).toEqual({ created: 4, open: 2, overdue: 1, resolved: 2, resolvedOnTime: 50, reactionOnTime: 67, medianReactionMinutes: 30 });
	expect(teamReport([], now)).toMatchObject({ created: 0, resolvedOnTime: null, medianReactionMinutes: null });

	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: agent, access: { status: 'active', permissions: ['work'] } };
	backend({ teams: [], tickets: [] });
	expect((await call('GET', 'report')).status).toBe(403);
});
