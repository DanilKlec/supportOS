import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { queueAssignment, withQueueClaim } from './queue-claim.js';

const states = new Map([
	[1, { id: 1, type: 'new' }],
	[2, { id: 2, type: 'open' }],
	[3, { id: 3, type: 'pending reminder' }],
]);

describe('Zammad work queue', () => {
	it('will only take upstream unassigned, active work in the agent group', () => {
		expect(queueAssignment({ owner_id: 1, state_id: 1 }, states, 12, [12])).toEqual({ owner_id: 12, state_id: 2 });
		expect(() => queueAssignment({ owner_id: 14, state_id: 2 }, states, 12, [12])).toThrow('взял коллега');
		expect(() => queueAssignment({ owner_id: 1, state_id: 3 }, states, 12, [12])).toThrow('вышло из очереди');
		expect(() => queueAssignment({ owner_id: 1, state_id: 1 }, states, 12, [14])).toThrow('не участник');
	});

	it('serializes two workers and releases the lease after failure', async () => {
		const db = new PGlite();
		try {
			await db.exec('create table public.supportos_zammad_tickets (id integer primary key); insert into public.supportos_zammad_tickets values (100);');
			await db.exec(readFileSync(new URL('../../supabase/migrations/20261217213000_zammad_queue_claim.sql', import.meta.url), 'utf8'));
			const write = async (_env, path, body) => {
				const query = new URLSearchParams(path.split('?')[1]);
				if (body.queue_claim_id) {
					const now = query.get('or').split('queue_claim_until.lt.')[1].slice(0, -1);
					const { rows } = await db.query('update supportos_zammad_tickets set queue_claim_id = $1, queue_claim_until = $2 where id = 100 and (queue_claim_until is null or queue_claim_until < $3) returning id', [body.queue_claim_id, body.queue_claim_until, now]);
					return rows;
				}
				await db.query('update supportos_zammad_tickets set queue_claim_id = null, queue_claim_until = null where id = 100 and queue_claim_id = $1', [query.get('queue_claim_id').slice(3)]);
				return null;
			};
			let applied = 0;
			const results = await Promise.allSettled([
				withQueueClaim({}, 100, async () => { applied++; await new Promise((resolve) => setTimeout(resolve, 40)); throw new Error('upstream unavailable'); }, write),
				withQueueClaim({}, 100, async () => { applied++; await new Promise((resolve) => setTimeout(resolve, 40)); throw new Error('upstream unavailable'); }, write),
			]);
			expect(applied).toBe(1);
			expect(results.map((r) => r.reason.message)).toEqual(expect.arrayContaining(['upstream unavailable', expect.stringContaining('взял коллега')]));
			await expect(withQueueClaim({}, 100, () => 'ok', write)).resolves.toBe('ok');
		} finally {
			await db.close();
		}
	});
});
