import { afterEach, expect, test, vi } from 'vitest';
import { caseItem, caseQuery, casesSyncIsIncomplete, refreshCases, senderOf, summarizeCases, syncMailboxCases } from './cases.js';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const env = { SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test-only' };
const box = '40000000-0000-4000-8000-000000000001';
const header = (name, value) => ({ name, value });
const message = (id, labels, from, extra = {}) => ({
	id, threadId: extra.threadId ?? 't1', labelIds: labels, internalDate: '1765800000000', snippet: 'Где мой &quot;вывод&quot;?',
	payload: { headers: [header('From', from), header('Subject', 'Вывод средств'), header('To', 'support@example.test')] },
});

test('a letter from a player is incoming, ours and spam are told apart', () => {
	expect(senderOf('"Иван Петров" <Ivan@Example.test>')).toEqual({ email: 'ivan@example.test', name: 'Иван Петров' });
	expect(caseItem(message('m1', ['INBOX', 'UNREAD'], 'Иван <ivan@example.test>'), 'support@example.test')).toEqual({
		id: 'm1', threadId: 't1', direction: 'in', at: '2025-12-15T12:00:00.000Z',
		subject: 'Вывод средств', email: 'ivan@example.test', name: 'Иван', snippet: 'Где мой "вывод"?', to: 'support@example.test',
	});
	expect(caseItem(message('m2', ['SENT'], 'support@example.test'), 'support@example.test')).toMatchObject({ direction: 'out' });
	// A letter the team sent from another client still counts as our answer.
	expect(caseItem(message('m3', ['INBOX'], 'Support <SUPPORT@example.test>'), 'support@example.test')).toMatchObject({ direction: 'out' });
	expect(caseItem(message('m4', ['SPAM'], 'x@example.test'), 'support@example.test')).toBeNull();
	expect(caseItem(message('m5', ['DRAFT'], 'support@example.test'), 'support@example.test')).toBeNull();
});

test('queue filters become PostgREST conditions', () => {
	const tag = '70000000-0000-4000-8000-000000000001';
	const { query } = caseQuery([box], new URLSearchParams({ status: 'new', tag, q: 'ivan@example' }), 'me');
	expect(Object.fromEntries(query)).toMatchObject({
		status: 'eq.open', reply_count: 'eq.0', tag_ids: `cs.{${tag}}`, mailbox_id: `in.(${box})`, first_inbound_at: 'not.is.null',
		or: '(subject.ilike."*ivan@example*",player_email.ilike."*ivan@example*",player_name.ilike."*ivan@example*")',
	});
	expect(Object.fromEntries(caseQuery([box], new URLSearchParams({ q: '#42' }), 'me').query).or).toContain('case_number.eq.42');
	expect(() => caseQuery([box], new URLSearchParams({ status: 'deleted' }), 'me')).toThrow('Неизвестный фильтр');
	const active = caseQuery([box], new URLSearchParams({ status: 'active', size: '200' }), 'me');
	expect(Object.fromEntries(active.query)).toMatchObject({ status: 'in.(open,pending)', limit: '201' });
	expect(() => caseQuery([box], new URLSearchParams({ size: '500' }), 'me')).toThrow('размер страницы');
});

function backend({ cursor, history, ingest = [], listThreads, readThread, syncedAt }) {
	const calls = [];
	calls.pages = [];
	vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
		const target = new URL(url);
		calls.push(`${options.method ?? 'GET'} ${target.pathname.replace(/^\/(rest\/v1|gmail\/v1\/users\/me)\//, '')}`);
		if (target.pathname.endsWith('supportos_mail_recovery')) return Response.json({ code: 'PGRST205' }, { status: 404 });
		if (target.pathname.endsWith('rpc/supportos_mail_cases_claim')) return Response.json([{ claimed: true, cursor }]);
		if (target.pathname.endsWith('rpc/supportos_mail_cases_ingest')) {
			calls.payload = JSON.parse(options.body);
			return Response.json(ingest);
		}
		if (target.pathname.endsWith('supportos_mail_case_messages')) return Response.json([{ gmail_message_id: 'seen' }]);
		if (target.pathname.endsWith('/history')) return history();
		if (target.pathname.endsWith('/profile')) return Response.json({ historyId: '900' });
		if (target.pathname.endsWith('/threads')) {
			calls.pages.push(Object.fromEntries(target.searchParams));
			return listThreads ? listThreads(target.searchParams.get('pageToken')) : Response.json({ threads: [{ id: 't9' }] });
		}
		if (target.pathname.endsWith('supportos_mailboxes') && target.searchParams.get('select') === 'cases_synced_at')
			return Response.json([{ cases_synced_at: syncedAt ?? null }]);
		if (target.pathname.includes('/threads/') && readThread) return readThread(target.pathname.split('/').at(-1));
		if (target.pathname.endsWith('/threads/t9')) return Response.json({ messages: [message('b1', ['INBOX'], 'p@example.test', { threadId: 't9' }), message('b2', ['SENT'], 'support@example.test', { threadId: 't9' })] });
		const id = target.pathname.split('/').at(-1);
		return Response.json(message(id, ['INBOX'], 'Игрок <p@example.test>', { threadId: 't2' }));
	}));
	return calls;
}

