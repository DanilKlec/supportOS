import { afterEach, expect, test, vi } from 'vitest';
import handler from './index.js';
import { withMigratedPermissions } from '../../shared/role-access.test-helper.js';

const { user } = vi.hoisted(() => ({
	user: { id: '00000000-0000-4000-8000-000000000001', email: 'vip@example.test',
		access: { status: 'active', permissions: ['work'], roles: [{ id: 'support' }] } },
}));
vi.mock('../_auth.js', () => ({ requireUser: async () => user }));
withMigratedPermissions(user.access);

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

async function call(action, method = 'GET', body) {
	const res = { setHeader: vi.fn(), end: vi.fn() };
	await handler({ url: `/api/chatwoot?action=${action}`, method, body }, res);
	return { status: res.statusCode, body: JSON.parse(res.end.mock.calls[0][0]) };
}

function dev(name, { member = true, linked = true, credentialAgentId = 12, assignee = 12, identityOwner = 12, history = false } = {}) {
	vi.stubEnv('CHATWOOT_CONNECTION', 'next');
	vi.stubEnv('CHATWOOT_NEXT_BASE_URL', `https://${name}.example.test`);
	vi.stubEnv('CHATWOOT_NEXT_ACCOUNT_ID', '2');
	vi.stubEnv('CHATWOOT_NEXT_ACCESS_TOKEN', 'account-token');
	vi.stubEnv('CHATWOOT_NEXT_PLATFORM_APP_TOKEN', 'unused-platform-token');
	vi.stubEnv('CHATWOOT_NEXT_PLATFORM_PILOT_EMAIL', user.email);
	vi.stubEnv('CHATWOOT_NEXT_AGENT_TOKENS', linked ? JSON.stringify({ [user.email]: 'vip-token' }) : '');
	vi.stubEnv('CHATWOOT_NEXT_NATIVE_OPERATOR_PROFILES', '1');
	vi.stubEnv('SUPABASE_URL', 'https://db.example.test');
	vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-storage');
	const agent = { id: 12, email: user.email, name: 'VIP manager' };
	const profiles = [{ key: 'default', name: 'Основное имя', default: true }];
	const writes = [];
	let snapshot;
	const assignment = () => ({ account_id: 2, user_id: identityOwner, conversation_id: 21, assignee_id: assignee,
		required: !snapshot, can_choose: !snapshot, identity: snapshot ?? null });
	vi.stubGlobal('fetch', vi.fn(async (url, init) => {
		const { pathname } = new URL(url);
		const token = init.headers['api-access-token'];
		if (pathname.endsWith('/agents')) return Response.json([agent]);
		if (pathname.endsWith('/teams')) return Response.json([{ id: 7, name: 'VIP' }]);
		if (pathname.endsWith('/7/team_members')) return Response.json(member ? [agent] : []);
		if (pathname.endsWith('/inbox_members/2')) return Response.json([agent]);
		if (pathname.endsWith('/supportos_chatwoot_personal_profiles')) return Response.json([]);
		if (pathname.endsWith('/profile')) return Response.json(token === 'vip-token'
			? { ...agent, id: credentialAgentId }
			: { id: 90, email: 'admin@example.test' });
		if (pathname.includes('/operator_chat_profiles')) {
			expect(token).toBe('vip-token');
			if (init.method === 'POST' || init.method === 'PATCH') {
				const name = init.body.get('operator_profile[name]');
				writes.push({ method: init.method, name, photo: init.body.get('operator_profile[avatar]')?.type });
				const profile = { key: '42', name, avatar_url: 'https://avatar.example.test/vip.png', default: false };
				if (init.method === 'POST') profiles.push(profile);
				else profiles[1] = profile;
			}
			return Response.json({ profiles });
		}
		if (pathname.endsWith('/conversations/21')) return Response.json({ id: 21, inbox_id: 2, team_id: 7, assignee_id: assignee, status: 'open',
			...(history ? { contact_id: 5 } : {}),
			...(token === 'vip-token' ? { operator_profile: assignment() } : {}) });
		if (history && pathname.endsWith('/contacts/5/conversations')) return Response.json({ payload: [
			{ id: 21, assignee_id: 12, last_activity_at: 300 },
			{ id: 19, assignee_id: 90, last_activity_at: 250 },
			{ id: 18, assignee_id: 12, last_activity_at: 200 },
			{ id: 17, assignee_id: 12, last_activity_at: 100 },
		] });
		if (history && /\/conversations\/1[78]$/.test(pathname)) {
			expect(token).toBe('vip-token');
			const chat = Number(pathname.split('/').at(-1));
			return Response.json({ id: chat, operator_profile: { account_id: 2, user_id: 12, conversation_id: chat, assignee_id: 12, required: false,
				identity: { snapshot_id: chat, name: chat === 18 ? 'Анна' : 'Мария' } } });
		}
		if (pathname.endsWith('/conversations/21/operator_profile')) {
			expect(token).toBe('vip-token');
			const { profile_key } = JSON.parse(init.body);
			snapshot = { snapshot_id: 15, name: profiles.find(({ key }) => key === profile_key).name };
			return Response.json(assignment());
		}
		if (pathname.endsWith('/conversations/21/messages')) {
			expect(token).toBe('vip-token');
			if (!snapshot) return Response.json({ error_code: 'operator_profile_required' }, { status: 409 });
			return Response.json({ id: 55, sender: { name: snapshot.name } });
		}
		throw new Error(`Unexpected backend call: ${pathname}`);
	}));
	return writes;
}

