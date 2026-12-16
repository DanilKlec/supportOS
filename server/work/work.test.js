import { describe, expect, it, vi } from 'vitest';
import { backgroundFresh, forgetBackgroundState, tickAllowed } from './background.js';
import { createTickHandler } from './tick.js';
import { watchSlow } from './timing.js';
import { EventEmitter } from 'node:events';

const response = () => {
	const res = new EventEmitter();
	res.statusCode = 200;
	res.headers = {};
	res.setHeader = (name, value) => { res.headers[name] = value; };
	res.end = (body) => { res.body = body ? JSON.parse(body) : undefined; res.emit('finish'); };
	return res;
};

describe('backgroundFresh', () => {
	it('is fresh only while the timer ran in the last 150 seconds, and caches the answer', async () => {
		forgetBackgroundState();
		const now = Date.parse('2026-12-17T10:00:00Z');
		const read = vi.fn(async () => [{ ran_at: '2026-12-17T09:58:00Z' }]);
		expect(await backgroundFresh({}, now, read)).toBe(true);
		expect(await backgroundFresh({}, now + 5_000, read)).toBe(true);
		expect(read).toHaveBeenCalledTimes(1);
		expect(await backgroundFresh({}, now + 60_000, read)).toBe(false);
	});

	it('falls back to the screens syncing when the table is missing', async () => {
		forgetBackgroundState();
		expect(await backgroundFresh({}, Date.now(), async () => { throw new Error('PGRST205'); })).toBe(false);
	});
});

describe('tickAllowed', () => {
	it('accepts the Vault secret or WORK_TICK_SECRET, never a short one', async () => {
		const secret = 's'.repeat(40);
		const read = vi.fn(async (_env, _path, body) => body.p_secret === secret);
		expect(await tickAllowed({}, secret, read)).toBe(true);
		expect(await tickAllowed({}, 'x'.repeat(40), read)).toBe(false);
		expect(await tickAllowed({}, 'short', read)).toBe(false);
		expect(await tickAllowed({ WORK_TICK_SECRET: 'e'.repeat(30) }, 'e'.repeat(30), async () => false)).toBe(true);
	});
});

describe('work tick', () => {
	const call = async (handler, method = 'POST') => {
		const res = response();
		await handler({ method, headers: { 'x-cron-secret': 'z'.repeat(40) } }, res);
		return res;
	};

	it('rejects other methods and a wrong secret', async () => {
		const handler = createTickHandler({ env: {}, allowed: async () => false });
		expect((await call(handler, 'GET')).statusCode).toBe(405);
		expect((await call(handler)).statusCode).toBe(401);
	});

	it('syncs mail and Zammad together and records the run', async () => {
		const mark = vi.fn(async () => {});
		const handler = createTickHandler({ env: {}, allowed: async () => true, mail: async () => ({ mailboxes: 2 }), zammad: async () => ({ zammad: 'synced' }), quality: async () => ({ reviewed: 1 }), mark });
		const res = await call(handler);
		expect(res.statusCode).toBe(200);
		expect(res.body).toMatchObject({ ok: true, mail: { mailboxes: 2 }, zammad: { zammad: 'synced' }, quality: { reviewed: 1 }, failed: [] });
		expect(mark).toHaveBeenCalledTimes(1);
	});

	it('keeps going when one side fails, and does not count a run that failed everywhere', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const mark = vi.fn(async () => {});
		const half = createTickHandler({ env: {}, allowed: async () => true, mail: async () => { throw new Error('gmail'); }, zammad: async () => ({ zammad: 'fresh' }), quality: async () => { throw new Error('ai'); }, mark });
		expect((await call(half)).body).toMatchObject({ ok: false, failed: ['mail', 'quality'], zammad: { zammad: 'fresh' } });
		expect(mark).toHaveBeenCalledTimes(1);
		const none = createTickHandler({ env: {}, allowed: async () => true, mail: async () => { throw new Error('a'); }, zammad: async () => { throw new Error('b'); }, quality: async () => null, mark });
		await call(none);
		expect(mark).toHaveBeenCalledTimes(1);
		error.mockRestore();
	});
});

describe('watchSlow', () => {
	it('logs only slow requests, with the route and action but no ids or text', () => {
		const log = vi.fn();
		let now = 0;
		const res = response();
		watchSlow({ url: '/api/chatwoot?surface=mail&action=cases&q=player@example.test&box=123' }, res, { now: () => now, log });
		now = 2_000;
		res.end();
		expect(log).toHaveBeenCalledWith('slow api mail:cases 2000ms status=200');
		const quick = response();
		watchSlow({ url: '/api/zammad?action=list' }, quick, { now: () => 0, log });
		quick.end();
		expect(log).toHaveBeenCalledTimes(1);
	});
});

describe('handoverItems', async () => {
	const { handoverItems } = await import('./handover.js');
	it('keeps only known kinds with matching keys and trims the text', () => {
		expect(handoverItems([
			{ kind: 'ticket', key: 'ticket:12', title: '  Вывод   не пришёл ', who: 'Ольга', ours: true, extra: 'x' },
			{ kind: 'mail', key: 'chat:3', title: 'wrong key' },
			{ kind: 'file', key: 'file:1' },
			null,
		])).toEqual([{ kind: 'ticket', key: 'ticket:12', title: 'Вывод не пришёл', who: 'Ольга', ours: true, released: false }]);
		expect(handoverItems('nope')).toEqual([]);
		expect(handoverItems(Array.from({ length: 150 }, (_, n) => ({ kind: 'chat', key: `chat:${n}` })))).toHaveLength(100);
	});
});