const mailbox = () => ({ id: box, address: 'support@example.test', encrypted_token: 'sealed' });
const token = async () => 'access';

test('new history messages become cases and the cursor moves to the newest history record', async () => {
	const calls = backend({
		cursor: '500',
		history: () => Response.json({ historyId: '520', history: [
			{ id: '510', messagesAdded: [{ message: { id: 'new1', threadId: 't2', labelIds: ['INBOX'] } }, { message: { id: 'seen', threadId: 't2', labelIds: ['INBOX'] } }] },
			{ id: '515', messagesAdded: [{ message: { id: 'junk', threadId: 't3', labelIds: ['SPAM'] } }] },
		] }),
		ingest: [{ gmail_thread_id: 't2', case_number: 7, created: true }],
	});
	const created = await syncMailboxCases(env, {}, mailbox(), { tokenFor: token });
	expect(created).toEqual([expect.objectContaining({ gmail_thread_id: 't2', case_number: 7, address: 'support@example.test' })]);
	expect(calls.payload).toMatchObject({ mail_box: box, new_cursor: '520', items: [expect.objectContaining({ id: 'new1', direction: 'in', email: 'p@example.test' })] });
	expect(calls.payload.items).toHaveLength(1);
	expect(calls).not.toContain('GET messages/junk');
});

test('a mailbox without a cursor, or with a lost history, starts from the letters of the last days', async () => {
	let calls = backend({ cursor: null, history: () => { throw new Error('not called'); } });
	await syncMailboxCases(env, {}, mailbox(), { tokenFor: token });
	expect(calls.payload.new_cursor).toBe('900');
	expect(calls.payload.items.map(({ id, direction }) => `${id}:${direction}`)).toEqual(['b1:in', 'b2:out']);

	calls = backend({ cursor: '1', history: () => new Response('{}', { status: 404 }) });
	await syncMailboxCases(env, {}, mailbox(), { tokenFor: token });
	expect(calls.payload.new_cursor).toBe('900');
});

test('expired history recovers all 41 inbox threads without repeating a row across pages', async () => {
	const threads = Array.from({ length: 41 }, (_, index) => ({ id: `t${index + 1}` }));
	const rangeStart = new Date(Date.now() - 10 * 86_400_000);
	const calls = backend({
		cursor: '1',
		history: () => new Response('{}', { status: 404 }),
		syncedAt: rangeStart.toISOString(),
		listThreads: (page) => Response.json(page
			? { threads: [threads[39], threads[40]] }
			: { threads: threads.slice(0, 40), nextPageToken: 'second/+?' }),
		readThread: (id) => Response.json({ messages: [message(`m_${id}`, ['INBOX'], 'qa@example.test', { threadId: id })] }),
	});
	await syncMailboxCases(env, {}, mailbox(), { tokenFor: token });
	expect(calls.pages).toHaveLength(2);
	expect(calls.pages[0]).toMatchObject({
		labelIds: 'INBOX', fields: 'nextPageToken,threads(id)',
		q: `after:${Math.floor((+rangeStart - 86_400_000) / 1000)}`,
	});
	expect(calls.pages[1].pageToken).toBe('second/+?');
	expect(calls.payload.new_cursor).toBe('900');
	expect(calls.payload.items).toHaveLength(41);
	expect(calls.payload.items.at(-1)).toMatchObject({ id: 'm_t41', threadId: 't41' });
	expect(calls.filter((call) => call === 'GET threads/t40')).toHaveLength(1);
	expect(calls.indexOf('GET profile')).toBeLessThan(calls.indexOf('GET threads'));
});

