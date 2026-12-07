import { afterEach, expect, test, vi } from 'vitest';
import handler from './index.js';

const identities = vi.hoisted(() => ({ actor: undefined }));
const mail = vi.hoisted(() => ({ thread: vi.fn(), attachment: vi.fn(), access: vi.fn() }));
vi.mock('../_auth.js', () => ({ requireUser: async () => identities.actor }));
vi.mock('../mail/index.js', () => ({ ticketMailThread: mail.thread, ticketMailAttachment: mail.attachment }));
vi.mock('../mail/access.js', () => ({ hasMailboxAccess: mail.access }));
vi.mock('../zammad/source-tickets.js', () => ({
	createSourceTicket: async () => ({ id: '7', number: '72007' }),
}));

const agent = '50000000-0000-4000-8000-000000000001';
const vipManager = '50000000-0000-4000-8000-000000000002';
const outsider = '50000000-0000-4000-8000-000000000009';
const ticketId = '50000000-0000-4000-8000-0000000000aa';
const mailboxId = '50000000-0000-4000-8000-0000000000dd';
const env = { SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test-only' };
const ticket = { id: ticketId, number: 12, type: 'account_closure', team_id: 'vip', status: 'new', priority: 'high', title: 'T',
	player: {}, fields: {}, source_kind: 'mail', source: { mailboxId, threadId: 'thread1', subject: 'Закройте аккаунт' },
	author: { id: agent }, assignee: null, created_at: '2026-12-06T10:00:00Z' };

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); mail.thread.mockReset(); mail.attachment.mockReset(); mail.access.mockReset(); });

async function call(method, action, body, query = '') {
	const res = { setHeader() {}, end(text) { this.body = JSON.parse(text); } };
	await handler({ method, url: `/api/tickets?action=${action}${query}`, body, headers: {} }, res);
	return { status: res.statusCode, body: res.body };
}

function backend(teams = []) {
	const writes = [];
	vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
		const table = new URL(url).pathname.split('/').at(-1);
		if (options.method && options.method !== 'GET') writes.push({ table, body: JSON.parse(options.body) });
		if (table === 'supportos_team_membership') return Response.json(teams.map((team_id) => ({ team_id })));
		if (table === 'supportos_tickets' && options.method === 'POST') return Response.json([{ id: ticketId, number: 13, status: 'new', ...JSON.parse(options.body) }]);
		if (table === 'supportos_tickets') return Response.json([ticket]);
		if (table === 'supportos_ticket_events') return Response.json(null);
		if (['supportos_ticket_types', 'supportos_ticket_macros'].includes(table)) return Response.json([]);
		throw new Error(`Unexpected request ${table}`);
	}));
	return writes;
}

test('the VIP team reads the letter behind a ticket without access to the mailbox', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: vipManager, access: { status: 'active', permissions: ['work'] } };
	backend(['vip']);
	mail.thread.mockResolvedValue([{ id: 'm1', from: 'player@example.test', text: 'Закройте аккаунт', attachments: [{ id: 'a1', name: 'паспорт.jpg' }] }]);
	const letter = await call('GET', 'mail', undefined, `&id=${ticketId}`);
	expect(letter.status).toBe(200);
	expect(letter.body.messages[0]).toMatchObject({ id: 'm1', text: 'Закройте аккаунт' });
	expect(mail.thread).toHaveBeenCalledWith(expect.anything(), mailboxId, 'thread1');
	mail.attachment.mockResolvedValue({ name: 'паспорт.jpg', type: 'image/jpeg', data: 'AAAA' });
	expect((await call('GET', 'mail-attachment', undefined, `&id=${ticketId}&message=m1&file=a1`)).body).toMatchObject({ name: 'паспорт.jpg' });
	expect(mail.attachment).toHaveBeenCalledWith(expect.anything(), mailboxId, 'thread1', 'm1', 'a1');

	// Someone who can't see the ticket can't read its letter either.
	identities.actor = { id: outsider, access: { status: 'active', permissions: ['work'] } };
	backend([]);
	expect((await call('GET', 'mail', undefined, `&id=${ticketId}`)).status).toBe(403);
	expect((await call('GET', 'mail-attachment', undefined, `&id=${ticketId}&message=m1&file=a1`)).status).toBe(403);
	expect(mail.thread).toHaveBeenCalledTimes(1);
});

test('only someone who sees the mailbox can link a letter to a new ticket', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	identities.actor = { id: agent, access: { status: 'active', permissions: ['work'] } };
	const draft = { type: 'account_closure', title: 'Закрыть аккаунт', fields: { reason: 'Другое' }, player: { login: 'P1' },
		sourceKind: 'mail', source: { mailboxId, threadId: 'thread1', subject: 'Тема' } };
	let writes = backend();
	mail.access.mockResolvedValue(false);
	expect((await call('POST', 'create', draft)).status).toBe(403);
	expect(writes).toEqual([]);
	writes = backend();
	mail.access.mockResolvedValue(true);
	expect((await call('POST', 'create', draft)).status).toBe(201);
	expect(mail.access).toHaveBeenLastCalledWith(expect.anything(), mailboxId, agent);
	// A mail administrator sees every mailbox.
	identities.actor = { id: agent, access: { status: 'active', permissions: ['work', 'mail.manage'] } };
	mail.access.mockReset();
	backend();
	expect((await call('POST', 'create', draft)).status).toBe(201);
	expect(mail.access).not.toHaveBeenCalled();
});