test('an assigned VIP agent creates, edits and uses a native profile with their own credentials', async () => {
	const writes = dev('native-vip');
	expect((await call('vip-reply-profiles')).body).toMatchObject({ native: true, canCreate: true, profiles: [], primaryProfile: { name: 'Основное имя' } });
	expect((await call('vip-reply-profiles', 'POST', { teamId: 7, displayName: 'Алиса', avatar: Buffer.from('89504e470d0a1a0a', 'hex').toString('base64') })).body)
		.toMatchObject({ profiles: [{ id: '42', name: 'Алиса' }] });
	expect((await call('vip-reply-profiles', 'PUT', { operatorProfileKey: '42', displayName: 'Анна' })).body)
		.toMatchObject({ profiles: [{ id: '42', name: 'Анна' }] });
	expect(writes).toEqual([{ method: 'POST', name: 'Алиса', photo: 'image/png' }, { method: 'PATCH', name: 'Анна', photo: undefined }]);
	expect((await call('vip-chat-identity&id=21')).body).toEqual({ eligible: true, identity: null });
	const message = { conversationId: 21, content: 'Здравствуйте' };
	expect((await call('message', 'POST', message)).status).toBe(409);
	expect((await call('vip-chat-identity', 'POST', { conversationId: 21, profileId: '42' })).body).toEqual({ identity: { profileId: null, name: 'Анна' } });
	expect((await call('message', 'POST', message)).body).toMatchObject({ sender: { name: 'Анна' } });
	await call('vip-reply-profiles', 'PUT', { operatorProfileKey: '42', displayName: 'Елена' });
	expect((await call('vip-chat-identity&id=21')).body).toMatchObject({ identity: { name: 'Анна' } });
});

test('native edits require VIP membership and the verified owner credential', async () => {
	const draft = { teamId: 7, displayName: 'Алиса' };
	const nonMemberWrites = dev('native-nonmember', { member: false });
	expect((await call('vip-reply-profiles', 'POST', draft)).status).toBe(403);
	expect(nonMemberWrites).toHaveLength(0);
	const missingCredentialWrites = dev('native-no-token', { linked: false });
	expect((await call('vip-reply-profiles')).body).toMatchObject({ canCreate: false, profiles: [] });
	expect((await call('vip-reply-profiles', 'POST', draft)).status).toBe(409);
	expect(missingCredentialWrites).toHaveLength(0);
	const mismatchedCredentialWrites = dev('native-foreign-token', { credentialAgentId: 90 });
	expect((await call('vip-reply-profiles', 'POST', draft)).status).toBe(409);
	expect(mismatchedCredentialWrites).toHaveLength(0);
	expect(fetch.mock.calls.map(([url]) => new URL(url).pathname)).not.toContain('/platform/api/v1/users/12/token');
});

test('native selection rejects inconsistent assignment metadata', async () => {
	dev('native-stale-assignment', { identityOwner: 33 });
	expect((await call('vip-chat-identity&id=21')).status).toBe(409);
});

test('suggests the profile the client already knew this manager by', async () => {
	dev('native-history', { history: true });
	expect((await call('vip-chat-identity&id=21')).body).toEqual({
		eligible: true, identity: null, previous: { conversationId: 18, name: 'Анна' },
	});
	const paths = fetch.mock.calls.map(([url]) => new URL(url).pathname);
	expect(paths).not.toContain('/api/v1/accounts/2/conversations/19');
	expect(paths).not.toContain('/api/v1/accounts/2/conversations/17');
});

test('a missing history does not block choosing a profile', async () => {
	dev('native-history-down', { history: true });
	const original = fetch.getMockImplementation();
	fetch.mockImplementation(async (url, init) => new URL(url).pathname.endsWith('/contacts/5/conversations')
		? Response.json({ error: 'down' }, { status: 500 })
		: original(url, init));
	expect((await call('vip-chat-identity&id=21')).body).toEqual({ eligible: true, identity: null });
});
