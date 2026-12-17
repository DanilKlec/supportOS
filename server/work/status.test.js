import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.fn();
vi.mock('../supabase-rest.js', () => ({ db: (...args) => db(...args) }));
const { notOnMail, setStatus, teamStatus } = await import('./status.js');

const me = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const person = (permissions = []) => ({ id: me, access: { status: 'active', permissions } });

beforeEach(() => db.mockReset());

describe('setStatus', () => {
	it('sends only what changed: the rest stays as it is', async () => {
		db.mockResolvedValue(null);
		await setStatus({}, person(), { mail: false });
		expect(db).toHaveBeenCalledWith({}, 'rpc/supportos_work_status_set', {
			p_user: me, p_status: null, p_note: null, p_chats: null, p_mail: false, p_by: me,
		});
		await setStatus({}, person(), { status: 'online', chats: true, note: '  обед   скоро ' });
		expect(db.mock.calls[1][2]).toMatchObject({ p_status: 'online', p_chats: true, p_mail: null, p_note: 'обед скоро' });
	});

	it('rejects an unknown status and an empty change', async () => {
		await expect(setStatus({}, person(), { status: 'gone' })).rejects.toThrow('Выберите статус.');
		await expect(setStatus({}, person(), {})).rejects.toThrow('Нечего менять.');
	});

	it('lets only a shift lead switch the mail of another person, never their status or chats', async () => {
		await expect(setStatus({}, person(), { user: other, mail: false })).rejects.toMatchObject({ status: 403 });
		db.mockResolvedValue(null);
		await setStatus({}, person(['team.stats']), { user: other, mail: false, status: 'offline', chats: false });
		expect(db).toHaveBeenCalledWith({}, 'rpc/supportos_work_status_set', {
			p_user: other, p_status: null, p_note: null, p_chats: null, p_mail: false, p_by: me,
		});
		await expect(setStatus({}, person(['team.stats']), { user: other, status: 'offline' })).rejects.toThrow('Нечего менять.');
	});
});

describe('teamStatus', () => {
	it('gives channels with defaults and who takes chats right now', async () => {
		const now = Date.parse('2026-12-17T10:00:00Z');
		db.mockImplementation(async (_env, path = '') => {
			if (path.startsWith('supportos_users')) return [{ id: me, display_name: 'Аня' }, { id: other, email: 'b@x.io' }];
			if (path.startsWith('supportos_work_status')) return [{ user_id: me, status: 'online', note: '', since: 'x', chats: false, mail: true }];
			if (path.startsWith('supportos_chatwoot_presence')) return [
				{ user_id: me, accepting: true, heartbeat_at: '2026-12-17T09:58:00Z' },
				{ user_id: other, accepting: true, heartbeat_at: '2026-12-17T09:59:30Z' },
			];
			return [];
		});
		const result = await teamStatus({}, person(['tickets.manage']), [], now);
		expect(result.manager).toBe(true);
		expect(result.people).toEqual([
			expect.objectContaining({ id: me, chats: false, mail: true, inChats: false }),
			expect.objectContaining({ id: other, name: 'b@x.io', status: null, chats: true, mail: true, inChats: true }),
		]);
	});
});

describe('notOnMail', () => {
	it('leaves out people away or with mail off; without a row a person takes mail', async () => {
		db.mockResolvedValue([
			{ user_id: me, status: 'online', mail: false },
			{ user_id: other, status: 'break', mail: true },
			{ user_id: 'c', status: 'online', mail: true },
		]);
		expect([...await notOnMail({}, [me, other, 'c', 'd'])]).toEqual([me, other]);
		db.mockImplementation(async (_env, path) => { if (path) throw new Error('PGRST205'); });
		expect((await notOnMail({}, [me])).size).toBe(0);
	});
});
