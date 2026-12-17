import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';

// Supabase's realtime, vault and cron are stubbed: the test checks what the migration asks of them.
const stubs = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create schema private; create schema realtime; create schema vault; create schema cron;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table realtime.messages(id bigserial primary key, topic text, extension text);
alter table realtime.messages enable row level security;
create table realtime.sent(id bigserial primary key, payload jsonb, event text, topic text, private boolean);
create function realtime.send(payload jsonb, event text, topic text, private boolean) returns void language sql
  as $$ insert into realtime.sent(payload,event,topic,private) values (payload,event,topic,private) $$;
create function realtime.topic() returns text language sql as $$select current_setting('realtime.topic',true)$$;
create table vault.secrets(name text primary key, secret text);
create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(value text, name text) returns uuid language sql
  as $$ insert into vault.secrets values (name, value); select gen_random_uuid() $$;
create table cron.job(jobname text primary key, schedule text, command text);
create function cron.schedule(name text, schedule text, command text) returns bigint language sql
  as $$ insert into cron.job values (name, schedule, command); select 1::bigint $$;
create function cron.unschedule(name text) returns boolean language sql
  as $$ delete from cron.job where jobname = name; select true $$;
create table public.supportos_users(id uuid primary key, status text);
create table public.supportos_mail_threads(id bigserial primary key, subject text);
create table public.supportos_mail_case_messages(id bigserial primary key);
create table public.supportos_zammad_tickets(id bigint primary key, title text);
create table public.supportos_zammad_articles(id bigint primary key);
create table public.supportos_zammad_notices(id bigserial primary key, user_id uuid, title text);
`;

let pg;
let migration;
const active = randomUUID();
const blocked = randomUUID();

beforeAll(async () => {
	pg = new PGlite();
	await pg.exec(stubs);
	await pg.query("insert into supportos_users values ($1,'active'),($2,'blocked')", [active, blocked]);
	migration = await readFile(new URL('../../supabase/migrations/20261217090000_work_background.sql', import.meta.url), 'utf8');
	await pg.exec(migration);
	// Safe to run again: no second secret, one timer, one trigger per table.
	await pg.exec(migration);
}, 30_000);
afterAll(async () => { await pg?.close(); });

const sent = async () => (await pg.query('select payload, event, topic, private from realtime.sent order by id')).rows;

it('keeps one secret and one minute timer, and checks the secret only for the server', async () => {
	expect((await pg.query("select count(*)::int n from vault.secrets where name='work_tick_secret'")).rows[0].n).toBe(1);
	const [job] = (await pg.query("select * from cron.job where jobname='supportos-work-tick'")).rows;
	expect(job.schedule).toBe('* * * * *');
	expect(job.command).toContain('/api/work/tick');
	const [{ secret }] = (await pg.query("select secret from vault.secrets where name='work_tick_secret'")).rows;
	const check = async (value) => (await pg.query('select public.supportos_work_tick_secret_ok($1) ok', [value])).rows[0].ok;
	expect(await check(secret)).toBe(true);
	expect(await check('x'.repeat(30))).toBe(false);
	expect(await check('short')).toBe(false);
	const grants = (await pg.query("select has_function_privilege('authenticated','public.supportos_work_tick_secret_ok(text)','execute') a, has_function_privilege('service_role','public.supportos_work_tick_secret_ok(text)','execute') s")).rows[0];
	expect(grants).toEqual({ a: false, s: true });
});

it('records the last run once per name', async () => {
	await pg.query("select public.supportos_background_run_done('work-tick', true, '{}')");
	await pg.query("select public.supportos_background_run_done('work-tick', false, 'second')");
	const rows = (await pg.query('select name, ok, note from supportos_background_runs')).rows;
	expect(rows).toEqual([{ name: 'work-tick', ok: false, note: 'second' }]);
});

it('sends one bare signal per statement, without any row data', async () => {
	await pg.exec('truncate realtime.sent');
	await pg.exec("insert into supportos_mail_threads(subject) select 'secret subject ' || n from generate_series(1, 50) n");
	await pg.exec("update supportos_zammad_tickets set title = 'x'");
	await pg.exec("insert into supportos_zammad_tickets values (1, 'player@example.test'), (2, 'b')");
	expect(await sent()).toEqual([
		{ payload: { kind: 'mail' }, event: 'work_changed', topic: 'supportos:work', private: true },
		{ payload: { kind: 'tickets' }, event: 'work_changed', topic: 'supportos:work', private: true },
		{ payload: { kind: 'tickets' }, event: 'work_changed', topic: 'supportos:work', private: true },
	]);
});

it('sends a notice only to its person', async () => {
	await pg.exec('truncate realtime.sent');
	await pg.query("insert into supportos_zammad_notices(user_id, title) values ($1, 'Тикет решён')", [active]);
	expect(await sent()).toEqual([{ payload: { kind: 'notice' }, event: 'notice', topic: `supportos:user:${active}`, private: true }]);
});

it('lets only active people listen to the work signals, and each person only to their own notices', async () => {
	await pg.exec("insert into realtime.messages(topic, extension) values ('supportos:work','broadcast'),('supportos:user:" + active + "','broadcast'),('supportos:user:" + blocked + "','broadcast'),('chatwoot:updates','broadcast')");
	await pg.exec('grant usage on schema realtime to authenticated; grant select on realtime.messages to authenticated; grant usage on schema private to authenticated');
	const visible = async (user, topic) => {
		await pg.exec('begin');
		await pg.query("select set_config('request.jwt.claim.sub', $1, true), set_config('realtime.topic', $2, true)", [user, topic]);
		await pg.exec('set local role authenticated');
		const rows = (await pg.query('select topic from realtime.messages where topic = $1', [topic])).rows;
		await pg.exec('rollback');
		return rows.length;
	};
	expect(await visible(active, 'supportos:work')).toBe(1);
	expect(await visible(blocked, 'supportos:work')).toBe(0);
	expect(await visible(active, `supportos:user:${active}`)).toBe(1);
	expect(await visible(active, `supportos:user:${blocked}`)).toBe(0);
});

it('marks a hand-over read once per person and signals the shift', async () => {
	await pg.exec('truncate realtime.sent');
	const [{ id }] = (await pg.query("insert into supportos_shift_handovers(author_id, team_ids, note) values ($1, '{support}', 'n') returning id", [active])).rows;
	await pg.query('select public.supportos_shift_handover_read($1, $2)', [id, blocked]);
	await pg.query('select public.supportos_shift_handover_read($1, $2)', [id, blocked]);
	const [row] = (await pg.query('select read_by from supportos_shift_handovers where id = $1', [id])).rows;
	expect(row.read_by).toEqual([blocked]);
	expect((await sent()).every((item) => item.payload.kind === 'shift')).toBe(true);
	await expect(pg.query("insert into supportos_shift_handovers(author_id, items) values ($1, '{}'::jsonb)", [active])).rejects.toThrow();
});

it('keeps the time a status started while only the note or channels change', async () => {
	const set = (status, note, chats, mail, by = active) => pg.query('select public.supportos_work_status_set($1, $2, $3, $4, $5, $6)', [active, status, note, chats, mail, by]);
	await set('break', 'lunch', null, null);
	const [first] = (await pg.query('select since, chats, mail from supportos_work_status where user_id = $1', [active])).rows;
	expect(first).toMatchObject({ chats: true, mail: true });
	await set('break', 'coffee', null, null);
	// A shift lead takes the person off mail: status and note stay.
	await set(null, null, null, false, blocked);
	const [second] = (await pg.query('select status, note, since, chats, mail, changed_by from supportos_work_status where user_id = $1', [active])).rows;
	expect(second).toMatchObject({ status: 'break', note: 'coffee', chats: true, mail: false, changed_by: blocked });
	expect(second.since).toEqual(first.since);
	await expect(set('sleeping', '', null, null)).rejects.toThrow();
	const grants = (await pg.query("select has_table_privilege('authenticated','public.supportos_work_status','select') a")).rows[0];
	expect(grants.a).toBe(false);
});

it('saves a quality review once and records the manager verdict', async () => {
	const review = { source_key: 'chat:42', source: 'chat', agent_id: active, title: 't', player: 'p', closed_at: '2026-12-16T10:00:00Z', score: 57, flagged: true, criteria: { tone: { verdict: 'fail', note: 'x' } }, summary: 's', topic: 'вывод', model: 'gemini:x' };
	await pg.query('select public.supportos_quality_review_save($1)', [review]);
	await pg.query('select public.supportos_quality_review_save($1)', [{ ...review, score: 100 }]);
	const [row] = (await pg.query("select score, flagged, criteria from supportos_quality_reviews where source_key = 'chat:42'")).rows;
	expect(row).toEqual({ score: 57, flagged: true, criteria: { tone: { verdict: 'fail', note: 'x' } } });
	await pg.query("select public.supportos_quality_verdict('chat:42', 'disagree', 'тон нормальный', $1)", [blocked]);
	const [judged] = (await pg.query("select verdict, verdict_note, verdict_by from supportos_quality_reviews where source_key = 'chat:42'")).rows;
	expect(judged).toEqual({ verdict: 'disagree', verdict_note: 'тон нормальный', verdict_by: blocked });
	await pg.query("select public.supportos_quality_verdict('chat:42', null, 'x', $1)", [blocked]);
	const [cleared] = (await pg.query("select verdict, verdict_note, verdict_by from supportos_quality_reviews where source_key = 'chat:42'")).rows;
	expect(cleared).toEqual({ verdict: null, verdict_note: '', verdict_by: null });
	await expect(pg.query('select public.supportos_quality_review_save($1)', [{ ...review, source_key: 'evil key' }])).rejects.toThrow();
});
