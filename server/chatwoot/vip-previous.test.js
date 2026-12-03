import { expect, test, vi } from 'vitest';

const db = vi.hoisted(() => vi.fn());
vi.mock('../supabase-rest.js', () => ({ db }));

import { previousVipChatIdentity } from './vip-profiles.js';

const cfg = { base: 'https://chat.example.test', accountId: '2' };

test('picks the profile from the newest earlier chat of this operator', async () => {
	db.mockResolvedValueOnce([
		{ conversation_id: 17, vip_agent_id: 40 },
		{ conversation_id: 18, vip_agent_id: null },
	]);
	expect(await previousVipChatIdentity({}, cfg, 'user-1', [19, 18, 17])).toEqual({ conversationId: 18, profileId: null });
	const [, path] = db.mock.calls[0];
	expect(path).toContain('operator_user_id=eq.user-1');
	expect(path).toContain('conversation_id=in.(19,18,17)');
});

test('returns nothing without earlier chats or saved choices', async () => {
	db.mockClear();
	expect(await previousVipChatIdentity({}, cfg, 'user-1', [])).toBeNull();
	expect(db).not.toHaveBeenCalled();
	db.mockResolvedValueOnce([]);
	expect(await previousVipChatIdentity({}, cfg, 'user-1', [5])).toBeNull();
});
