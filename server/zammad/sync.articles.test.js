import { beforeEach, expect, test, vi } from 'vitest';

const mock = vi.hoisted(() => ({ zammad: vi.fn(), db: vi.fn() }));
vi.mock('./client.js', async (load) => ({ ...await load(), zammad: mock.zammad }));
vi.mock('../supabase-rest.js', async (load) => ({ ...await load(), db: mock.db }));

const { syncTicket } = await import('./sync.js');

const cfg = { url: 'https://zammad.test', token: 't' };
const ticket = { id: 4, number: '61004', title: 'Тест', state_id: 2, group_id: 7, article_count: 2, updated_at: '2026-12-15T09:13:00Z' };
const article = (id, created_by_id) => ({ id, ticket_id: 4, body: `note ${id}`, internal: true, created_by_id, created_at: '2026-12-15T09:10:00Z' });

let stored;
beforeEach(() => {
	stored = null;
	mock.zammad.mockReset().mockImplementation(async (_cfg, path) => {
		if (path.startsWith('ticket_states')) return [{ id: 2, name: 'open', state_type_id: 2 }];
		if (path.startsWith('ticket_state_types')) return [{ id: 2, name: 'open' }];
		if (path.startsWith('ticket_priorities') || path.startsWith('groups')) return [];
		if (path.startsWith('tags')) return { tags: ['спорт-чек'] };
		if (path.startsWith('ticket_articles/by_ticket')) return [article(10, 3), article(11, 1), article(12, 3)];
		if (path.startsWith('users/')) return null;
		throw new Error(`unexpected ${path}`);
	});
	mock.db.mockReset().mockImplementation(async (_env, path, body) => {
		if (path.startsWith('rpc/supportos_zammad_store_ticket')) {
			stored = body;
			return true;
		}
		return [];
	});
});

test('keeps notes made by System although Zammad does not count them', async () => {
	await syncTicket({}, cfg, 4, { known: null, ticket });
	expect(stored.ticket_snapshot.article_count).toBe(3);
	expect(stored.article_snapshots).toHaveLength(3);
});

test('does not fetch messages again when the copy already holds more than Zammad counts', async () => {
	await syncTicket({}, cfg, 4, { known: { article_count: 3, updated_at: ticket.updated_at, articles_synced_at: ticket.updated_at }, ticket });
	expect(mock.zammad.mock.calls.some(([, path]) => path.startsWith('ticket_articles'))).toBe(false);
	expect(stored.article_snapshots).toBeNull();
	expect(stored.ticket_snapshot.article_count).toBe(3);
});

test('refuses a message list shorter than Zammad counts', async () => {
	mock.zammad.mockImplementation(async (_cfg, path) => (path.startsWith('ticket_articles') ? [article(10, 3)] : path.startsWith('tags') ? { tags: [] } : []));
	await expect(syncTicket({}, cfg, 4, { known: null, ticket })).rejects.toThrow('неполный');
	expect(stored).toBeNull();
});
