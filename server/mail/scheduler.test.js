import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, test, vi } from 'vitest';
import { scheduleMailboxes } from './scheduler.js';

const migration = new URL('../../supabase/migrations/20261218013000_mail_scheduler.sql', import.meta.url);

describe('distributed Gmail scheduler', () => {
	test('150+ lease entries move fairly, with lease fencing and durable stale status', async () => {
		const pg = new PGlite();
		try {
			await pg.exec(`create role anon; create role authenticated; create role service_role;
				create table supportos_mailboxes (id uuid primary key default gen_random_uuid(), address text,
					auth_status text, encrypted_token text, provider text, cases_history_id text, cases_synced_at timestamptz,
					history_id text, watch_expires_at timestamptz, watch_topic text, cases_lock_until timestamptz, pushed_at timestamptz);
				create table supportos_mail_threads (mailbox_id uuid, gmail_thread_id text, status text,
					first_inbound_at timestamptz, last_inbound_at timestamptz, reply_count integer, assignee_id uuid);
				insert into supportos_mailboxes(address, auth_status, encrypted_token, provider)
				select n || '@example.test', 'ok', 'fake', 'gmail' from generate_series(1, 151) n;
				insert into supportos_mailboxes(address, auth_status, encrypted_token, provider)
				values ('locked@example.test', 'reconnect', 'fake', 'gmail');`);
			await pg.exec(await readFile(migration, 'utf8'));
			const rpc = async (call, args = []) => (await pg.query(`select public.${call} as v`, args)).rows[0].v;
			const claim = () => rpc('supportos_mail_schedule_claim(6)');
			const status = () => rpc('supportos_mail_schedule_status()');
			const finish = (r) => rpc('supportos_mail_schedule_finish($1::jsonb)', [JSON.stringify(r)]);
			expect(await status()).toEqual({ mailboxes: 151, due: 151, retrying: 0, stale: 151 });
			const first = await claim();
			const second = await claim();
			expect(first).toHaveLength(6);
			expect(second.some((x) => first.some((y) => x.id === y.id))).toBe(false);
			const x = first[0];
			expect(await finish([{ id: x.id, lease: '00000000-0000-0000-0000-000000000000', outcome: 'ok' }])).toBe(0);
			await finish([...first, ...second].map((m) => ({ id: m.id, lease: m.lease, outcome: 'ok' })));
			const seen = new Set([...first, ...second].map(({ id }) => id));
			const result = await scheduleMailboxes({ claim, finish, status, budget: 40_000, sync: async (box) => {
				expect(seen.has(box.id)).toBe(false);
				seen.add(box.id);
			} });
			expect(seen.size).toBe(151);
			expect(result).toMatchObject({ processed: 139, succeeded: 139, healthy: true, due: 0, stale: 0 });
			await pg.query("update supportos_mailboxes set cases_schedule_succeeded_at = null, cases_next_attempt_at = null where id = $1", [x.id]);
			const failure = await scheduleMailboxes({ claim, finish, status, budget: 40_000, sync: async () => { throw Object.assign(new Error('slow'), { status: 429 }); } });
			expect(failure).toMatchObject({ processed: 1, failed: 1, healthy: false, retrying: 1, stale: 1 });
			expect(await rpc('supportos_mail_schedule_hint($1)', [x.address])).toBe(1);
			expect(await claim()).toEqual([]); // a hint does not undo retry backoff
			const y = first[1];
			expect(await rpc('supportos_mail_schedule_hint($1)', [y.address])).toBe(1);
			const hinted = await claim();
			expect(hinted.map(v => v.id)).toEqual([y.id]);
			await finish(hinted.map(m => ({ id: m.id, lease: m.lease, outcome:'ok' })));
			await pg.query("insert into supportos_mail_threads select $1,'case-'||g,'open',now(),now(),0,null from generate_series(1,15000) g", [x.id]);
			await pg.query("insert into supportos_mail_threads values ($1,'other','pending',now(),now(),1,null)", [y.id]);
			expect(await rpc('supportos_mail_case_counts($1::uuid[])', [[x.id]])).toEqual({new:15000, open:15000, pending:0});
			expect(await rpc('supportos_mail_case_counts($1::uuid[])', [[x.id,y.id]])).toEqual({new:15000, open:15000, pending:1});

			// 2.5 simulated seconds per wave, persisted dates keep completed ids out of the next tick.
			await pg.exec("update supportos_mailboxes set cases_next_attempt_at = null, cases_schedule_succeeded_at = null, cases_schedule_failures = 0");
			const rounds = [];
			const drained = new Set();
			for (let tick = 0; tick < 4; tick++) {
				let virtual = 0;
				const pass = await scheduleMailboxes({
					claim, status, budget: 40_000, now: () => virtual,
					finish: async (rows) => { virtual += 2500; return finish(rows); },
					sync: async ({id}) => { expect(drained.has(id)).toBe(false); drained.add(id); },
				});
				rounds.push(pass);
				if (pass.healthy) break;
			}
			expect(rounds.length).toBeGreaterThan(1);
			expect(rounds[0]).toMatchObject({healthy:false});
			expect(rounds.at(-1)).toMatchObject({healthy:true, due:0, stale:0});
			expect(drained.size).toBe(151);
		} finally {
			await pg.close();
		}
	});

	test('dry run performs no claims; budget cutoff returns a durable explicit partial', async () => {
		let now = 0;
		const claim = vi.fn().mockResolvedValue([{ id: 'box', lease: 'lease' }]);
		const finish = vi.fn().mockResolvedValue(1);
		const status = vi.fn().mockResolvedValue({ mailboxes: 151, due: 150, retrying: 0, stale: 151 });
		const sync = async () => { now += 35_000; throw Object.assign(new Error('page committed'), { code: 'mail-cases-recovery-pending' }); };
		const options = { claim, finish, status, sync, now: () => now, budget: 40_000 };
		expect(await scheduleMailboxes({ ...options, dryRun: true })).toMatchObject({ processed: 0, healthy: false });
		expect(claim).not.toHaveBeenCalled();
		expect(await scheduleMailboxes(options)).toMatchObject({ processed: 1, deferred: 1, failed: 0, healthy: false });
		expect(claim).toHaveBeenCalledTimes(1);
		expect(finish).toHaveBeenCalledWith([{ id: 'box', lease: 'lease', outcome: 'pending' }]);
	});
});
