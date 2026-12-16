import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checkedBaseUrl, openSecret, sealSecret, validSignature } from './client.js';
import { asAgent, headerText, signed, ticketSource, findProject } from './index.js';
import { breachedSla, median, productivity } from './stats.js';
import { articleRow, ticketRow } from './sync.js';

const env = { SUPABASE_SERVICE_ROLE_KEY: 'service-key-for-tests' };
const states = new Map([
	[1, { id: 1, name: 'new', type: 'new' }],
	[2, { id: 2, name: 'open', type: 'open' }],
	[4, { id: 4, name: 'closed', type: 'closed' }],
]);

describe('zammad credentials', () => {
	it('seals and opens a token for one purpose only', () => {
		const sealed = sealSecret(env, 'abc-token', 'zammad-token');
		expect(sealed).not.toContain('abc-token');
		expect(openSecret(env, sealed, 'zammad-token')).toBe('abc-token');
		expect(openSecret(env, sealed, 'zammad-webhook')).toBeNull();
		expect(openSecret({ SUPABASE_SERVICE_ROLE_KEY: 'other' }, sealed, 'zammad-token')).toBeNull();
	});

	it('accepts only a public https address', () => {
		expect(checkedBaseUrl('https://acme.zammad.com/')).toBe('https://acme.zammad.com');
		for (const bad of ['http://acme.zammad.com', 'https://localhost', 'https://10.0.0.1', 'https://a.zammad.com/?x=1', 'nonsense'])
			expect(() => checkedBaseUrl(bad)).toThrow();
	});

	it('checks the webhook signature over the raw body', () => {
		const raw = Buffer.from('{"ticket":{"id":5}}');
		const good = createHmac('sha256', 'secret').update(raw).digest('hex');
		expect(validSignature('secret', raw, { 'x-hub-signature-256': `sha256=${good}` })).toBe(true);
		expect(validSignature('secret', raw, { 'x-hub-signature-256': 'sha256=00' })).toBe(false);
		const sha1 = createHmac('sha1', 'secret').update(raw).digest('hex');
		expect(validSignature('secret', raw, { 'x-hub-signature': `sha1=${sha1}` })).toBe(true);
		expect(validSignature(null, raw, { 'x-hub-signature': `sha1=${sha1}` })).toBe(false);
		expect(validSignature('secret', raw, {})).toBe(false);
	});
});

describe('zammad copy', () => {
	it('maps a ticket and treats user 1 as nobody', () => {
		const row = ticketRow({
			id: 7, number: '31001', title: 'Вывод', state_id: 2, state: 'open', priority_id: 3, group_id: 2, owner_id: 1,
			customer_id: 9, customer: 'Player@Example.com', create_article_type: 'email', article_count: 2,
			created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T11:00:00Z',
		}, states, ['vip']);
		expect(row).toMatchObject({ id: 7, state: 'open', state_type: 'open', owner_id: null, customer_email: 'player@example.com', channel: 'email', tags: ['vip'] });
	});

	it('turns HTML messages into plain text', () => {
		const row = articleRow({ id: 1, ticket_id: 7, sender: 'Agent', type: 'email', internal: false, content_type: 'text/html', body: '<p>Здравствуйте,<br>деньги <b>отправлены</b></p><img src="x">', created_at: '2026-12-01T10:05:00Z' });
		expect(row.body).toBe('Здравствуйте,\nденьги отправлены');
	});

});

