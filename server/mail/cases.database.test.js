import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';

const pg = new PGlite();
const user = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const box = '40000000-0000-4000-8000-000000000001';
const ingest = async (items, cursor = null) => (await pg.query(
	'select * from public.supportos_mail_cases_ingest($1,$2,$3)', [box, JSON.stringify(items), cursor],
)).rows;
const claim = async () => (await pg.query('select * from public.supportos_mail_cases_claim($1, 45)', [box])).rows[0];
const thread = async (id) => (await pg.query('select * from public.supportos_mail_threads where gmail_thread_id = $1', [id])).rows[0];
const letter = (id, threadId, at, extra = {}) => ({ id, threadId, direction: 'in', at, subject: 'Вывод', email: 'Player@Example.test', name: 'Игрок', snippet: 'Где мой вывод?', ...extra });

beforeAll(async () => {
	await pg.exec(`create role anon;create role authenticated;create role service_role bypassrls;
		create schema auth;
		create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb,raw_user_meta_data jsonb,is_anonymous boolean default false);
		create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
		grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;`);
	await pg.exec(`insert into auth.users(id,email,raw_app_meta_data)
		select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'fixture-'||n||'@example.test','{"role":"support"}'::jsonb
		from generate_series(1,3) n`);
	for (const path of ['schema.sql', 'migrations/20261119222248_shared_mailboxes.sql', 'migrations/20261204114653_mail_thread_states.sql',
		'migrations/20261215150000_mail_cases.sql', 'migrations/20261215150000_mail_cases.sql'])
		await pg.exec(await readFile(new URL(`../../supabase/${path}`, import.meta.url), 'utf8'));
	await pg.exec(`insert into public.supportos_users(id,email,display_name,status)
		select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'fixture-'||n||'@example.test','Agent '||n,'active'
		from generate_series(1,3) n on conflict (id) do nothing;
		insert into public.supportos_mailboxes(id,provider,address,encrypted_token) values ('${box}','gmail','queue@example.test','sealed');`);
});
afterAll(() => pg.close());

it('a letter opens a case once, however many times the sync sees it', async () => {
	expect((await claim()).claimed).toBe(true);
	expect((await claim()).claimed).toBe(false);
	const created = await ingest([letter('m1', 't1', '2026-12-15T10:00:00Z')], '100');
	expect(created).toEqual([expect.objectContaining({ gmail_thread_id: 't1', created: true, reopened: false, player_email: 'player@example.test' })]);
	expect(await ingest([letter('m1', 't1', '2026-12-15T10:00:00Z')], '101')).toEqual([]);
	const row = await thread('t1');
	expect(row).toMatchObject({ status: 'open', inbound_count: 1, reply_count: 0, subject: 'Вывод', player_name: 'Игрок' });
	expect(Number(row.case_number)).toBeGreaterThan(0);
	const mailbox = (await pg.query('select cases_history_id, cases_lock_until from public.supportos_mailboxes where id=$1', [box])).rows[0];
	expect(mailbox).toEqual({ cases_history_id: '101', cases_lock_until: null });
});

it('a reply counts the first response and a new letter reopens the answered case', async () => {
	await ingest([letter('m2', 't2', '2026-12-15T11:00:00Z')], '102');
	await ingest([{ id: 'm3', threadId: 't2', direction: 'out', at: '2026-12-15T11:20:00Z', sender: user(1) }]);
	await pg.query('select * from public.supportos_mail_update_thread($1,$2,$3,false,null,$4,false,null)', [box, 't2', user(1), 'closed']);
	let row = await thread('t2');
	expect(row).toMatchObject({ status: 'closed', reply_count: 1, first_reply_by: user(1), closed_by: user(1) });
	expect(row.first_reply_at.toISOString()).toBe('2026-12-15T11:20:00.000Z');
	expect(row.closed_at).not.toBeNull();

	const reopened = await ingest([letter('m4', 't2', new Date(Date.now() + 1000).toISOString())], '103');
	expect(reopened).toEqual([expect.objectContaining({ gmail_thread_id: 't2', created: false, reopened: true })]);
	row = await thread('t2');
	expect(row).toMatchObject({ status: 'open', inbound_count: 2, closed_at: null, closed_by: null });
});

it('the sender of a reply the sync saw first is filled in afterwards', async () => {
	await ingest([letter('m5', 't3', '2026-12-15T12:00:00Z'), { id: 'm6', threadId: 't3', direction: 'out', at: '2026-12-15T12:05:00Z' }], '104');
	await ingest([{ id: 'm6', threadId: 't3', direction: 'out', at: '2026-12-15T12:05:00Z', sender: user(2) }]);
	const message = (await pg.query(`select sender_id from public.supportos_mail_case_messages where gmail_message_id='m6'`)).rows[0];
	expect(message.sender_id).toBe(user(2));
});

it('an outgoing letter alone does not open a case, and a queue row taken earlier becomes one', async () => {
	await ingest([{ id: 'm7', threadId: 't4', direction: 'out', at: '2026-12-15T13:00:00Z' }], '105');
	expect(await thread('t4')).toBeUndefined();
	await pg.query('select * from public.supportos_mail_update_thread($1,$2,$3,true,$3,null,false,null)', [box, 't5', user(1)]);
	const created = await ingest([letter('m8', 't5', '2026-12-15T13:10:00Z')], '106');
	expect(created).toEqual([expect.objectContaining({ gmail_thread_id: 't5', created: true })]);
	expect(await thread('t5')).toMatchObject({ assignee_id: user(1), inbound_count: 1 });
});

it('tag names are unique without regard to case', async () => {
	await pg.query(`insert into public.supportos_mail_tags(name, color) values ('Вывод', 1)`);
	await expect(pg.query(`insert into public.supportos_mail_tags(name) values (' вывод ')`)).rejects.toThrow();
});
