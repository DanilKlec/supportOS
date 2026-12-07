import { afterEach, expect, test, vi } from 'vitest';
import handler from './index.js';
import { checkedFields, forgetCatalog, loadCatalog } from './catalog.js';

const identities = vi.hoisted(() => ({ actor: undefined }));
vi.mock('../_auth.js', () => ({ requireUser: async () => identities.actor }));
const actor = '70000000-0000-4000-8000-000000000001';
const env = { SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test-only' };

afterEach(() => { forgetCatalog(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function call(method, action, body) {
	const res = { setHeader() {}, end(text) { this.body = JSON.parse(text); } };
	await handler({ method, url: `/api/tickets?action=${action}`, body, headers: {} }, res);
	return { status: res.statusCode, body: res.body };
}

function storage({ stored = true } = {}) {
	const types = [{ id: 'payment', name: 'Платёж', team_id: 'finance', priority: 'high', fields: [], position: 10, archived: false }];
	const writes = [];
	vi.stubGlobal('fetch', vi.fn(async (href, options = {}) => {
		const url = new URL(href);
		const table = url.pathname.split('/').at(-1);
		const method = options.method ?? 'GET';
		const body = options.body ? JSON.parse(options.body) : undefined;
		if (method !== 'GET') writes.push({ table, method, body });
		if (!stored && table.startsWith('supportos_ticket_'))
			return Response.json({ code: 'PGRST205', message: 'missing' }, { status: 404 });
		if (table === 'supportos_team_membership') return Response.json([]);
		if (table === 'supportos_teams') return Response.json(url.searchParams.get('id') === 'in.(kyc)' ? [{ id: 'kyc' }] : [{ id: 'kyc', name: 'KYC' }]);
		if (table === 'supportos_ticket_types' && method === 'POST') { types.push(body); return Response.json([body]); }
		if (table === 'supportos_ticket_types') return Response.json(types);
		if (table === 'supportos_ticket_macros') return Response.json([]);
		if (table === 'supportos_tickets') return Response.json([]);
		throw new Error(`Unexpected request ${method} ${table}`);
	}));
	return writes;
}

test('a list field keeps its id and needs at least one option', () => {
	const [kept, added] = checkedFields([
		{ id: 'reason', label: ' Причина ', kind: 'select', required: true, options: ['Да', ' Да ', '', 'Нет'] },
		{ label: 'Комментарий', kind: 'text', options: ['ignored'] },
	]);
	expect(kept).toEqual({ id: 'reason', label: 'Причина', kind: 'select', required: true, options: ['Да', 'Нет'] });
	expect(added).toMatchObject({ label: 'Комментарий', kind: 'text', required: false, options: [] });
	expect(added.id).toMatch(/^f_[0-9a-f]{8}$/);
	expect(() => checkedFields([{ label: 'Пусто', kind: 'select', options: [] }])).toThrow('Добавьте варианты');
});

test('before the migration the types from the code stay in use', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	storage({ stored: false });
	const catalog = await loadCatalog(env);
	expect(catalog.stored).toBe(false);
	expect(catalog.types.map(({ id }) => id)).toContain('verification');
});

test('only people who manage tickets add a ticket type, and it goes to the chosen team', async () => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	const writes = storage();
	identities.actor = { id: actor, access: { status: 'active', permissions: ['work', 'tickets.use'] } };
	const type = { name: 'Документы KYC', team: 'kyc', priority: 'normal', fields: [{ label: 'Документ', kind: 'select', options: ['Паспорт', 'ID'] }] };
	expect((await call('POST', 'catalog-type', type)).status).toBe(403);
	identities.actor = { id: actor, access: { status: 'active', permissions: ['work', 'tickets.use', 'tickets.manage'] } };
	const saved = await call('POST', 'catalog-type', type);
	expect(saved.status).toBe(200);
	expect(saved.body.type).toMatchObject({ name: 'Документы KYC', team: 'kyc', archived: false });
	expect(writes.find(({ method }) => method === 'POST').body).toMatchObject({ team_id: 'kyc', position: 20, updated_by: actor });
	const meta = await call('GET', 'meta');
	expect(meta.body.types.map(({ name }) => name)).toEqual(['Платёж', 'Документы KYC']);
});
