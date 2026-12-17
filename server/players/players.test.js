import { describe, expect, it, vi } from 'vitest';
import { backofficeConfig, demoPlayer, findPlayer, normalizePlayer, playerLink } from './backoffice.js';

describe('back office', () => {
	it('is live only with an https address and a token', () => {
		expect(backofficeConfig({}).live).toBe(false);
		expect(backofficeConfig({ BACKOFFICE_API_URL: 'http://bo.test', BACKOFFICE_API_TOKEN: 'secret-token' }).live).toBe(false);
		expect(backofficeConfig({ BACKOFFICE_API_URL: 'https://bo.test/', BACKOFFICE_API_TOKEN: 'secret-token' })).toMatchObject({ live: true, url: 'https://bo.test' });
	});

	it('shows steady demo figures without a back office', async () => {
		const first = await findPlayer({ email: 'a@b.test' }, { env: {} });
		const again = await findPlayer({ email: 'a@b.test' }, { env: {} });
		expect(first.source).toBe('demo');
		expect(first.player).toEqual(again.player);
		expect(first.player).toMatchObject({ login: 'a', currency: 'EUR' });
		for (const seed of ['first', 'second', 'third', 'fourth', 'fifth', 'sixth']) {
			expect(demoPlayer({ email: `${seed}@example.test` }).currency).toBe('EUR');
		}
		expect(normalizePlayer(demoPlayer({ email: 'x@y.test' }))).toMatchObject({ login: 'x' });
	});

	it('keeps only known fields from the back office', () => {
		const player = normalizePlayer({ login: 'p', password: 'x', kyc: 'weird', balance: { real: '10.456' }, payments: [{ kind: 'card', amount: 5, card: '4111' }] });
		expect(player).not.toHaveProperty('password');
		expect(player.kyc).toBeNull();
		expect(player.balance.real).toBe(10.46);
		expect(player.payments[0]).toEqual({ kind: 'deposit', amount: 5, status: '—', method: null, at: null });
	});

	it('asks the back office with its token, caches, and says when the player is not there', async () => {
		const env = { BACKOFFICE_API_URL: 'https://bo.test', BACKOFFICE_API_TOKEN: 'secret-token', BACKOFFICE_PLAYER_URL: 'https://bo.test/p/{login}' };
		const call = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ login: 'ivan play', currency: 'RUB', balance: { real: 4440 } }) }));
		const found = await findPlayer({ email: 'cache@b.test', login: '', project: '' }, { env, call });
		expect(call.mock.calls[0][0]).toBe('https://bo.test/player?email=cache%40b.test');
		expect(call.mock.calls[0][1].headers.Authorization).toBe('Bearer secret-token');
		expect(found).toMatchObject({ source: 'backoffice', link: 'https://bo.test/p/ivan%20play', player: { currency: 'RUB', balance: { real: 4440 } } });
		await findPlayer({ email: 'cache@b.test', login: '', project: '' }, { env, call });
		expect(call).toHaveBeenCalledTimes(1);
		const missing = await findPlayer({ email: 'none@b.test' }, { env, call: async () => ({ ok: false, status: 404 }) });
		expect(missing.player).toBeNull();
		await expect(findPlayer({ email: 'down@b.test' }, { env, call: async () => ({ ok: false, status: 500 }) })).rejects.toMatchObject({ status: 502 });
	});

	it('builds the player link only from https templates', () => {
		expect(playerLink('javascript:alert(1)', { login: 'a' })).toBeNull();
		expect(playerLink('https://bo.test/{id}', { id: '' , login: '' })).toBeNull();
		expect(playerLink('https://bo.test/{email}', {}, 'a@b.test')).toBe('https://bo.test/a%40b.test');
	});
});