describe('productivity', () => {
	const day = Date.parse('2026-12-01T00:00:00Z');
	const h = (hours) => new Date(day + hours * 3_600_000).toISOString();
	const tickets = [
		{ id: 1, group_id: 10, owner_id: 3, state_type: 'closed', created_at: h(1), close_at: h(5), first_response_at: h(1.5), first_response_escalation_at: h(2), close_escalation_at: null },
		{ id: 2, group_id: 10, owner_id: 4, state_type: 'open', created_at: h(2), close_at: null, first_response_at: h(4), first_response_escalation_at: h(3), close_escalation_at: null },
		{ id: 3, group_id: 20, owner_id: null, state_type: 'new', created_at: h(3), close_at: null, first_response_at: null, first_response_escalation_at: null, close_escalation_at: null },
		{ id: 4, group_id: 10, owner_id: 3, state_type: 'closed', created_at: h(-30), close_at: h(-20), first_response_at: h(-29), first_response_escalation_at: null, close_escalation_at: null },
	];
	const articles = [
		{ ticket_id: 1, sender: 'Agent', internal: false, created_by_id: 3, created_at: h(1.5) },
		{ ticket_id: 1, sender: 'Agent', internal: true, created_by_id: 4, created_at: h(1.6) },
		{ ticket_id: 2, sender: 'Agent', internal: false, created_by_id: 4, created_at: h(4) },
		{ ticket_id: 2, sender: 'Customer', internal: false, created_by_id: 9, created_at: h(2) },
		{ ticket_id: 4, sender: 'Agent', internal: false, created_by_id: 3, created_at: h(-21) },
	];
	const result = productivity({
		tickets, articles, events: [{ ticket_id: 2, kind: 'reopen', at: h(6) }],
		users: [{ id: 3, name: 'Мария', email: 'm@x', agent: true, user_id: 'u3' }, { id: 4, name: 'Айдар', email: 'a@x', agent: true, user_id: null }],
		groups: [{ id: 10, team_id: 'support' }, { id: 20, team_id: null }],
		teams: [{ id: 'support', name: 'Поддержка' }],
		from: day, to: day + 86_400_000, now: day + 10 * 3_600_000, tz: 'UTC',
	});

	it('counts the period totals and the period before', () => {
		expect(result.totals).toMatchObject({ created: 3, closed: 1, replies: 2, notes: 1, slaBreaches: 1, reopened: 1, openNow: 2, unassignedOpen: 1 });
		expect(result.totals.frtMedianMin).toBe(75);
		expect(result.totals.resolutionMedianMin).toBe(240);
		expect(result.before).toMatchObject({ closed: 1, replies: 1 });
	});

	it('credits the first reply to whoever wrote it', () => {
		const maria = result.agents.find((agent) => agent.id === 3);
		const aidar = result.agents.find((agent) => agent.id === 4);
		expect(maria).toMatchObject({ closed: 1, replies: 1, firstResponses: 1, frtMedianMin: 30, userId: 'u3' });
		expect(maria.before.closed).toBe(1);
		expect(aidar).toMatchObject({ replies: 1, notes: 1, touched: 2, firstResponses: 1, frtMedianMin: 120, slaBreaches: 1, reopened: 1, openNow: 1 });
	});

	it('rolls tickets up to teams through their groups', () => {
		expect(result.teams).toEqual([expect.objectContaining({ id: 'support', name: 'Поддержка', closed: 1, created: 2 })]);
	});

	it('lays replies out by day and hour', () => {
		expect(result.daily).toEqual([{ date: '2026-12-01', created: 3, closed: 1, replies: 2 }]);
		expect(result.heatmap[1][1]).toBe(1);
		expect(result.heatmap[1][4]).toBe(1);
	});

	it('limits every figure to one team and lists only who worked on its tickets', () => {
		const only = productivity({
			tickets, articles, events: [{ ticket_id: 2, kind: 'reopen', at: h(6) }],
			users: [{ id: 3, name: 'Мария', email: 'm@x', agent: true }, { id: 4, name: 'Айдар', email: 'a@x', agent: true }, { id: 5, name: 'Idle', email: 'i@x', agent: true }],
			groups: [{ id: 10, team_id: 'support' }, { id: 20, team_id: 'kyc' }],
			teams: [{ id: 'support', name: 'Поддержка' }, { id: 'kyc', name: 'KYC' }, { id: 'risk', name: 'Risk' }],
			team: 'kyc', from: day, to: day + 86_400_000, now: day + 10 * 3_600_000, tz: 'UTC',
		});
		expect(only.totals).toMatchObject({ created: 1, closed: 0, replies: 0, openNow: 1, unassignedOpen: 1 });
		expect(only.agents).toEqual([]);
		expect([...only.teamList].sort((a, b) => a.id.localeCompare(b.id))).toEqual([
			{ id: 'kyc', name: 'KYC' },
			{ id: 'support', name: 'Поддержка' },
		]);
		expect(only.team).toBe('kyc');
		expect(result.agents.map((agent) => agent.id)).toEqual([3, 4]);
	});

	it('shows one agent their own totals, days and hours', () => {
		const maria = productivity({
			tickets, articles, events: [],
			users: [{ id: 3, name: 'Мария', email: 'm@x', agent: true, user_id: 'u3' }, { id: 4, name: 'Айдар', email: 'a@x', agent: true }],
			groups: [{ id: 10, team_id: 'support' }, { id: 20, team_id: null }],
			teams: [], agent: 3, from: day, to: day + 86_400_000, now: day + 10 * 3_600_000, tz: 'UTC',
		});
		expect(maria.totals).toMatchObject({ closed: 1, replies: 1, firstResponses: 1, frtMedianMin: 30, unassignedOpen: 0 });
		expect(maria.before.closed).toBe(1);
		expect(maria.daily).toEqual([{ date: '2026-12-01', created: 1, closed: 1, replies: 1 }]);
		expect(maria.agentList).toEqual([{ id: 4, name: 'Айдар', userId: null }, { id: 3, name: 'Мария', userId: 'u3' }]);
	});

	it('drops placeholder parts of a name', async () => {
		const { tidyName } = await import('./sync.js');
		expect(tidyName('clet.d -')).toBe('clet.d');
		expect(tidyName(' Анна  — Петрова ')).toBe('Анна Петрова');
		expect(tidyName('-')).toBe('');
	});

	it('has small helpers that hold up', () => {
		expect(median([])).toBeNull();
		expect(median([3, 1, 2, 10])).toBe(2.5);
		expect(breachedSla({ first_response_at: null, first_response_escalation_at: h(1) }, day + 2 * 3_600_000)).toBe(true);
	});
});

