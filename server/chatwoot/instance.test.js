import { afterEach, expect, test, vi } from 'vitest';
import handler, { config } from './index.js';
import webhook from './webhook.js';
import { chatwootEnvironment, chatwootInstance, requireChatwootInstance } from './instance.js';

const newInstance = {
	CHATWOOT_BASE_URL: 'https://new-chatwoot.example',
	CHATWOOT_ACCOUNT_ID: '2',
	CHATWOOT_REQUIRE_CLIENT_INSTANCE: '1',
};

function response() {
	return { setHeader: vi.fn(), end: vi.fn() };
}

afterEach(() => vi.unstubAllEnvs());

test('only the frontend built for the active Chatwoot instance can use the chat API', async () => {
	for (const [name, value] of Object.entries(newInstance)) vi.stubEnv(name, value);
	const oldInstance = chatwootInstance({ ...newInstance, CHATWOOT_BASE_URL: 'https://old-chatwoot.example' });
	for (const headers of [{}, { 'x-supportos-chatwoot-instance': oldInstance }]) {
		const res = response();
		await handler({ url: '/api/chatwoot?action=message', method: 'POST', headers }, res);
		expect(res.statusCode).toBe(409);
	}
	expect(() => requireChatwootInstance({ headers: { 'x-supportos-chatwoot-instance': chatwootInstance(newInstance) } }, newInstance)).not.toThrow();
});

test('cutover pause also blocks background chat activity', async () => {
	vi.stubEnv('CHATWOOT_CUTOVER_PAUSE', '1');
	for (const [route, action] of [[handler, 'presence-heartbeat'], [webhook, 'webhook']]) {
		const res = response();
		await route({ url: `/api/chatwoot?action=${action}`, method: 'POST' }, res);
		expect(res.statusCode).toBe(503);
	}
});

test('a staged connection never falls back to the previous account token', () => {
	const env = {
		CHATWOOT_BASE_URL: 'https://old-chatwoot.example', CHATWOOT_ACCOUNT_ID: '3', CHATWOOT_ACCESS_TOKEN: 'old-token',
		CHATWOOT_NEXT_BASE_URL: newInstance.CHATWOOT_BASE_URL, CHATWOOT_NEXT_ACCOUNT_ID: '2',
	};
	expect(config(env)).toMatchObject({ accountId: '3', token: 'old-token' });
	expect(config({ ...env, CHATWOOT_CONNECTION: 'next' })).toBeNull();
	expect(config({ ...env, CHATWOOT_CONNECTION: 'next', CHATWOOT_NEXT_ACCESS_TOKEN: 'staged-token' })).toEqual({
		base: newInstance.CHATWOOT_BASE_URL, accountId: '2', token: 'staged-token',
	});
});

test('the next connection and native profiles ignore installation-level credentials', () => {
	const env = {
		CHATWOOT_PLATFORM_APP_TOKEN: 'legacy-platform', CHATWOOT_PLATFORM_PILOT_EMAIL: 'legacy@example.test',
		CHATWOOT_NEXT_PLATFORM_APP_TOKEN: 'unexpected-platform', CHATWOOT_NEXT_PLATFORM_PILOT_EMAIL: 'vip@example.test',
		CHATWOOT_NEXT_AGENT_TOKENS: '{"vip@example.test":"agent-token"}',
	};
	expect(chatwootEnvironment(env).CHATWOOT_PLATFORM_APP_TOKEN).toBe('legacy-platform');
	expect(chatwootEnvironment({ ...env, CHATWOOT_CONNECTION: 'next' })).toMatchObject({
		CHATWOOT_PLATFORM_APP_TOKEN: undefined, CHATWOOT_PLATFORM_PILOT_EMAIL: undefined, CHATWOOT_AGENT_TOKENS: env.CHATWOOT_NEXT_AGENT_TOKENS,
	});
	expect(chatwootEnvironment({ ...env, CHATWOOT_NATIVE_OPERATOR_PROFILES: '1' }).CHATWOOT_PLATFORM_APP_TOKEN).toBeUndefined();
});
