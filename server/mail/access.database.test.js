import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';

const pg = new PGlite();
const user = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const box = '40000000-0000-4000-8000-000000000001';
const other = '40000000-0000-4000-8000-000000000002';
const group = '50000000-0000-4000-8000-000000000001';

beforeAll(async () => {
	await pg.exec(`create role anon;create role authenticated;create role service_role bypassrls;
		create table public.supportos_users(id uuid primary key);
		insert into public.supportos_users select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid from generate_series(1,4) n;`);
	for (const path of ['20261119222248_shared_mailboxes.sql', '20261204130442_mail_access_groups.sql'])
		await pg.exec(await readFile(new URL(`../../supabase/migrations/${path}`, import.meta.url), 'utf8'));
	await pg.exec(`insert into public.supportos_mailboxes(id,provider,address,encrypted_token) values
		('${box}','gmail','vip@example.test','sealed'),('${other}','gmail','help@example.test','sealed');
		insert into public.supportos_mail_groups(id,name) values ('${group}','VIP-команда');
		insert into public.supportos_mail_group_members(group_id,user_id) values ('${group}','${user(1)}'),('${group}','${user(2)}'),('${group}','${user(3)}');
		insert into public.supportos_mailbox_group_access(mailbox_id,group_id) values ('${box}','${group}');
		insert into public.supportos_mailbox_members(mailbox_id,user_id) values ('${box}','${user(3)}'),('${other}','${user(4)}');
		insert into public.supportos_mailbox_exclusions(mailbox_id,user_id) values ('${box}','${user(2)}'),('${box}','${user(3)}');`);
});
afterAll(() => pg.close());

const access = async (mailbox) => (await pg.query(
	'select distinct user_id from public.supportos_mailbox_access where mailbox_id=$1 order by user_id', [mailbox])).rows.map(({ user_id }) => user_id);

it('gives a mailbox to a group, leaves out excluded people and keeps direct grants', async () => {
	// 1 by group; 2 excluded from the group's access; 3 excluded but granted directly; 4 only has the other mailbox.
	expect(await access(box)).toEqual([user(1), user(3)]);
	expect(await access(other)).toEqual([user(4)]);
});

it('closes access when a group loses the mailbox or a person leaves the group', async () => {
	await pg.query('delete from public.supportos_mail_group_members where user_id=$1', [user(1)]);
	expect(await access(box)).toEqual([user(3)]);
	await pg.query('insert into public.supportos_mail_group_members(group_id,user_id) values ($1,$2)', [group, user(1)]);
	await pg.query('delete from public.supportos_mail_groups where id=$1', [group]);
	expect(await access(box)).toEqual([user(3)]);
	expect((await pg.query('select count(*)::int n from public.supportos_mailbox_group_access')).rows[0].n).toBe(0);
});

it('rejects duplicate group names and keeps the tables closed to browser roles', async () => {
	await pg.query(`insert into public.supportos_mail_groups(name) values ('Финансы')`);
	await expect(pg.query(`insert into public.supportos_mail_groups(name) values (' финансы ')`)).rejects.toMatchObject({ code: '23505' });
	await expect(pg.query(`update public.supportos_mailboxes set auth_status='broken'`)).rejects.toMatchObject({ code: '23514' });
	const acl = (await pg.query(`select
		has_table_privilege('authenticated','public.supportos_mail_groups','select') groups,
		has_table_privilege('authenticated','public.supportos_mailbox_access','select') view,
		has_table_privilege('service_role','public.supportos_mailbox_access','select') server`)).rows[0];
	expect(acl).toEqual({ groups: false, view: false, server: true });
});
