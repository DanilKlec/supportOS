import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';

const pg = new PGlite();
const box = (n) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

beforeAll(async () => {
	await pg.exec(`create role anon;create role authenticated;create role service_role bypassrls;
		create table public.supportos_users(id uuid primary key);`);
	for (const path of ['20261119222248_shared_mailboxes.sql', '20261204190212_mail_departments.sql'])
		await pg.exec(await readFile(new URL(`../../supabase/migrations/${path}`, import.meta.url), 'utf8'));
	await pg.exec(`insert into public.supportos_mailboxes(id,provider,address,encrypted_token)
		select ('40000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'gmail','box'||n||'@example.test','sealed' from generate_series(1,4) n;`);
});
afterAll(() => pg.close());

const save = async (id, name, ids) => (await pg.query(
	'select public.supportos_mail_save_department($1,$2,0::smallint,$3::uuid[]) as id', [id, name, ids])).rows[0].id;
const of = async (department) => (await pg.query(
	'select id from public.supportos_mailboxes where department_id=$1 order by id', [department])).rows.map(({ id }) => id);

it('saves a department with exactly its mailboxes and moves a mailbox between departments', async () => {
	const vip = await save(null, ' VIP ', [box(1), box(2)]);
	const support = await save(null, 'Support', [box(3)]);
	expect(await of(vip)).toEqual([box(1), box(2)]);
	await save(support, 'Support', [box(2), box(3), box(4)]);
	expect(await of(vip)).toEqual([box(1)]);
	expect(await of(support)).toEqual([box(2), box(3), box(4)]);
	await save(vip, 'VIP', []);
	expect(await of(vip)).toEqual([]);
	expect((await pg.query('select name from public.supportos_mail_departments where id=$1', [vip])).rows[0].name).toBe('VIP');
	await expect(save(null, 'vip', [])).rejects.toThrow();
	await pg.query('delete from public.supportos_mail_departments where id=$1', [support]);
	expect(await of(support)).toEqual([]);
	expect((await pg.query('select count(*)::int as n from public.supportos_mailboxes')).rows[0].n).toBe(4);
});
