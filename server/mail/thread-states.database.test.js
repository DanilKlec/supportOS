import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';

const pg = new PGlite();
const user = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const box = '40000000-0000-4000-8000-000000000001';
const update = async (args) => (await pg.query(
	'select * from public.supportos_mail_update_thread($1,$2,$3,$4,$5,$6,$7,$8)',
	[box, args.thread ?? 'thread-1', args.actor, args.change ?? false, args.assignee ?? null,
		args.status ?? null, args.check ?? false, args.expected ?? null],
)).rows[0];

beforeAll(async () => {
	await pg.exec(`create role anon;create role authenticated;create role service_role bypassrls;
		create schema auth;
		create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb,raw_user_meta_data jsonb,is_anonymous boolean default false);
		create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
		grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;`);
	await pg.exec(`insert into auth.users(id,email,raw_app_meta_data)
		select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'fixture-'||n||'@example.test','{"role":"support"}'::jsonb
		from generate_series(1,3) n`);
	for (const path of ['schema.sql', 'migrations/20261119222248_shared_mailboxes.sql', 'migrations/20261204114653_mail_thread_states.sql'])
		await pg.exec(await readFile(new URL(`../../supabase/${path}`, import.meta.url), 'utf8'));
	await pg.exec(`insert into public.supportos_users(id,email,display_name,status)
		select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'fixture-'||n||'@example.test','Agent '||n,'active'
		from generate_series(1,3) n on conflict (id) do nothing;
		insert into public.supportos_mailboxes(id,provider,address,encrypted_token) values ('${box}','gmail','queue@example.test','sealed');`);
});
afterAll(() => pg.close());

it('lets only one of two agents take a free thread', async () => {
	const first = await update({ actor: user(1), change: true, assignee: user(1), check: true, expected: null });
	expect(first).toEqual({ status: 'open', assignee_id: user(1), conflict: false });
	const second = await update({ actor: user(2), change: true, assignee: user(2), check: true, expected: null });
	expect(second).toEqual({ status: 'open', assignee_id: user(1), conflict: true });
	const forced = await update({ actor: user(2), change: true, assignee: user(2), check: true, expected: user(1) });
	expect(forced).toMatchObject({ assignee_id: user(2), conflict: false });
});

it('changes status without touching the assignee and rejects unknown statuses', async () => {
	expect(await update({ actor: user(3), status: 'closed' })).toEqual({ status: 'closed', assignee_id: user(2), conflict: false });
	await expect(update({ actor: user(3), status: 'deleted' })).rejects.toThrow(/invalid mail thread status/);
	expect(await update({ actor: user(2), change: true, assignee: null, status: 'open' })).toEqual({ status: 'open', assignee_id: null, conflict: false });
});

it('keeps the table closed to browser roles', async () => {
	const grants = (await pg.query(`select grantee, privilege_type from information_schema.role_table_grants
		where table_name = 'supportos_mail_threads' order by grantee, privilege_type`)).rows;
	expect(grants.every(({ grantee }) => grantee === 'service_role' || grantee === 'postgres')).toBe(true);
	expect(grants.filter(({ grantee }) => grantee === 'service_role').map(({ privilege_type }) => privilege_type))
		.toEqual(['INSERT', 'SELECT', 'UPDATE']);
});