test.each(['failed', 'repeated'])('an incomplete recovery (%s page) never commits a new cursor', async (problem) => {
	const calls = backend({
		cursor: '1',
		history: () => new Response('{}', { status: 404 }),
		listThreads: (page) => page && problem === 'failed'
			? new Response('{}', { status: 500 })
			: Response.json({ threads: [{ id: 't9' }], nextPageToken: 'second' }),
	});
	const target = { ...mailbox(), cases_history_id: '1' };
	await expect(syncMailboxCases(env, {}, target, { tokenFor: token })).rejects.toThrow();
	expect(target.cases_history_id).toBe('1');
	expect(calls.payload).toBeUndefined();
	expect(calls).toContain('PATCH supportos_mailboxes');
});

test('a failed sync gives the turn back', async () => {
	const calls = backend({ cursor: '500', history: () => new Response('{}', { status: 500 }) });
	await expect(syncMailboxCases(env, {}, mailbox(), { tokenFor: token })).rejects.toThrow();
	expect(calls).toContain('PATCH supportos_mailboxes');
});

test('sync status distinguishes a known empty inbox from incomplete mailbox data', () => {
	const now = Date.parse('2026-12-15T12:30:00Z');
	const fresh = { cases_history_id: '42', history_id: '42', cases_synced_at: '2026-12-15T12:29:00Z' };
	expect(casesSyncIsIncomplete(fresh, now)).toBe(false);
	expect(casesSyncIsIncomplete({ ...fresh, history_id: null }, now)).toBe(false);
	expect(casesSyncIsIncomplete({ ...fresh, history_id: '1' }, now)).toBe(false);
	for (const change of [
		{ auth_status: 'reconnect' }, { cases_history_id: null }, { history_id: '43' },
		{ cases_synced_at: 'invalid' }, { cases_synced_at: '2026-12-15T12:14:59Z' }, { cases_sync_incomplete: true },
	]) expect(casesSyncIsIncomplete({ ...fresh, ...change }, now)).toBe(true);
});

test('a successful sync reports the checkpoint immediately to this request', async () => {
	backend({ cursor: '500', history: () => Response.json({ historyId: '520' }) });
	const target = { ...mailbox(), history_id: '520', cases_sync_incomplete: true };
	await syncMailboxCases(env, {}, target, { tokenFor: token });
	expect(target).toMatchObject({ cases_history_id: '520', cases_sync_incomplete: false });
	expect(casesSyncIsIncomplete(target)).toBe(false);
});

test('only mailboxes whose Gmail moved are synced, and a failure does not stop the others', async () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	const synced = [];
	const boxes = [
		{ id: 'a', encrypted_token: 'x', history_id: '5', cases_history_id: '5', cases_synced_at: new Date().toISOString() },
		{ id: 'b', encrypted_token: 'x', history_id: '6', cases_history_id: '5', cases_synced_at: new Date().toISOString() },
		{ id: 'c', encrypted_token: 'x', history_id: '6', cases_history_id: null },
		{ id: 'd', encrypted_token: 'x', auth_status: 'reconnect' },
	];
	await refreshCases(env, {}, boxes, {
		probe: async () => true,
		sync: async (_env, _cfg, box) => { synced.push(box.id); if (box.id === 'b') throw new Error('Gmail down'); },
	});
	expect(synced.sort()).toEqual(['b', 'c']);
	expect(boxes[1].cases_sync_incomplete).toBe(true);
});

