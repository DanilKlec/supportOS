import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';

const pg = new PGlite();
const user = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const box = '40000000-0000-4000-8000-000000000001';
const vipGroup = '50000000-0000-4000-8000-000000000001';
const qcGroup = '50000000-0000-4000-8000-000000000002';
const migration = async (name) => pg.exec(await readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8'));
const rows = async (sql, params) => (await pg.query(sql, params)).rows;

beforeAll(async () => {
	await pg.exec(`create role anon;create role authenticated;create role service_role bypassrls;
		create table public.supportos_users(id uuid primary key, email text not null default '', status text not null default 'active');
		insert into public.supportos_users select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid, 'u'||n||'@example.test' from generate_series(1,5) n;
		update public.supportos_users set status='disabled' where id='${user(5)}';
		create table public.supportos_roles(id text primary key, name text not null);
		create table public.supportos_user_roles(user_id uuid references public.supportos_users(id), role_id text references public.supportos_roles(id), primary key(user_id, role_id));
		insert into public.supportos_roles values ('qc','QC'),('agent','Агент');
		insert into public.supportos_user_roles values ('${user(4)}','qc'),('${user(5)}','qc');`);
	for (const name of ['20261119222248_shared_mailboxes.sql', '20261204115916_tickets.sql', '20261204130442_mail_access_groups.sql'])
		await migration(name);
	// Mail groups as they are before the move: one shares its name with a ticket team.
	await pg.exec(`insert into public.supportos_mailboxes(id,provider,address,encrypted_token) values ('${box}','gmail','vip@example.test','sealed');
		insert into public.supportos_mail_groups(id,name) values ('${vipGroup}','VIP-команда'),('${qcGroup}','Контроль качества');
		insert into public.supportos_mail_group_members(group_id,user_id) values ('${vipGroup}','${user(1)}'),('${qcGroup}','${user(2)}');
		insert into public.supportos_mailbox_group_access(mailbox_id,group_id) values ('${box}','${vipGroup}'),('${box}','${qcGroup}');
		insert into public.supportos_ticket_team_members(team_id,user_id) values ('vip','${user(3)}');
		insert into public.supportos_mailbox_exclusions(mailbox_id,user_id) values ('${box}','${user(3)}');`);
	await migration('20261206120000_unified_teams.sql');
});
afterAll(() => pg.close());

const access = async () => (await rows('select distinct user_id from public.supportos_mailbox_access where mailbox_id=$1 order by user_id', [box]))
	.map(({ user_id }) => user_id);

it('turns mail groups into teams and joins a group into the team of the same name', async () => {
	const teams = await rows('select id, name from public.supportos_teams order by name');
	expect(teams.map(({ name }) => name)).toEqual(['VIP-команда', 'Контроль качества', 'Риск и верификация', 'Технический отдел', 'Финансы']);
	expect(teams.find(({ name }) => name === 'Контроль качества').id).toBe(`g${qcGroup.replaceAll('-', '')}`);
	const vip = await rows(`select user_id from public.supportos_team_members where team_id='vip' order by user_id`);
	expect(vip.map(({ user_id }) => user_id)).toEqual([user(1), user(3)]);
	// The ticket teammate now sees the VIP mailbox too, unless excluded from it.
	expect(await access()).toEqual([user(1), user(2)]);
	expect(await rows(`select to_regclass('public.supportos_mail_groups') t`)).toEqual([{ t: null }]);
});

it('takes in active people with the team role and drops them when the role goes', async () => {
	await pg.query(`update public.supportos_teams set role_id='qc' where id='vip'`);
	const members = async () => (await rows(`select user_id, source from public.supportos_team_membership where team_id='vip' order by user_id`));
	expect(await members()).toEqual([
		{ user_id: user(1), source: 'manual' }, { user_id: user(3), source: 'manual' }, { user_id: user(4), source: 'role' }]);
	expect(await access()).toEqual([user(1), user(2), user(4)]);
	await pg.query(`delete from public.supportos_user_roles where user_id=$1`, [user(4)]);
	expect((await members()).map(({ user_id }) => user_id)).toEqual([user(1), user(3)]);
});

it('keeps names unique, links one chat team per team and stays closed to browsers', async () => {
	await expect(pg.query(`insert into public.supportos_teams(id,name) values ('dup',' vip-команда ')`)).rejects.toMatchObject({ code: '23505' });
	await pg.query(`update public.supportos_teams set chatwoot_team_id=7 where id='vip'`);
	await expect(pg.query(`update public.supportos_teams set chatwoot_team_id=7 where id='tech'`)).rejects.toMatchObject({ code: '23505' });
	await pg.query(`delete from public.supportos_teams where id=$1`, [`g${qcGroup.replaceAll('-', '')}`]);
	expect(await access()).toEqual([user(1)]);
	const acl = (await rows(`select
		has_table_privilege('authenticated','public.supportos_teams','select') teams,
		has_table_privilege('authenticated','public.supportos_team_membership','select') membership,
		has_table_privilege('service_role','public.supportos_team_membership','select') server,
		has_table_privilege('service_role','public.supportos_mailbox_team_access','insert') grants`))[0];
	expect(acl).toEqual({ teams: false, membership: false, server: true, grants: true });
});
