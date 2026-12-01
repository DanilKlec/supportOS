import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { expect, test } from "vitest";

test("VIP mappings are private, alias identities cannot be reused, and only the enabled flag is editable", async () => {
	const db = new PGlite();
	const agent = "00000000-0000-4000-8000-000000000001";
	const account = "a".repeat(64);
	try {
		await db.exec(`
			create role anon;
			create role authenticated;
			create role service_role bypassrls;
			alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
			create schema auth;
			create table auth.users (id uuid primary key);
		`);
		await db.exec(await readFile(new URL(
			"../../supabase/migrations/20261201112352_chatwoot_vip_profiles.sql",
			import.meta.url,
		), "utf8"));
		await db.exec(await readFile(new URL(
			"../../supabase/migrations/20261201112832_chatwoot_vip_profile_credentials.sql",
			import.meta.url,
		), "utf8"));
		const { rows } = await db.query(`
			select relrowsecurity as rls, has_table_privilege('authenticated', oid, 'select') as staff_read,
				has_column_privilege('service_role', oid, 'operator_user_id', 'update') as change_owner,
				has_column_privilege('service_role', oid, 'enabled', 'update') as toggle,
				has_column_privilege('authenticated', oid, 'sealed_token', 'select') as staff_read_secret,
				has_column_privilege('service_role', oid, 'sealed_token', 'update') as rotate
			from pg_class where oid = 'public.supportos_chatwoot_vip_profiles'::regclass
		`);
		expect(rows).toEqual([{ rls: true, staff_read: false, change_owner: false, toggle: true, staff_read_secret: false, rotate: true }]);
		await db.query("insert into auth.users values ($1)", [agent]);
		await db.exec("set role service_role");
		const insert = (aliasId) => db.query(
			"insert into supportos_chatwoot_vip_profiles (account_key, team_id, operator_user_id, operator_agent_id, vip_agent_id) values ($1, 7, $2, 12, $3)",
			[account, agent, aliasId],
		);
		await insert(93);
		await expect(insert(94)).rejects.toMatchObject({ code: "23505" });
		await db.exec("update supportos_chatwoot_vip_profiles set enabled = false where vip_agent_id = 93");
		await expect(insert(93)).rejects.toMatchObject({ code: "23505" });
		await insert(94);
	} finally {
		await db.close();
	}
});

test("locks ready VIP aliases per owner and chat, rejects changing the choice, and allows several profiles", async () => {
	const db = new PGlite();
	const first = "00000000-0000-4000-8000-000000000001";
	const second = "00000000-0000-4000-8000-000000000002";
	const account = "b".repeat(64);
	try {
		await db.exec(`
			create role anon;
			create role authenticated;
			create role service_role bypassrls;
			create schema auth;
			create table auth.users (id uuid primary key);
		`);
		for (const file of ["20261201112352_chatwoot_vip_profiles.sql", "20261201112832_chatwoot_vip_profile_credentials.sql", "20261201120502_chatwoot_vip_chat_identity.sql"]) {
			await db.exec(await readFile(new URL(`../../supabase/migrations/${file}`, import.meta.url), "utf8"));
		}
		await db.query("insert into auth.users values ($1), ($2)", [first, second]);
		await db.exec("set role service_role");
		await db.query(`
			insert into public.supportos_chatwoot_vip_profiles (account_key, team_id, operator_user_id, operator_agent_id, vip_agent_id, ready)
			values ($1, 7, $2, 12, 93, true), ($1, 7, $2, 12, 94, false), ($1, 7, $3, 13, 95, true)
		`, [account, first, second]);
		const choose = (userId, chat, profile) => db.query(
			"select public.supportos_choose_vip_chat_identity($1, $2, $3, $4) as ok",
			[account, userId, chat, profile],
		);
		await expect(choose(first, 21, 94)).rejects.toMatchObject({ code: "23514" });
		await expect(choose(first, 21, 95)).rejects.toMatchObject({ code: "23514" });
		await db.exec("update public.supportos_chatwoot_vip_profiles set edit_until = now() + interval '1 minute' where vip_agent_id = 93");
		await expect(choose(first, 21, 93)).rejects.toMatchObject({ code: "23514" });
		await db.exec("update public.supportos_chatwoot_vip_profiles set edit_until = null, ready = true where vip_agent_id in (93, 94)");
		expect((await choose(first, 21, 93)).rows).toEqual([{ ok: true }]);
		expect((await choose(first, 21, 93)).rows).toEqual([{ ok: true }]);
		expect((await choose(first, 21, 94)).rows).toEqual([{ ok: false }]);
		expect((await choose(first, 22, 94)).rows).toEqual([{ ok: true }]);
		expect((await choose(second, 21, 95)).rows).toEqual([{ ok: true }]);
		expect((await db.query("select count(*)::int as count from public.supportos_chatwoot_vip_profiles where locked_at is not null")).rows).toEqual([{ count: 3 }]);
		expect((await db.query(`select has_function_privilege('authenticated', 'public.supportos_choose_vip_chat_identity(text, uuid, bigint, bigint)', 'execute') as allowed`)).rows).toEqual([{ allowed: false }]);
	} finally {
		await db.close();
	}
});