test('analytics: first response, days, tags, mailboxes and agents', () => {
	const tag = { id: 'tag1', name: 'Вывод', color: 1 };
	const result = summarizeCases({
		from: '2026-12-13T09:00:00.000Z', to: '2026-12-15T09:00:00.000Z', tags: [tag],
		mailboxes: new Map([[box, { address: 'support@example.test' }]]), people: new Map([['u1', 'Аня']]),
		cases: [
			{ mailbox_id: box, status: 'closed', tag_ids: ['tag1'], first_inbound_at: '2026-12-14T10:00:00Z', first_reply_at: '2026-12-14T10:30:00Z', first_reply_by: 'u1' },
			{ mailbox_id: box, status: 'open', tag_ids: ['tag1'], first_inbound_at: '2026-12-14T11:00:00Z', first_reply_at: '2026-12-14T13:00:00Z', first_reply_by: 'u1' },
			{ mailbox_id: box, status: 'open', tag_ids: [], first_inbound_at: '2026-12-15T08:00:00Z', first_reply_at: null },
		],
		replies: [{ sender_id: 'u1', sent_at: '2026-12-14T10:30:00Z' }, { sender_id: 'u1', sent_at: '2026-12-14T13:00:00Z' }],
		closed: [{ closed_at: '2026-12-14T12:00:00Z', closed_by: 'u1' }],
		backlog: [{ status: 'open', reply_count: 0, first_inbound_at: '2026-12-15T08:00:00Z' }, { status: 'pending', reply_count: 1, first_inbound_at: '2026-12-14T11:00:00Z' }],
	});
	expect(result.totals).toEqual({ received: 3, answered: 2, replies: 2, closed: 1 });
	expect(result.firstResponse).toEqual({ count: 2, median: 30, p90: 120, average: 75 });
	expect(result.waiting).toMatchObject({ new: 1, pending: 1, oldestNew: '2026-12-15T08:00:00Z' });
	expect(result.days.map(({ day, received }) => `${day}:${received}`)).toEqual(['2026-12-13:0', '2026-12-14:2', '2026-12-15:1']);
	expect(result.tags).toEqual([{ id: 'tag1', name: 'Вывод', color: 1, cases: 2, open: 1 }]);
	expect(result.mailboxes).toEqual([{ id: box, address: 'support@example.test', received: 3, answered: 2, firstResponse: 30 }]);
	expect(result.agents).toEqual([{ id: 'u1', name: 'Аня', replies: 2, closed: 1, firstReplies: 2, slaBreached: 0, rated: { good: 0, bad: 0 } }]);
});

test('analytics: late first answers in working time, by person and team, and players\' ratings', () => {
	const result = summarizeCases({
		from: '2026-12-13T00:00:00.000Z', to: '2026-12-15T12:00:00.000Z', tags: [],
		mailboxes: new Map([[box, { address: 'support@example.test' }]]), people: new Map([['u1', 'Аня'], ['u2', 'Олег']]),
		teams: new Map([['kyc', 'KYC']]),
		sla: { minutes: 30, hours: { days: [1, 2, 3, 4, 5], from: 9, to: 18, timeZone: 'UTC' } },
		ratings: { good: 3, bad: 1, byAgent: new Map([['u2', { good: 3, bad: 1 }]]) },
		cases: [
			// Saturday night, answered Monday 09:10: 10 working minutes, on time.
			{ mailbox_id: box, status: 'open', tag_ids: [], first_inbound_at: '2026-12-12T23:00:00Z', first_reply_at: '2026-12-14T09:10:00Z', first_reply_by: 'u1' },
			// Monday 10:00, answered 11:00: late.
			{ mailbox_id: box, status: 'open', tag_ids: [], team_id: 'kyc', first_inbound_at: '2026-12-14T10:00:00Z', first_reply_at: '2026-12-14T11:00:00Z', first_reply_by: 'u1' },
			// Tuesday 11:50, not answered at 12:00: still within the target.
			{ mailbox_id: box, status: 'open', tag_ids: [], first_inbound_at: '2026-12-15T11:50:00Z', first_reply_at: null },
		],
		replies: [], closed: [], backlog: [],
	});
	expect(result.sla).toEqual({ minutes: 30, met: 1, breached: 1, teams: [{ id: 'kyc', name: 'KYC', met: 0, breached: 1 }] });
	expect(result.ratings).toEqual({ good: 3, bad: 1 });
	expect(result.agents.find((row) => row.id === 'u1')).toMatchObject({ slaBreached: 1 });
	expect(result.agents.find((row) => row.id === 'u2')).toMatchObject({ name: 'Олег', rated: { good: 3, bad: 1 } });
});


test('history catch-up saves only its processed cursor and defers worker success when more pages remain', async () => {
 let batch = 0;
 const calls = backend({ cursor:'300', history: () => {
  const current = String(301 + batch++);
  return Response.json({historyId:'999', nextPageToken:'more'+current, history:[{id:current, messagesAdded:[{message:{id:'m'+current,threadId:'t2',labelIds:['INBOX']}}]}]});
 } });
 await expect(syncMailboxCases(env, {}, mailbox(), {tokenFor:token, throwIfBusy:true})).rejects.toMatchObject({code:'mail-cases-recovery-pending'});
 expect(batch).toBe(5);
 expect(calls.payload.new_cursor).toBe('305');
 expect(calls.payload.items).toHaveLength(5);
});
