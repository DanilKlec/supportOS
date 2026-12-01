import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { expect, test } from "vitest";

test("announcements are accessible only through the server role and preserve the author label", async () => {
	const pg = new PGlite();
	const id = "00000000-0000-4000-8000-000000000001";
	try {
		await pg.exec(`
			create role anon;
			create role authenticated;
			create role service_role bypassrls;
			alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
			create schema auth;
			create table auth.users(id uuid primary key);
		`);
		await pg.exec(await readFile(new URL(
			"../../supabase/migrations/20261201084100_team_announcements.sql",
			import.meta.url,
		), "utf8"));
		const { rows } = await pg.query(`
			select relrowsecurity as rls,
				has_table_privilege('anon', oid, 'select') as anon_read,
				has_table_privilege('authenticated', oid, 'select') as authenticated_read,
				has_table_privilege('authenticated', oid, 'insert') as authenticated_publish,
				has_table_privilege('service_role', oid, 'select') as server_read,
				has_table_privilege('service_role', oid, 'insert') as server_publish,
				has_table_privilege('service_role', oid, 'update') as server_edit
			from pg_class where oid = 'public.supportos_team_announcements'::regclass
		`);
		expect(rows).toEqual([{
			rls: true, anon_read: false, authenticated_read: false, authenticated_publish: false,
			server_read: true, server_publish: true, server_edit: false,
		}]);
		await pg.query("insert into auth.users values ($1)", [id]);
		await pg.exec("set role service_role");
		await pg.query(
			"insert into public.supportos_team_announcements (id, title, message, author_id, author_name) values ($1, $2, $3, $1, $4)",
			[id, "График", "Проверьте расписание", "Анна"],
		);
		await expect(pg.query(
			"insert into public.supportos_team_announcements (id, title, message, author_name) values (gen_random_uuid(), ' ', 'Текст', 'Анна')",
		)).rejects.toMatchObject({ code: "23514" });
		await pg.exec("reset role");
		await pg.query("delete from auth.users where id = $1", [id]);
		const remaining = await pg.query("select author_id, author_name from public.supportos_team_announcements");
		expect(remaining.rows).toEqual([{ author_id: null, author_name: "Анна" }]);
	} finally {
		await pg.close();
	}
});
