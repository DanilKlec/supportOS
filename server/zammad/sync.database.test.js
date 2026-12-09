import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { expect, test } from 'vitest';
import { articleRow, ticketRow } from './sync.js';

const schema = new URL('../../supabase/migrations/20261207210000_zammad_integration.sql', import.meta.url);
const migration = new URL('../../supabase/migrations/20261208231416_zammad_atomic_ticket_sync.sql', import.meta.url);
const first = '2026-12-08T20:00:00.000Z';
const second = '2026-12-08T20:05:00.000Z';
const third = '2026-12-08T20:06:00.000Z';

test('mirrors a full ticket atomically and preserves its state when a delivery is stale or incomplete', async () => {
	const db = new PGlite();
	try {
		await db.exec(`
			create role anon;
			create role authenticated;
			create role service_role bypassrls;
			create table supportos_users (id uuid primary key);
			create table supportos_teams (id text primary key);
			create table supportos_roles (id text primary key);
			create table supportos_permissions (id text primary key, name text, description text, creator_only boolean);
			create table supportos_role_permissions (role_id text, permission_id text, primary key (role_id, permission_id));
		`);
		await db.exec(await readFile(schema, 'utf8'));
		await db.exec(await readFile(migration, 'utf8'));
		const execute = async (ticket, articles) => {
			const { rows: [result] } = await db.query(
				'select supportos_zammad_store_ticket($1::jsonb, $2::jsonb) as written',
				[JSON.stringify(ticket), articles === null ? null : JSON.stringify(articles)],
			);
			return result.written;
		};
		const states = new Map([[1, { name: 'open', type: 'open' }], [2, { name: 'closed', type: 'closed' }]]);
		const ticket = (updated_at, state_id, owner_id, article_count) => ticketRow({
			id: 7, number: '42', title: 'Test', created_at: first, updated_at, state_id, owner_id, article_count,
		}, states, ['supportos-type-test']);
		const original = articleRow({ id: 90, ticket_id: 7, body: 'Original', internal: true, created_at: first });
		const edited = { ...original, body: 'Edited', internal: false };
		const extra = { ...original, id: 91, body: 'A new note' };

		await db.exec('set role service_role');
		expect(await execute(ticket(first, 2, 3, 1), [original])).toBe(true);
		await expect(execute(ticket(second, 1, 4, 2), [edited])).rejects.toThrow('article list does not match');
		expect((await db.query('select state, article_count from supportos_zammad_tickets')).rows).toEqual([{ state: 'closed', article_count: 1 }]);
		expect((await db.query('select kind from supportos_zammad_events')).rows).toEqual([]);
		expect(await execute(ticket(second, 1, 4, 2), [edited, extra])).toBe(true);
		expect(await execute(ticket(first, 2, 3, 1), [original])).toBe(false);
		expect(await execute(ticket(second, 1, 4, 2), [edited, extra])).toBe(true);
		expect((await db.query('select kind from supportos_zammad_events order by id')).rows.map(({ kind }) => kind)).toEqual(['state', 'reopen', 'owner']);
		expect(await execute(ticket(third, 1, 4, 1), [edited])).toBe(true);
		expect((await db.query('select body, internal from supportos_zammad_articles')).rows).toEqual([{ body: 'Edited', internal: false }]);
		await db.exec('reset role; set role authenticated');
		await expect(execute(ticket(third, 1, 4, 1), null)).rejects.toThrow('permission denied');
	} finally {
		await db.close();
	}
});
