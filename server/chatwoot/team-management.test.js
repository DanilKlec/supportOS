import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import handler, { normalizeStaffChatwoot, provisionStaffChatwoot } from './index.js';
import { withMigratedPermissions } from '../../shared/role-access.test-helper.js';

const { member } = vi.hoisted(() => ({
	member: { id: '00000000-0000-4000-8000-000000000001', email: 'agent@example.com', access: { status: 'active', permissions: ['work'], roles: [{ id: 'admin' }] } },
}));
vi.mock('../_auth.js', () => ({ requireUser: async () => member }));
withMigratedPermissions(member.access);

beforeEach(() => {
	member.access.roles = [{ id: 'admin' }];
	vi.stubEnv('CHATWOOT_BASE_URL', 'https://chat.example');
	vi.stubEnv('CHATWOOT_ACCOUNT_ID', '3');
	vi.stubEnv('CHATWOOT_ACCESS_TOKEN', 'mock');
	vi.stubEnv('CHATWOOT_AGENT_TOKENS', '');
	vi.stubEnv('CHATWOOT_PLATFORM_APP_TOKEN', '');
	vi.stubEnv('CHATWOOT_PLATFORM_PILOT_EMAIL', '');
	vi.stubEnv('SUPABASE_URL', 'https://db.example');
	vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'mock');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test('provisions memberships and a verified personal connection without exposing the agent token', async () => {
	const env = { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'storage-key', CHATWOOT_PLATFORM_APP_TOKEN: 'platform-key' };
	const cfg = { base: 'https://staff-provisioning.example', accountId: '3', token: 'account-key' };
	const calls = [];
	const fetch = vi.fn(async (url, init) => {
		const path = new URL(url).pathname;
		const body = init.body ? JSON.parse(init.body) : undefined;
		calls.push({ path, method: init.method, body });
		if (path.endsWith('/agents') && init.method === 'GET') return Response.json([]);
		if (path.endsWith('/agents')) return Response.json({ id: 32, name: 'Alex', email: member.email });
		if (path.endsWith('/users/32/token')) return Response.json({ user: { id: 32, email: member.email }, access_token: 'agent-test-token' });
		if (path.endsWith('/profile')) {
			expect(init.headers.Authorization).toBe('Bearer agent-test-token');
			return Response.json({ id: 32, email: member.email });
		}
		if (path.endsWith('supportos_chatwoot_widget_settings')) return Response.json([]);
		return new Response(null, { status: 204 });
	});
	vi.stubGlobal('fetch', fetch);
	const setup = normalizeStaffChatwoot({ name: 'Alex', maxActiveChats: 6, inboxIds: [9, 9], teamIds: [5] });
	expect(await provisionStaffChatwoot(env, cfg, { actorId: member.id, userId: member.id, email: member.email, name: 'Employee', setup })).toEqual({ personalConnected: true });
	expect(calls).toEqual(expect.arrayContaining([
		expect.objectContaining({ path: '/api/v1/accounts/3/inbox_members', method: 'POST', body: { inbox_id: 9, user_ids: [32] } }),
		expect.objectContaining({ path: '/api/v1/accounts/3/teams/5/team_members', method: 'POST', body: { user_ids: [32] } }),
		expect.objectContaining({ path: '/rest/v1/supportos_chatwoot_agent_limits', body: expect.objectContaining({ max_active_chats: 6 }) }),
		expect.objectContaining({ path: '/rest/v1/supportos_chatwoot_personal_profiles', body: expect.objectContaining({ sealed_token: expect.any(String) }) }),
	]));
	expect(JSON.stringify(calls)).not.toContain('agent-test-token');
});

function stubFetch(upstream, storage = () => Response.json([])) {
	vi.stubGlobal('fetch', (url, init) => String(url).includes('/rest/v1/supportos_chatwoot_vip_chat_identity?')
		? Response.json([])
		: String(url).includes('/rest/v1/supportos_chatwoot_personal_profiles?')
		? storage(url, init)
		: upstream(url, init));
}

async function saveNativeCapacity() {
	const response = { setHeader: vi.fn(), end: vi.fn() };
	await handler({ url: '/api/chatwoot?action=chatwoot-capacity', method: 'POST', body: { policyId: 5, inboxId: 9, limit: 180 } }, response);
	return { status: response.statusCode, body: JSON.parse(response.end.mock.calls[0][0]) };
}

test('persists the limit on the selected Chatwoot policy and requires its confirmation', async () => {
	const fetch = vi.fn()
		.mockResolvedValueOnce(Response.json({ inbox_capacity_limits: [{ id: 12, inbox_id: 9, conversation_limit: 20 }] }))
		.mockResolvedValueOnce(Response.json({ conversation_limit: 180 }));
	stubFetch(fetch);
	expect(await saveNativeCapacity()).toEqual({ status: 200, body: { limit: 180 } });
	expect(fetch).toHaveBeenNthCalledWith(2, 'https://chat.example/api/v1/accounts/3/agent_capacity_policies/5/inbox_limits/12', expect.objectContaining({
		method: 'PUT', body: JSON.stringify({ conversation_limit: 180 }),
	}));
});

test('does not allow SupportOS agents to modify native policies', async () => {
	member.access.roles = [{ id: 'support' }];
	const fetch = vi.fn();
	stubFetch(fetch);
	expect((await saveNativeCapacity()).status).toBe(403);
	expect(fetch).not.toHaveBeenCalled();
});

test('returns account totals for each active status while the queue is filtered by project', async () => {
	vi.stubEnv('CHATWOOT_BASE_URL', 'https://conversation-counts.example');
	const fetch = vi.fn(async (url) => {
		const { pathname, searchParams } = new URL(url);
		if (pathname.endsWith('/agents')) return Response.json([]);
		expect(pathname).toBe('/api/v1/accounts/3/conversations/meta');
		const isOpen = searchParams.get('status') === 'open';
		const hasProject = searchParams.get('inbox_id') === '9';
		return Response.json({ meta: { all_count: isOpen ? (hasProject ? 2 : 11) : 0, unassigned_count: isOpen ? 1 : 0 } });
	});
	stubFetch(fetch);
	const response = { setHeader: vi.fn(), end: vi.fn() };
	await handler({ url: '/api/chatwoot?action=conversation-counts&inbox_id=9', method: 'GET' }, response);
	expect(response.statusCode).toBe(200);
	expect(JSON.parse(response.end.mock.calls[0][0])).toEqual({
		queueCount: 1, mineCount: null, activeCount: 11, openCount: 11, pendingCount: 0,
	});
	expect(fetch).toHaveBeenCalledTimes(5);
});

async function callChatwoot(action, body) {
	const response = { setHeader: vi.fn(), end: vi.fn() };
	await handler({ url: `/api/chatwoot?action=${action}`, method: body ? 'POST' : 'GET', body }, response);
	return { status: response.statusCode, body: JSON.parse(response.end.mock.calls[0][0]) };
}

test.each([
	['delivery', 12, 13, 7, 200],
	['stale ownership', 13, 13, 7, 409],
	['recipient outside the inbox', 12, 14, 7, 409],
	['recipient outside the team', 12, 13, 8, 409],
	['team update fails', 12, 13, 7, 200],
	['alias account', 12, 15, 7, 409],
])('transfers an operator chat safely for %s', async (scenario, freshAssignee, recipient, teamId, status) => {
	vi.stubEnv('CHATWOOT_BASE_URL', `https://transfer-${scenario.replaceAll(' ', '-')}.example`);
	member.access.roles = [{ id: 'support' }];
	let reserved = false;
	const assignments = [];
	const finalized = [];
	vi.stubGlobal('fetch', async (url, init) => {
		const { pathname, searchParams } = new URL(url);
		if (pathname.endsWith('/agents')) return Response.json([
			{ id: 12, name: 'Current', email: member.email },
			{ id: 13, name: 'Available', email: 'private@example.com' },
			{ id: 14, name: 'Other project' },
			{ id: 15, name: 'VIP alias' },
		]);
		if (pathname.endsWith('/inbox_members/9')) return Response.json([{ id: 12 }, { id: 13 }, { id: 15 }]);
		if (pathname.endsWith('/teams')) return Response.json([{ id: 7, name: 'VIP' }, { id: 8, name: 'Support' }]);
		if (pathname.endsWith('/7/team_members')) return Response.json([{ id: 13 }, { id: 15 }]);
		if (pathname.endsWith('/8/team_members')) return Response.json([{ id: 12 }]);
		if (pathname.endsWith('/conversations')) return Response.json(searchParams.get('status') === 'open'
			? { payload: [{ id: 11, status: 'open', assignee_id: 13 }], meta: { all_count: 1 } }
			: { payload: [], meta: { all_count: 0 } });
		if (pathname.endsWith('/supportos_chatwoot_presence'))
			return Response.json([{ chatwoot_agent_id: 13, accepting: true, heartbeat_at: new Date().toISOString() }]);
		if (pathname.endsWith('/supportos_chatwoot_agent_limits')) return Response.json([{ chatwoot_agent_id: 13, max_active_chats: 6 }]);
		if (pathname.endsWith('/supportos_chatwoot_vip_profiles')) return Response.json([{ vip_agent_id: 15 }]);
		if (pathname.endsWith('/conversations/10')) return Response.json({ id: 10, status: 'open', inbox_id: 9, assignee_id: reserved ? freshAssignee : 12 });
		if (pathname.endsWith('/supportos_chatwoot_reserve_conversation')) {
			reserved = true;
			return Response.json({ reserved: true, previousAgentId: 12 });
		}
		if (pathname.endsWith('/assignments')) {
			const selection = JSON.parse(init.body);
			assignments.push(selection);
			if (selection.team_id && scenario === 'team update fails') return Response.json({}, { status: 502 });
			return Response.json({ id: selection.team_id ?? recipient });
		}
		if (pathname.endsWith('/supportos_chatwoot_finish_conversation_operation')) {
			finalized.push(JSON.parse(init.body).p_assignee_id);
			return Response.json(true);
		}
		throw new Error(`Unexpected call: ${pathname}`);
	});
	const targets = await callChatwoot('transfer-targets&id=10');
	expect(targets).toEqual({ status: 200, body: { assigneeId: 12, targets: [{
		id: 13, name: 'Available', departments: [{ id: 7, name: 'VIP', vip: true }],
		online: true, accepting: true, activeChats: 1, limit: 6,
	}] } });
	const result = await callChatwoot('transfer', { conversationId: 10, assigneeId: recipient, expectedAssigneeId: 12, teamId });
	expect(result.status).toBe(status);
	expect(assignments).toEqual(status === 200 ? [{ assignee_id: 13 }, { team_id: 7 }] : []);
	expect(finalized).toEqual(scenario === 'alias account' ? [] : [status === 200 ? 13 : 12]);
	if (scenario === 'team update fails') expect(result.body.warning).toContain('назначен');
});

test('builds the dashboard with conversation totals and current shift presence', async () => {
	vi.stubEnv('CHATWOOT_BASE_URL', 'https://dashboard-summary.example');
	const fetch = vi.fn(async (url) => {
		const { pathname, searchParams } = new URL(url);
		if (pathname.endsWith('/meta')) return Response.json({ meta: searchParams.get('status') === 'open'
			? { all_count: 10, unassigned_count: 3 } : { all_count: 6, unassigned_count: 1 } });
		if (pathname.endsWith('/supportos_chatwoot_presence')) return Response.json([
			{ chatwoot_agent_id: 12, accepting: true, heartbeat_at: new Date().toISOString() },
			{ chatwoot_agent_id: 13, accepting: false, heartbeat_at: new Date().toISOString() },
			{ chatwoot_agent_id: 14, accepting: true, heartbeat_at: new Date(Date.now() - 120000).toISOString() },
		]);
		throw new Error(`Unexpected call: ${pathname}`);
	});
	vi.stubGlobal('fetch', fetch);
	expect(await callChatwoot('dashboard-summary')).toEqual({ status: 200, body: { handling: 12, waiting: 4, accepting: 1, online: 2 } });
	expect(fetch).toHaveBeenCalledTimes(3);
});

test('keeps My Chats in arrival order after newer message activity', async () => {
	vi.stubEnv('CHATWOOT_BASE_URL', 'https://arrival-order.example');
	const fetch = vi.fn(async (url) => {
		const { pathname, searchParams } = new URL(url);
		if (pathname.endsWith('/agents')) return Response.json([{ id: 12, email: member.email }]);
		expect(pathname).toBe('/api/v1/accounts/3/conversations/filter');
		expect(searchParams.get('sort_by')).toBe('created_at_asc');
		return Response.json({ data: { payload: [
			{ id: 3, created_at: 20, last_activity_at: 200 },
			{ id: 1, created_at: 10, last_activity_at: 300 },
			{ id: 2, created_at: 20, last_activity_at: 100 },
		] } });
	});
	stubFetch(fetch);
	const response = { setHeader: vi.fn(), end: vi.fn() };
	await handler({ url: '/api/chatwoot?action=conversations&scope=mine', method: 'GET' }, response);
	expect(response.statusCode).toBe(200);
	expect(JSON.parse(response.end.mock.calls[0][0]).payload.map(({ id }) => id)).toEqual([1, 2, 3]);
});

test.each(['email', 'q'])('searches past chats by player email from %s and combines archive filters before pagination', async (field) => {
	vi.stubEnv('CHATWOOT_BASE_URL', 'https://archive-email.example');
	const list = vi.fn(async (url, init) => {
		const { pathname, searchParams } = new URL(url);
		if (pathname.endsWith('/contacts/search')) {
			expect(searchParams.get('q')).toBe('player+vip@example.com');
			expect(searchParams.get('include_contact_inboxes')).toBe('false');
			if (searchParams.get('page') === '1') return Response.json({
				meta: { has_more: true },
				payload: [{ id: 87, name: 'player+vip@example.com', email: 'other@example.com' }],
			});
			expect(searchParams.get('page')).toBe('2');
			return Response.json({ meta: { has_more: false }, payload: [{ id: 92, email: 'Player+VIP@example.com' }] });
		}
		expect(pathname).toBe('/api/v1/accounts/3/conversations/filter');
		expect(searchParams.get('page')).toBe('2');
		const receivedFilters = JSON.parse(init.body).payload;
		expect(receivedFilters.map(({ attribute_key, filter_operator, values }) => [attribute_key, filter_operator, values])).toEqual([
			['status', 'equal_to', ['resolved']],
			['assignee_id', 'equal_to', ['12']],
			['inbox_id', 'equal_to', ['9']],
			['labels', 'equal_to', ['billing']],
			['contact_id', 'equal_to', [92]],
			['created_at', 'is_greater_than', ['2026-10-31']],
			['created_at', 'is_less_than', ['2026-11-28']],
		]);
		expect(receivedFilters.at(-1).query_operator).toBeNull();
		const row = { id: 23, status: 'resolved', assignee_id: 12, inbox_id: 9, contact_id: 92 };
		return Response.json({ meta: { all_count: 51 }, payload: [
			row, { ...row, id: 24, assignee_id: 13 }, { ...row, id: 25, contact_id: 87 },
		] });
	});
	stubFetch(list);
	const params = new URLSearchParams({
		action: 'conversations', scope: 'history', page: '2', agent_id: '12', inbox_id: '9',
		label: 'billing', from: '2026-11-01', to: '2026-11-27', [field]: ' Player+VIP@example.com ',
	});
	const response = { setHeader: vi.fn(), end: vi.fn() };
	await handler({ url: `/api/chatwoot?${params}`, method: 'GET' }, response);
	expect(response.statusCode).toBe(200);
	const body = JSON.parse(response.end.mock.calls[0][0]);
	expect(body.payload.map(({ id }) => id)).toEqual([23]);
	expect(body.hasMore).toBe(true);
	expect(list).toHaveBeenCalledTimes(3);
});

async function replyToPlayer(options = {}) {
	const response = { setHeader: vi.fn(), end: vi.fn() };
	await handler({ url: '/api/chatwoot?action=message', method: 'POST', body: { conversationId: 10, content: 'Ответ', ...options } }, response);
	return response.statusCode;
}

test('queues native translation for public replies with attachments and leaves notes as written', async () => {
	const base = 'https://native-translation.example';
	vi.stubEnv('CHATWOOT_BASE_URL', base);
	const fetch = vi.fn()
		.mockResolvedValueOnce(Response.json({ id: 10, status: 'open' }))
		.mockResolvedValueOnce(Response.json({ settings: { auto_translate: true }, features: { auto_translate: true, captain_tasks: true } }))
		.mockResolvedValueOnce(Response.json({ id: 11 }))
		.mockResolvedValueOnce(Response.json({ id: 10, status: 'open' }))
		.mockResolvedValueOnce(Response.json({ id: 12 }));
	stubFetch(fetch);
	expect(await replyToPlayer({ autoTranslate: true, attachments: [{ name: 'info.txt', type: 'text/plain', contentBase64: 'SGVsbG8=' }] })).toBe(200);
	const [url, request] = fetch.mock.calls[2];
	expect(url).toBe(`${base}/api/v1/accounts/3/conversations/10/messages`);
	expect(JSON.parse(request.body.get('content_attributes'))).toEqual({ translation_pending: true });
	expect(request.body.get('attachments[]').name).toBe('info.txt');
	expect(await replyToPlayer({ autoTranslate: true, private: true })).toBe(200);
	expect(JSON.parse(fetch.mock.calls[4][1].body)).toMatchObject({ private: true, content: 'Ответ' });
	expect(JSON.parse(fetch.mock.calls[4][1].body)).not.toHaveProperty('content_attributes');
});

test('keeps the reply unsent when the dialog has disabled native translation', async () => {
	const fetch = vi.fn().mockResolvedValueOnce(Response.json({ id: 10, status: 'open', additional_attributes: { auto_translate_disabled: true } }));
	stubFetch(fetch);
	expect(await replyToPlayer({ autoTranslate: true })).toBe(409);
	expect(fetch).toHaveBeenCalledTimes(1);
});

test('uses the verified personal Chatwoot token as the message author', async () => {
	vi.stubEnv('CHATWOOT_AGENT_TOKENS', JSON.stringify({ [member.email]: 'personal-test-token' }));
	const fetch = vi.fn().mockResolvedValueOnce(Response.json({ id: 10, status: 'open' }))
		.mockResolvedValueOnce(Response.json({ email: member.email }))
		.mockResolvedValueOnce(Response.json({ id: 11 }));
	stubFetch(fetch);
	expect(await replyToPlayer()).toBe(200);
	expect(fetch).toHaveBeenNthCalledWith(3, 'https://chat.example/api/v1/accounts/3/conversations/10/messages', expect.objectContaining({
		headers: expect.objectContaining({ Authorization: 'Bearer personal-test-token' }),
	}));
});

test('does not send a message when a personal token belongs to another operator', async () => {
	vi.stubEnv('CHATWOOT_AGENT_TOKENS', JSON.stringify({ [member.email]: 'other-test-token' }));
	const fetch = vi.fn().mockResolvedValueOnce(Response.json({ id: 10, status: 'open' }))
		.mockResolvedValueOnce(Response.json({ email: 'someone-else@example.com' }));
	stubFetch(fetch);
	expect(await replyToPlayer()).toBe(409);
	expect(fetch).toHaveBeenCalledTimes(2);
});

test('sends as the pilot operator after obtaining and verifying a token through the Platform App', async () => {
	vi.stubEnv('CHATWOOT_PLATFORM_APP_TOKEN', 'platform-test-token');
	vi.stubEnv('CHATWOOT_PLATFORM_PILOT_EMAIL', member.email.toUpperCase());
	const fetch = vi.fn().mockResolvedValueOnce(Response.json({ id: 10, status: 'open' }))
		.mockResolvedValueOnce(Response.json([{ id: 32, email: member.email }]))
		.mockResolvedValueOnce(Response.json({ access_token: 'pilot-test-token', user: { id: 32, email: member.email } }))
		.mockResolvedValueOnce(Response.json({ id: 32, email: member.email }))
		.mockResolvedValueOnce(Response.json({ id: 11 }));
	stubFetch(fetch);
	expect(await replyToPlayer()).toBe(200);
	expect(fetch).toHaveBeenNthCalledWith(3, 'https://chat.example/platform/api/v1/users/32/token', expect.objectContaining({
		method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer platform-test-token' }),
	}));
	expect(fetch).toHaveBeenNthCalledWith(5, 'https://chat.example/api/v1/accounts/3/conversations/10/messages', expect.objectContaining({
		headers: expect.objectContaining({ Authorization: 'Bearer pilot-test-token' }),
	}));
});

test('blocks pilot replies when the Platform App has no grant', async () => {
	vi.stubEnv('CHATWOOT_BASE_URL', 'https://grant-test.example');
	vi.stubEnv('CHATWOOT_PLATFORM_APP_TOKEN', 'platform-test-token');
	vi.stubEnv('CHATWOOT_PLATFORM_PILOT_EMAIL', member.email);
	const fetch = vi.fn().mockResolvedValueOnce(Response.json({ id: 10, status: 'open' }))
		.mockResolvedValueOnce(Response.json([{ id: 32, email: member.email }]))
		.mockResolvedValueOnce(Response.json({ error: 'Non permissible resource' }, { status: 401 }));
	stubFetch(fetch);
	expect(await replyToPlayer()).toBe(403);
	expect(fetch).toHaveBeenCalledTimes(3);
});

test('blocks pilot replies when the returned credential authenticates a different agent', async () => {
	vi.stubEnv('CHATWOOT_BASE_URL', 'https://identity-test.example');
	vi.stubEnv('CHATWOOT_PLATFORM_APP_TOKEN', 'platform-test-token');
	vi.stubEnv('CHATWOOT_PLATFORM_PILOT_EMAIL', member.email);
	const fetch = vi.fn().mockResolvedValueOnce(Response.json({ id: 10, status: 'open' }))
		.mockResolvedValueOnce(Response.json([{ id: 32, email: member.email }]))
		.mockResolvedValueOnce(Response.json({ access_token: 'invalid-user-test-token', user: { id: 32, email: member.email } }))
		.mockResolvedValueOnce(Response.json({ id: 33, email: 'someone-else@example.com' }));
	stubFetch(fetch);
	expect(await replyToPlayer()).toBe(409);
	expect(fetch).toHaveBeenCalledTimes(4);
});

test('keeps existing chat credentials for an operator outside the pilot', async () => {
	vi.stubEnv('CHATWOOT_PLATFORM_APP_TOKEN', 'platform-test-token');
	vi.stubEnv('CHATWOOT_PLATFORM_PILOT_EMAIL', 'someone-else@example.com');
	vi.stubEnv('CHATWOOT_AGENT_TOKENS', '');
	const fetch = vi.fn().mockResolvedValueOnce(Response.json({ id: 10, status: 'open' }))
		.mockResolvedValueOnce(Response.json({ id: 11 }));
	stubFetch(fetch);
	expect(await replyToPlayer()).toBe(200);
	expect(fetch).toHaveBeenNthCalledWith(2, 'https://chat.example/api/v1/accounts/3/conversations/10/messages', expect.objectContaining({
		headers: expect.objectContaining({ Authorization: 'Bearer mock' }),
	}));
});

async function editAppearance(method, body) {
	const response = { setHeader: vi.fn(), end: vi.fn() };
	await handler({ url: '/api/chatwoot?action=agent-profile', method, body }, response);
	return { status: response.statusCode, body: JSON.parse(response.end.mock.calls[0][0]) };
}

test('returns only the appearance fields for the signed-in agent', async () => {
	vi.stubEnv('CHATWOOT_BASE_URL', 'https://profile-read.example');
	stubFetch(vi.fn().mockResolvedValueOnce(Response.json([{ id: 32, email: member.email }]))
		.mockResolvedValueOnce(Response.json({ id: 32, email: member.email, name: 'Имя', display_name: 'Ник', avatar_url: 'https://chat.example/avatar.png', access_token: 'private', pubsub_token: 'private' })));
	expect(await editAppearance('GET')).toEqual({ status: 200, body: { name: 'Имя', displayName: 'Ник', avatarUrl: 'https://chat.example/avatar.png', connection: 'managed' } });
});

test('never updates a different Chatwoot user with the shared token', async () => {
	vi.stubEnv('CHATWOOT_BASE_URL', 'https://profile-owner.example');
	const fetch = vi.fn().mockResolvedValueOnce(Response.json([{ id: 32, email: member.email }]))
		.mockResolvedValueOnce(Response.json({ id: 40, email: 'integration@example.com' }));
	stubFetch(fetch);
	expect((await editAppearance('PUT', { displayName: 'Ник' })).status).toBe(409);
	expect(fetch).toHaveBeenCalledTimes(2);
});

test('saves the nickname and photo together to the verified profile', async () => {
	vi.stubEnv('CHATWOOT_BASE_URL', 'https://profile-save.example');
	const avatar = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0f8AAAAASUVORK5CYII=';
	const fetch = vi.fn().mockResolvedValueOnce(Response.json([{ id: 32, email: member.email }]))
		.mockResolvedValueOnce(Response.json({ id: 32, email: member.email }))
		.mockResolvedValueOnce(Response.json({ id: 32, name: 'Имя', display_name: 'Новый ник', avatar_url: 'https://chat.example/new.png' }));
	stubFetch(fetch);
	expect(await editAppearance('PUT', { displayName: ' Новый ник ', avatar, email: 'other@example.com' })).toEqual({
		status: 200, body: { name: 'Имя', displayName: 'Новый ник', avatarUrl: 'https://chat.example/new.png', connection: 'managed' },
	});
	const [url, request] = fetch.mock.calls[2];
	expect(url).toBe('https://profile-save.example/api/v1/profile');
	expect(request.method).toBe('PUT');
	expect(request.body.get('profile[display_name]')).toBe('Новый ник');
	expect(request.body.get('profile[email]')).toBeNull();
	expect(request.body.get('profile[avatar]').type).toBe('image/png');
});

test('rejects files that are not supported images without calling Chatwoot', async () => {
	const fetch = vi.fn();
	stubFetch(fetch);
	expect((await editAppearance('PUT', { displayName: 'Ник', avatar: Buffer.from('<svg/>').toString('base64') })).status).toBe(415);
	expect(fetch).not.toHaveBeenCalled();
});

test('connects a personal profile once, encrypts the token, edits it and uses it to author replies', async () => {
	vi.stubEnv('CHATWOOT_BASE_URL', 'https://personal-link.example');
	const token = 'token-only-for-this-agent';
	let stored = null;
	let profile = { id: 32, email: member.email, name: 'Agent', display_name: 'Before' };
	const upstream = vi.fn(async (url, init) => {
		if (url.endsWith('/agents')) return Response.json([{ id: 32, email: member.email, name: 'Agent' }]);
		if (url.endsWith('/api/v1/profile')) {
			if (init.headers.Authorization !== `Bearer ${token}`) return Response.json({ id: 51, email: 'service@example.com' });
			if (init.method === 'PUT') profile = { ...profile, ...JSON.parse(init.body).profile };
			return Response.json({ ...profile, access_token: token });
		}
		if (url.endsWith('/conversations/10')) return Response.json({ id: 10, status: 'open' });
		if (url.endsWith('/messages')) return Response.json({ id: 11 });
		throw new Error(`Unexpected test URL ${url}`);
	});
	stubFetch(upstream, (url, init) => {
		if (init.method === 'POST') {
			stored = JSON.parse(init.body);
			expect(stored.user_id).toBe(member.id);
			expect(Object.keys(stored)).toEqual(['user_id', 'account_key', 'sealed_token']);
			expect(stored.sealed_token).not.toContain(token);
			return new Response(null, { status: 204 });
		}
		expect(new URL(url).searchParams.get('user_id')).toBe(`eq.${member.id}`);
		if (init.method === 'DELETE') {
			stored = null;
			return new Response(null, { status: 204 });
		}
		return Response.json(stored ? [{ sealed_token: stored.sealed_token }] : []);
	});
	expect((await editAppearance('GET')).body.connection).toBe('required');
	expect(await editAppearance('POST', { token, userId: 'someone-else', agentId: 51 })).toEqual({
		status: 200, body: { name: 'Agent', displayName: 'Before', avatarUrl: '', connection: 'personal' },
	});
	expect((await editAppearance('GET')).body.connection).toBe('personal');
	expect((await editAppearance('PUT', { displayName: 'Updated' })).body.displayName).toBe('Updated');
	expect(await replyToPlayer()).toBe(200);
	expect(upstream).toHaveBeenLastCalledWith(expect.stringMatching(/\/messages$/), expect.objectContaining({
		headers: expect.objectContaining({ Authorization: `Bearer ${token}` }),
	}));
	expect((await editAppearance('DELETE')).body.ok).toBe(true);
	expect((await editAppearance('GET')).body.connection).toBe('required');
});

test('rejects a token from another agent before writing to storage', async () => {
	vi.stubEnv('CHATWOOT_BASE_URL', 'https://personal-link-ownership.example');
	const storage = vi.fn();
	stubFetch(vi.fn().mockResolvedValueOnce(Response.json([{ id: 32, email: member.email }]))
		.mockResolvedValueOnce(Response.json({ id: 51, email: member.email })), storage);
	expect((await editAppearance('POST', { token: 'other-agent-token-12345', agentId: 51 })).status).toBe(409);
	expect(storage).not.toHaveBeenCalled();
});
