import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { recoverMailboxPage } from './recovery.js';

const pg = new PGlite();
const box = '40000000-0000-4000-8000-000000000081';
const mailbox = { id: box, address: 'qa@example.test', cases_synced_at: '2026-12-12T00:00:00Z' };
const env = {};
const base = '200';
const now = Date.parse('2026-12-17T23:00:00Z');

beforeAll(async () => {
	await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls;
		create schema auth;
		create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb,raw_user_meta_data jsonb,is_anonymous boolean default false);
		create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;`);
	for (const file of [
		'schema.sql', 'migrations/20261119222248_shared_mailboxes.sql', 'migrations/20261204114653_mail_thread_states.sql',
		'migrations/20261215150000_mail_cases.sql', 'migrations/20261218014000_gmail_recovery_checkpoint.sql',
	]) await pg.exec(await readFile(new URL(`../../supabase/${file}`, import.meta.url), 'utf8'));
	await pg.query("insert into public.supportos_mailboxes(id,provider,address,encrypted_token,cases_history_id) values ($1,'gmail','qa@example.test','sealed',$2)", [box, base]);
});

afterAll(() => pg.close());

async function write(_env, path, args) {
	if (path.startsWith('supportos_mail_recovery?')) {
		return (await pg.query('select * from public.supportos_mail_recovery where mailbox_id=$1', [box])).rows;
	}
	if (path.endsWith('supportos_mail_recovery_start')) {
		const { rows } = await pg.query('select public.supportos_mail_recovery_start($1,$2,$3,$4,$5) as result', [
			args.mail_box, args.base_cursor, args.target_cursor, args.span_from, args.span_before,
		]);
		return rows[0].result;
	}
	if (path.endsWith('supportos_mail_recovery_restart')) {
		const { rows } = await pg.query('select public.supportos_mail_recovery_restart($1,$2,$3) as result', [
			args.mail_box, args.target_cursor, args.invalid_token,
		]);
		return rows[0].result;
	}
	if (path.endsWith('supportos_mail_recovery_step')) {
		const { rows } = await pg.query('select public.supportos_mail_recovery_step($1,$2,$3,$4,$5,$6) as result', [
			args.mail_box, args.target_cursor, args.current_page, args.current_token, args.next_token, JSON.stringify(args.items),
		]);
		return rows[0].result;
	}
	throw new Error('Unexpected stub call');
}

test('resumes after an interrupted page, replays safely, and advances Gmail history only after the last page', async () => {
	let fail = true;
	const claim = () => pg.query('select * from public.supportos_mail_cases_claim($1,45)', [box]);
	const history = async () => (await pg.query('select cases_history_id from public.supportos_mailboxes where id=$1', [box])).rows[0].cases_history_id;
	const g = vi.fn(async (path) => {
		const url = new URL(path, 'https://example.test');
		if (url.pathname === '/profile') return { historyId: '999' };
		if (url.pathname === '/threads') {
			expect(url.searchParams.get('labelIds')).toBeNull();
			expect(url.searchParams.get('includeSpamTrash')).toBe('false');
			expect(url.searchParams.get('q')).toBe(`after:${Date.parse('2026-12-11T00:00:00Z') / 1000} before:${now / 1000 + 1}`);
			const token = url.searchParams.get('pageToken');
			if (!token) return { threads: [{ id: 'first' }], nextPageToken: 'A+/:=' };
			expect(token).toBe('A+/:=');
			return { threads: [{ id: 'first' }, { id: 'archived' }] };
		}
		const id = url.pathname.split('/').at(-1);
		if (id === 'archived' && fail) throw Object.assign(new Error('fixture rate limited'), { status: 429 });
		return { messages: [{ id: `m-${id}`, threadId: id, direction: 'in', at: '2026-12-16T11:00:00Z', subject: 'QA' }] };
	});
	const step = () => recoverMailboxPage({ env, mailbox, base, g, now, toItem: (message) => message, write });
	await claim();
	expect(await step()).toMatchObject({ complete: false, changed: [{ gmail_thread_id: 'first' }] });
	expect(await history()).toBe(base);
	await claim();
	await expect(step()).rejects.toMatchObject({ status: 429 });
	expect(await history()).toBe(base);
	expect((await write(env, 'supportos_mail_recovery?')).at(0)).toMatchObject({ pages: 1, page_token: 'A+/:=' });
	const stale = await write(env, 'rpc/supportos_mail_recovery_step', {
		mail_box: box, target_cursor: '999', current_page: 0, current_token: '', next_token: null, items: [],
	});
	expect(stale.accepted).toBe(false);
	fail = false;
	expect(await step()).toMatchObject({ complete: true, changed: [{ gmail_thread_id: 'archived' }] });
	expect(g.mock.calls.filter(([path]) => path === '/profile')).toHaveLength(1);
	expect(await history()).toBe('999');
	expect(await write(env, 'supportos_mail_recovery?')).toEqual([]);
	const messages = (await pg.query('select count(*) as n from public.supportos_mail_case_messages where mailbox_id=$1', [box])).rows[0].n;
	expect(Number(messages)).toBe(2);
});

test('an expired page token restarts inside the same history window without advancing the cursor', async () => {
	await pg.query("update public.supportos_mailboxes set cases_history_id=$2, cases_lock_until=null where id=$1", [box,base]);
	await pg.query('select * from public.supportos_mail_cases_claim($1,45)', [box]);
	const g = vi.fn(async (path) => {
		if (path === '/profile') return { historyId:'1200' };
		if (path.includes('pageToken=')) throw Object.assign(new Error('fixture expired page'), {status:400});
		return { threads:[], nextPageToken:'expired' };
	});
	const step = () => recoverMailboxPage({env, mailbox, base, now, g, toItem:(m)=>m, write});
	expect(await step()).toMatchObject({complete:false});
	await pg.query('select * from public.supportos_mail_cases_claim($1,45)', [box]);
	await expect(step()).rejects.toMatchObject({code:'mail-cases-recovery-pending', lockReleased:true});
	const [state] = await write(env, 'supportos_mail_recovery?');
	expect(state).toMatchObject({target_history_id:'1200', base_history_id:base,restarts:1, pages:0, page_token:''});
	expect(g.mock.calls.filter(([path])=>path==='/profile')).toHaveLength(1);
});

test('compatibility fallback occurs only when the migration is absent', async () => {
	const step = (storageCode) => recoverMailboxPage({
		env, mailbox, base, g: async () => { throw new Error('fixture should not call Gmail'); },
		toItem: (item) => item, write: async () => { throw Object.assign(new Error('fixture storage'), { storageCode }); },
	});
	await expect(step('PGRST205')).resolves.toBeNull();
	await expect(step('42501')).rejects.toMatchObject({ storageCode: '42501' });
});
