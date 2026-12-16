import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import handler from '../tickets/index.js';
import { sealSecret } from './client.js';

const mocks = vi.hoisted(() => ({ syncTicket: vi.fn(), mailboxAccess: vi.fn() }));
vi.mock('../_auth.js', () => ({
	requireUser: async () => ({
		id: '50000000-0000-4000-8000-000000000001',
		access: { status: 'active', permissions: ['work'], display_name: 'Автор' },
	}),
}));
vi.mock('../mail/access.js', () => ({ hasMailboxAccess: mocks.mailboxAccess }));
vi.mock('./sync.js', () => ({ syncTicket: mocks.syncTicket }));

const env = {
	SUPABASE_URL: 'https://database.invalid',
	SUPABASE_SERVICE_ROLE_KEY: 'test-only',
	SUPPORTOS_APP_URL: 'https://supportos.invalid',
};
const mailboxId = '50000000-0000-4000-8000-000000000010';
const assignee = '50000000-0000-4000-8000-000000000020';
const chat = {
	type: 'account_closure', title: 'Просьба закрыть аккаунт', fields: { reason: 'Другое' },
	player: { login: 'Player1', project: 'VIP' }, sourceKind: 'chat', source: { conversationId: 77 },
};
const mail = {
	...chat, player: { email: 'PLAYER@EXAMPLE.TEST' }, sourceKind: 'mail',
	source: { mailboxId, threadId: 'thread_1', subject: 'Тема письма' },
};