describe('teams as Zammad groups', () => {
	it('creates a group per team, takes over a same-named free group, keeps linked ones', async () => {
		const { planGroups } = await import('./teams.js');
		const plan = planGroups({
			teams: [{ id: 'vip', name: 'VIP' }, { id: 'kyc', name: 'KYC' }, { id: 'risk', name: 'Risk::EU' }],
			links: [{ id: 1, team_id: 'vip' }, { id: 2, team_id: null }],
			groups: [{ id: 1, name: 'Users' }, { id: 2, name: 'kyc' }],
		});
		expect(plan).toEqual({ create: [{ teamId: 'risk', name: 'Risk:EU' }], link: [{ groupId: 2, teamId: 'kyc' }], rename: [{ groupId: 1, name: 'VIP' }] });
	});
	it('renames a team group after its team, unless the name is taken', async () => {
		const { planGroups } = await import('./teams.js');
		const links = [{ id: 1, team_id: 'vip' }];
		expect(planGroups({ teams: [{ id: 'vip', name: 'VIP-команда' }], links, groups: [{ id: 1, name: 'Users' }] }).rename)
			.toEqual([{ groupId: 1, name: 'VIP-команда' }]);
		expect(planGroups({ teams: [{ id: 'vip', name: 'VIP-команда' }], links, groups: [{ id: 1, name: 'Users' }, { id: 7, name: 'vip-команда' }] }).rename)
			.toEqual([]);
	});
	it('gives full access to team groups, removes other team groups, keeps the rest', async () => {
		const { planAccess } = await import('./teams.js');
		const managed = new Set([1, 2, 3]);
		expect(planAccess({ 1: ['full'], 2: ['read'], 9: ['read'] }, managed, new Set([1, 3])))
			.toEqual({ 1: ['full'], 3: ['full'], 9: ['read'] });
		expect(planAccess({ 1: ['full'], 9: ['read'] }, managed, new Set([1]))).toBeNull();
		expect(planAccess({}, managed, new Set())).toBeNull();
	});
});

