import { expect, test, vi } from 'vitest';

const mock = vi.hoisted(() => ({ copy: [], patches: [] }));
vi.mock('./sync.js', async (load) => ({
	...await load(),
	ensureUsers: vi.fn(),
	// Copies the groups that exist in Zammad, as the real directory sync does.
	syncDirectory: vi.fn(async () => {
		const groups = [{ id: 2, name: 'KYC' }, { id: 6, name: 'Support' }, { id: 7, name: 'Sport' }];
		for (const group of groups) if (!mock.copy.some((row) => row.id === group.id)) mock.copy.push({ ...group, team_id: null });
		return { groups: groups.map((group) => ({ ...group, active: true, userIds: [] })) };
	}),
}));
vi.mock('./client.js', async (load) => ({ ...await load(), zammad: vi.fn(async (_cfg, path) => {
	if (path.startsWith('users/me')) return { id: 3, group_ids: { 2: ['full'], 6: ['full'], 7: ['full'] } };
	throw new Error(`unexpected Zammad call ${path}`);
}), upsert: vi.fn() }));
vi.mock('../supabase-rest.js', async (load) => ({
	...await load(),
	allRows: vi.fn(async () => []),
	db: vi.fn(async (_env, path, body, method) => {
		if (path.startsWith('supportos_teams')) return [{ id: 'kyc', name: 'KYC' }, { id: 'sup', name: 'Support' }, { id: 'spo', name: 'Sport' }];
		if (path.startsWith('supportos_zammad_groups?select=id,name,team_id')) return mock.copy.map((row) => ({ ...row }));
		if (path.startsWith('supportos_zammad_groups?select=id,team_id')) return mock.copy.filter((row) => row.team_id);
		if (method === 'PATCH') {
			const id = Number(path.match(/id=eq\.(\d+)/)?.[1]);
			mock.patches.push(id);
			for (const row of mock.copy) if (row.id === id) Object.assign(row, body);
			return [];
		}
		return [];
	}),
}));

const { syncTeams } = await import('./teams.js');

test('links teams to groups that were made in Zammad itself', async () => {
	mock.copy.push({ id: 2, name: 'KYC', team_id: 'kyc' });
	const result = await syncTeams({}, { baseUrl: 'https://zammad.test' });
	expect(result.groupsCreated).toBe(0);
	expect(mock.patches).toEqual([6, 7]);
	expect(mock.copy.map(({ id, team_id }) => [id, team_id])).toEqual([[2, 'kyc'], [6, 'sup'], [7, 'spo']]);
});
