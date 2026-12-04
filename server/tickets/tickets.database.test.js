import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';

const pg = new PGlite();
const user = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

beforeAll(async () => {
	await pg.exec(`create role anon;create role authenticated;create role service_role bypassrls;
		create schema auth;
		create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb,raw_user_meta_data jsonb,is_anonymous boolean default false);
		create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
		grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;`);
	await pg.exec(`insert into auth.users(id,email) select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'f'||n||'@example.test' from generate_series(1,2) n`);
	for (const path of ['schema.sql', 'migrations/20261204115916_tickets.sql'])
		await pg.exec(await readFile(new URL(`../../supabase/${path}`, import.meta.url), 'utf8'));
	await pg.exec(`insert into public.supportos_users(id,email,display_name,status)
		select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'f'||n||'@example.test','Agent '||n,'active' from generate_series(1,2) n
		on conflict (id) do nothing`);
});
afterAll(() => pg.close());

it('seeds the teams and numbers tickets in order', async () => {
	expect((await pg.query('select id from public.supportos_ticket_teams order by id')).rows.map(({ id }) => id))
		.toEqual(['finance', 'risk', 'tech', 'vip']);
	const insert = `insert into public.supportos_tickets(type,team_id,title,player,source_kind,source,author_id)
		values ('account_closure','vip',$1,'{"login":"Player1"}','chat','{"conversationId":7}',$2) returning number`;
	const first = (await pg.query(insert, ['Закрыть аккаунт', user(1)])).rows[0].number;
	const second = (await pg.query(insert, ['Ещё запрос', user(2)])).rows[0].number;
	expect(Number(second)).toBe(Number(first) + 1);
});

it('rejects unknown statuses, teams and oversized titles', async () => {
	await expect(pg.query(`insert into public.supportos_tickets(type,team_id,title,status) values ('other','vip','x','lost')`)).rejects.toThrow();
	await expect(pg.query(`insert into public.supportos_tickets(type,team_id,title) values ('other','nobody','x')`)).rejects.toThrow();
	await expect(pg.query(`insert into public.supportos_tickets(type,team_id,title) values ('other','vip',repeat('x',201))`)).rejects.toThrow();
});

it('keeps ticket tables closed to browser roles and events append-only', async () => {
	const grants = (await pg.query(`select table_name, grantee, privilege_type from information_schema.role_table_grants
		where table_name like 'supportos_ticket%' and grantee in ('anon','authenticated','service_role') order by 1,2,3`)).rows;
	expect(grants.every(({ grantee }) => grantee === 'service_role')).toBe(true);
	expect(grants.filter(({ table_name }) => table_name === 'supportos_ticket_events').map(({ privilege_type }) => privilege_type))
		.toEqual(['INSERT', 'SELECT']);
});