beforeEach(() => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	vi.stubEnv('ZAMMAD_ENCRYPTION_KEY', '');
	mocks.syncTicket.mockReset().mockResolvedValue(undefined);
	mocks.mailboxAccess.mockReset();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function create(body) {
	const res = { setHeader() {}, end(text) { this.body = JSON.parse(text); } };
	await handler({ method: 'POST', url: '/api/tickets?action=create', body, headers: {} }, res);
	return { status: res.statusCode, body: res.body };
}

function backend({ connected = true, groups = [{ id: 8 }], owners = [{ id: 18 }], rejected = false, loseResponse = false } = {}) {
	let saved;
	const fetch = vi.fn(async (input, options = {}) => {
		const url = new URL(input);
		if (url.pathname === '/api/v1/users/me') return Response.json({ id: 10 });
		if (url.pathname === '/api/v1/tickets' && options.method === 'POST') {
			if (loseResponse) throw new Error('The connection was lost.');
			return rejected
				? Response.json({ error_human: 'Group refused the ticket' }, { status: 422 })
				: Response.json({ id: 91, number: '007291' });
		}
		const table = url.pathname.split('/').at(-1);
		if (table === 'supportos_zammad_source_requests') {
			if (options.method === 'POST') {
				if (saved) return Response.json({ code: '23505' }, { status: 409 });
				saved = JSON.parse(options.body);
				return new Response(null, { status: 201 });
			}
			if (options.method === 'GET') return Response.json(saved ? [saved] : []);
			if (options.method === 'PATCH') Object.assign(saved, JSON.parse(options.body));
			else if (options.method === 'DELETE') saved = undefined;
			else throw new Error(`Unexpected request ${options.method}`);
			return new Response(null, { status: 204 });
		}
		expect(options.method).toBe('GET');
		if (table === 'supportos_team_membership') return Response.json([{ team_id: 'finance' }]);
		if (table === 'supportos_teams') return Response.json([{ id: 'finance' }]);
		if (table === 'supportos_zammad_settings') {
			return Response.json(connected ? [{
				base_url: 'https://tickets.invalid',
				token_sealed: sealSecret(env, 'test-zammad', 'zammad-token'),
			}] : []);
		}
		if (table === 'supportos_zammad_groups') {
			expect(url.searchParams.get('active')).toBe('is.true');
			return Response.json(groups);
		}
		if (table === 'supportos_zammad_users') {
			expect(url.searchParams.get('user_id')).toBe(`eq.${assignee}`);
			return Response.json(owners);
		}
		if (['supportos_ticket_types', 'supportos_ticket_macros'].includes(table)) return Response.json([]);
		throw new Error(`Unexpected request ${url.pathname}`);
	});
	vi.stubGlobal('fetch', fetch);
	return fetch;
}

function sentTicket(fetch) {
	const [url, request] = fetch.mock.calls.find(([url, request]) => url.startsWith('https://tickets.invalid/') && request.method === 'POST');
	expect(url).toBe('https://tickets.invalid/api/v1/tickets?expand=true');
	expect(request.headers.Authorization).toBe('Token token=test-zammad');
	return JSON.parse(request.body);
}

test('creates a chat escalation in the selected group with a native number, source and assignee', async () => {
	const fetch = backend();
	expect(await create({ ...chat, team: 'finance', assignee })).toEqual({
		status: 201, body: { ticket: { id: '91', number: '007291', title: chat.title, url: 'https://tickets.invalid/#ticket/zoom/91' } },
	});
	const sent = sentTicket(fetch);
	expect(sent).toMatchObject({
		group_id: 8, owner_id: 18, customer_id: 10, priority_id: 3,
		tags: 'supportos-type-account_closure, supportos-source-chat',
		article: { type: 'note', internal: true },
	});
	expect(sent.article.body).toContain('https://supportos.invalid/inbox?chatId=77');
	expect(sent.article.body).toContain('Причина: Другое');
	expect(sent.article.body).toContain('Логин: Player1');
	expect(mocks.syncTicket).toHaveBeenCalledOnce();
});

test('links the original mail thread and preserves success if the mirror is unavailable', async () => {
	const fetch = backend();
	mocks.mailboxAccess.mockResolvedValue(true);
	mocks.syncTicket.mockRejectedValue(new Error('Mirror unavailable'));
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	expect((await create(mail)).status).toBe(201);
	const sent = sentTicket(fetch);
	expect(sent.customer_id).toBe('guess:player@example.test');
	expect(sent.tags).toBe('supportos-type-account_closure, supportos-source-mail');
	expect(sent.article.body).toContain(`https://supportos.invalid/mail?mailboxId=${mailboxId}&threadId=thread_1`);
	expect(sent.article.body).toContain('Тема письма: Тема письма');
	expect(fetch.mock.calls.filter(([, request]) => request.method === 'POST')).toHaveLength(1);
});

test('refuses missing Zammad settings or mappings without writing a legacy ticket', async () => {
	for (const mode of [
		{ options: { connected: false }, code: 'not-connected' },
		{ options: { groups: [] }, code: 'group-mapping' },
		{ options: { groups: [{ id: 8 }, { id: 9 }] }, code: 'group-mapping' },
		{ options: { owners: [] }, code: 'assignee-mapping' },
	]) {
		const fetch = backend(mode.options);
		expect(await create({ ...chat, team: 'finance', assignee })).toMatchObject({ status: 409, body: { code: mode.code } });
		expect(fetch.mock.calls.some(([, request]) => request.method === 'POST')).toBe(false);
	}
});

test('propagates an upstream refusal and never treats it as a local success', async () => {
	backend({ rejected: true });
	expect(await create(chat)).toMatchObject({ status: 422, body: { code: 'rejected' } });
	expect(mocks.syncTicket).not.toHaveBeenCalled();
});

test('concurrent retries of a source request create one Zammad ticket and return its number on replay', async () => {
	const fetch = backend();
	const request = { ...chat, requestId: '50000000-0000-4000-8000-000000000030' };
	const replies = await Promise.all([create(request), create(request)]);
	expect(replies.some((reply) => reply.status === 201)).toBe(true);
	expect((await create(request)).body.ticket.number).toBe('007291');
	expect((await create({ ...request, title: 'Другой запрос' })).body.code).toBe('create-request-changed');
	expect(fetch.mock.calls.filter(([url, options]) => url.startsWith('https://tickets.invalid/api/v1/tickets?') && options.method === 'POST')).toHaveLength(1);
	expect(sentTicket(fetch).article.body).toContain(request.requestId);
});

test('a lost Zammad response does not issue a second creation request', async () => {
	const fetch = backend({ loseResponse: true });
	const request = { ...chat, requestId: '50000000-0000-4000-8000-000000000031' };
	expect(await create(request)).toMatchObject({ status: 409, body: { code: 'unconfirmed-create' } });
	expect(await create(request)).toMatchObject({ status: 409, body: { code: 'unconfirmed-create' } });
	expect(fetch.mock.calls.filter(([url, options]) => url.startsWith('https://tickets.invalid/api/v1/tickets?') && options.method === 'POST')).toHaveLength(1);
});

test('quotes the player messages line by line in the first note', async () => {
	const { quoteBlock } = await import('./source-tickets.js');
	const { quotesInput } = await import('../tickets/index.js');
	const quotes = quotesInput([
		{ from: 'Иван', at: '2026-12-16T07:12:00Z', text: 'Не пришёл вывод\r\nуже 3 дня' },
		{ text: 'Помогите' },
	]);
	expect(quoteBlock(quotes, 'chat')).toBe([
		'Обращение игрока:',
		'— Иван · 16.12.2026, 07:12 UTC (чат):',
		'> Не пришёл вывод',
		'> уже 3 дня',
		'— Игрок (чат):',
		'> Помогите',
	].join('\n'));
	expect(quoteBlock([], 'mail')).toBe('');
	expect(() => quotesInput(Array.from({ length: 11 }, () => ({ text: 'x' })))).toThrow('Приложите до 10 сообщений.');
	expect(() => quotesInput([{ from: 'Иван', text: '  ' }])).toThrow();
});
