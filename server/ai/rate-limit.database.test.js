import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";

it("limits AI generations per user and window and keeps the counters server-only", async () => {
	const pg = new PGlite();
	const first = "11111111-1111-4111-8111-111111111111";
	const second = "22222222-2222-4222-8222-222222222222";
	try {
		await pg.exec(
			"create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);",
		);
		await pg.query("insert into auth.users(id) values($1),($2)", [first, second]);
		await pg.exec(await readFile(new URL("../../supabase/migrations/20261202230000_ai_rate_limit.sql", import.meta.url), "utf8"));
		const take = async (actor, perMinute = 2, perHour = 100) =>
			(await pg.query("select public.supportos_ai_take_quota($1,$2,$3) r", [actor, perMinute, perHour])).rows[0].r;

		expect(await take(first)).toEqual({ allowed: true, retry_after: 0 });
		expect(await take(first)).toEqual({ allowed: true, retry_after: 0 });
		const refused = await take(first);
		expect(refused.allowed).toBe(false);
		expect(refused.retry_after).toBeGreaterThan(0);
		expect(refused.retry_after).toBeLessThanOrEqual(60);
		// Another user has their own quota.
		expect((await take(second)).allowed).toBe(true);
		// Refused requests are not counted.
		const counts = (await pg.query("select window_kind, request_count from public.supportos_ai_rate_windows where user_id=$1 order by window_kind", [first])).rows;
		expect(counts).toEqual([
			{ window_kind: "hour", request_count: 2 },
			{ window_kind: "minute", request_count: 2 },
		]);
		// The hourly window is enforced too.
		const hourly = await take(second, 100, 1);
		expect(hourly.allowed).toBe(false);
		expect(hourly.retry_after).toBeLessThanOrEqual(3600);
		// Finished windows are dropped on the user's next request.
		await pg.query("update public.supportos_ai_rate_windows set window_start = window_start - interval '3 hours' where user_id=$1", [first]);
		expect((await take(first)).allowed).toBe(true);
		expect((await pg.query("select count(*)::int n from public.supportos_ai_rate_windows where user_id=$1", [first])).rows[0].n).toBe(2);

		await pg.exec("set role authenticated");
		await expect(take(first)).rejects.toThrow("permission denied");
		await expect(pg.query("select * from public.supportos_ai_rate_windows")).rejects.toThrow("permission denied");
	} finally {
		await pg.close();
	}
}, 30000);
