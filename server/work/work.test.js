import { describe, expect, it, vi } from 'vitest';
import { backgroundFresh, forgetBackgroundState, markBackgroundRun, tickAllowed } from './background.js';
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
		const read = vi.fn(async () => [{ ran_at: '2026-12-17T09:58:00Z', ok: true }]);
		expect(await backgroundFresh({}, "mail", now, read)).toBe(true);
		expect(await backgroundFresh({}, "mail", now + 5_000, read)).toBe(true);
		expect(read).toHaveBeenCalledTimes(1);
		expect(await backgroundFresh({}, "mail", now + 60_000, read)).toBe(false);
	});

	it('does not treat a healthy Zammad tick or an old shared row as healthy mail', async () => {
		forgetBackgroundState();
		const at = new Date();
		const read = async (_env, path) => path.includes('name=eq.zammad-tick')
			? [{ ran_at: at.toISOString(), ok: true }]
			: [];
		expect(await backgroundFresh({}, 'zammad', +at, read)).toBe(true);
		expect(await backgroundFresh({}, 'mail', +at, read)).toBe(false);
		const write = vi.fn(async () => []);
		await markBackgroundRun({}, { mail: { healthy: false, deferred: 40 }, zammad: { zammad: 'fresh' }, failed: [] }, write);
		expect(write.mock.calls.map(([, , row]) => [row.p_name, row.p_ok])).toEqual([
			['mail-tick', false], ['zammad-tick', true], ['work-tick', false],
		]);
		expect(await backgroundFresh({}, 'mail', Date.now(), read)).toBe(false);
	});

	it('falls back to the screens syncing when the table is missing', async () => {
		forgetBackgroundState();
		expect(await backgroundFresh({}, "mail", Date.now(), async () => { throw new Error('PGRST205'); })).toBe(false);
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

	it('dry-run reads only mail scheduler counters, without invoking another worker or writing a heartbeat', async () => {
		const mail = vi.fn(async () => ({ mailboxes: 151, due: 7 }));
		const zammad = vi.fn(), quality = vi.fn(), mark = vi.fn();
		const handler = createTickHandler({ env: {}, allowed: async () => true, mail, zammad, quality, mark });
		const res = response();
		await handler({method:'POST', body: {dryRun:true}, headers: {'x-cron-secret':'test'}}, res);
		expect(res.body).toMatchObject({dryRun:true, mail:{mailboxes:151,due:7}});
		expect(mail).toHaveBeenCalledWith({}, {dryRun:true});
		for (const dependency of [zammad, quality, mark]) expect(dependency).not.toHaveBeenCalled();
	});

	it('syncs mail and Zammad together and records the run', async () => {
		const mark = vi.fn(async () => {});
		const handler = createTickHandler({ env: {}, allowed: async () => true, mail: async () => ({ mailboxes: 2, healthy: true }), zammad: async () => ({ zammad: 'synced' }), quality: async () => ({ reviewed: 1 }), mark });
		const res = await call(handler);
		expect(res.statusCode).toBe(200);
		expect(res.body).toMatchObject({ ok: true, mail: { mailboxes: 2 }, zammad: { zammad: 'synced' }, quality: { reviewed: 1 }, failed: [] });
		expect(mark).toHaveBeenCalledTimes(1);
	});

	it('keeps going when one side fails and records a fully failed run', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const mark = vi.fn(async () => {});
		const half = createTickHandler({ env: {}, allowed: async () => true, mail: async () => { throw new Error('gmail'); }, zammad: async () => ({ zammad: 'fresh' }), quality: async () => { throw new Error('ai'); }, mark });
		expect((await call(half)).body).toMatchObject({ ok: false, failed: ['mail', 'quality'], zammad: { zammad: 'fresh' } });
		expect(mark).toHaveBeenCalledTimes(1);
		const none = createTickHandler({ env: {}, allowed: async () => true, mail: async () => { throw new Error('a'); }, zammad: async () => { throw new Error('b'); }, quality: async () => null, mark });
		await call(none);
		expect(mark).toHaveBeenCalledTimes(2);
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
