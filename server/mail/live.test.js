import { afterEach, describe, expect, it, vi } from 'vitest';
import { probeMailbox, resetProbes } from './live.js';

const env = { SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'k' };
const tokenFor = async () => 'access-token';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); resetProbes(); });

describe('fast mailbox probe', () => {
	it('marks a mailbox changed only when its Gmail historyId moves', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		let history = '100';
		const calls = [];
		vi.stubGlobal('fetch', vi.fn(async (url, options) => {
			const parsed = new URL(url);
			calls.push(`${options?.method ?? 'GET'} ${parsed.hostname}${parsed.pathname}${options?.body ? ` ${options.body}` : ''}`);
			if (parsed.pathname.endsWith('/profile')) return Response.json({ historyId: history });
			return new Response(null, { status: 204 });
		}));
		const box = { id: '40000000-0000-4000-8000-000000000001', encrypted_token: 'x', history_id: '100', pushed_at: null };
		// Same history as stored: one Gmail call, no write.
		expect(await probeMailbox(env, {}, box, tokenFor)).toBe(false);
		expect(calls).toEqual(['GET gmail.googleapis.com/gmail/v1/users/me/profile']);
		// Within the probe window the cached answer is reused.
		history = '101';
		expect(await probeMailbox(env, {}, box, tokenFor)).toBe(false);
		expect(calls).toHaveLength(1);
		// Later, a moved history stamps pushed_at like a Gmail push.
		vi.setSystemTime(Date.now() + 5_000);
		expect(await probeMailbox(env, {}, box, tokenFor)).toBe(true);
		expect(calls[2]).toMatch(/^PATCH database\.invalid\/rest\/v1\/supportos_mailboxes .*"history_id":"101".*"pushed_at"/);
		expect(box.pushed_at).toBeTruthy();
	});

	it('records a first history without a refresh and skips mailboxes that need reconnection', async () => {
		const calls = [];
		vi.stubGlobal('fetch', vi.fn(async (url, options) => {
			calls.push(`${options?.method ?? 'GET'} ${new URL(url).pathname}${options?.body ? ` ${options.body}` : ''}`);
			return url.includes('/profile') ? Response.json({ historyId: '7' }) : new Response(null, { status: 204 });
		}));
		const fresh = { id: '40000000-0000-4000-8000-000000000002', encrypted_token: 'x', history_id: null };
		expect(await probeMailbox(env, {}, fresh, tokenFor)).toBe(false);
		expect(calls[1]).toBe('PATCH /rest/v1/supportos_mailboxes {"history_id":"7"}');
		calls.length = 0;
		expect(await probeMailbox(env, {}, { id: '40000000-0000-4000-8000-000000000003', encrypted_token: 'x', auth_status: 'reconnect' }, tokenFor)).toBe(false);
		expect(calls).toEqual([]);
	});
});