describe('webhook headers', () => {
	it('reads a UTF-8 trigger name that Node decoded as Latin-1', () => {
		const garbled = Buffer.from('SupportOS: синхронизация', 'utf8').toString('latin1');
		expect(headerText(garbled)).toBe('SupportOS: синхронизация');
		expect(headerText('SupportOS: синхронизация')).toBe('SupportOS: синхронизация');
		expect(headerText('plain')).toBe('plain');
		expect(headerText('café')).toBe('café');
	});
});

describe('changes in the agent\'s name', () => {
	const forbidden = Object.assign(new Error('forbidden'), { code: 'forbidden' });

	it('falls back to the integration token when Zammad refuses the agent', async () => {
		const calls = [];
		const call = async (_cfg, path, options) => {
			calls.push(options.onBehalfOf ?? null);
			if (options.onBehalfOf) throw forbidden;
			return { path };
		};
		await expect(asAgent({}, 'tags/add', { method: 'POST' }, 'agent@example.com', call)).resolves.toEqual({ path: 'tags/add' });
		expect(calls).toEqual(['agent@example.com', null]);
	});

	it('keeps other errors and acts as the agent when Zammad allows it', async () => {
		const rejected = Object.assign(new Error('rejected'), { code: 'rejected' });
		await expect(asAgent({}, 'x', {}, 'agent@example.com', async () => { throw rejected; })).rejects.toBe(rejected);
		const seen = [];
		await asAgent({}, 'x', {}, 'agent@example.com', async (_cfg, _path, options) => { seen.push(options.onBehalfOf); });
		await asAgent({}, 'x', {}, undefined, async (_cfg, _path, options) => { seen.push(options.onBehalfOf); });
		expect(seen).toEqual(['agent@example.com', undefined]);
	});

	it('signs a note written through the integration token', () => {
		expect(signed('Проверил документы', 'Анна')).toBe('Проверил документы\n\n— Анна');
		expect(signed('Текст', null)).toBe('Текст');
	});
});

describe('ticket source', () => {
	const note = (body) => [{ body }];
	it('finds the SupportOS letter or chat a ticket came from', () => {
		expect(ticketSource(note('Тип: Верификация\nИсточник в SupportOS: https://support-os-psi.vercel.app/mail?mailboxId=cb8d&threadId=1a2\nПодробности'))).toEqual({ kind: 'mail', path: '/mail?mailboxId=cb8d&threadId=1a2' });
		expect(ticketSource(note('Источник в SupportOS: https://app.example/inbox?chatId=42'))).toEqual({ kind: 'chat', path: '/inbox?chatId=42' });
		// The request note may follow another message.
		expect(ticketSource([{ body: 'Здравствуйте' }, { body: 'Источник в SupportOS: https://app.example/mail?mailboxId=cb8d&threadId=1a2' }])).toEqual({ kind: 'mail', path: '/mail?mailboxId=cb8d&threadId=1a2' });
	});
	it('ignores tickets without a source and foreign links', () => {
		expect(ticketSource(note('Клиент пишет по почте'))).toBeNull();
		expect(ticketSource(note('Источник в SupportOS: https://evil.example/admin'))).toBeNull();
		expect(ticketSource(note('Источник в SupportOS: not-a-link'))).toBeNull();
		expect(ticketSource([])).toBeNull();
	});
});

describe('reply project', () => {
	const projects = [{ id: 1, name: 'Hexabet', slug: 'hexabet' }, { id: 2, name: '7oasis', slug: '7oasis' }];
	const emails = [{ project_id: 2, type: 'VIP', email: 'VIP@7o.casino' }];
	it('takes the project the letter came to, then the project named in the ticket', () => {
		expect(findProject(projects, emails, 'vip@7o.casino', 'Hexabet')?.name).toBe('7oasis');
		expect(findProject(projects, emails, 'other@gmail.com', 'hexa bet')?.name).toBe('Hexabet');
		expect(findProject(projects, emails, null, 'HX')?.name).toBe('Hexabet');
		expect(findProject(projects, emails, null, '')).toBeNull();
	});
});
