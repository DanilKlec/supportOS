import { createHash } from 'node:crypto';

/**
 * The casino back office, seen by support: one player's money, bonuses, verification and flags.
 * Real data comes from BACKOFFICE_API_URL (see docs/backoffice.md for the expected answer);
 * without it the card shows demo figures, clearly marked, so the screens can be tried.
 */

const CACHE_MS = 30_000;
const cache = new Map();

export function backofficeConfig(env = process.env) {
	const url = String(env.BACKOFFICE_API_URL ?? '').trim().replace(/\/$/, '');
	const token = String(env.BACKOFFICE_API_TOKEN ?? '').trim();
	const link = String(env.BACKOFFICE_PLAYER_URL ?? '').trim();
	return { live: /^https:\/\/[^/]+/.test(url) && token.length >= 8, url, token, link };
}

const money = (value) => {
	const number = Number(value);
	return Number.isFinite(number) ? Math.round(number * 100) / 100 : null;
};
const text = (value, max = 120) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
const when = (value) => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);
const kycStates = new Set(['verified', 'pending', 'rejected', 'not_started']);

/** Keeps only the known fields, so a back office answer never leaks anything unexpected to the screen. */
export function normalizePlayer(raw) {
	if (!raw || typeof raw !== 'object') return null;
	const bonuses = Array.isArray(raw.bonuses) ? raw.bonuses.slice(0, 10) : [];
	const payments = Array.isArray(raw.payments) ? raw.payments.slice(0, 10) : [];
	const flags = Array.isArray(raw.flags) ? raw.flags.map((flag) => text(flag, 60)).filter(Boolean).slice(0, 10) : [];
	return {
		id: text(String(raw.id ?? ''), 60),
		login: text(raw.login, 80),
		project: text(raw.project, 60),
		currency: text(raw.currency, 8),
		registeredAt: when(raw.registeredAt),
		lastLoginAt: when(raw.lastLoginAt),
		vipLevel: text(raw.vipLevel, 40),
		balance: { real: money(raw.balance?.real), bonus: money(raw.balance?.bonus) },
		deposits: { total: money(raw.deposits?.total), count: Number.isSafeInteger(raw.deposits?.count) ? raw.deposits.count : null, lastAt: when(raw.deposits?.lastAt), lastAmount: money(raw.deposits?.lastAmount) },
		withdrawals: { total: money(raw.withdrawals?.total), pending: money(raw.withdrawals?.pending), pendingCount: Number.isSafeInteger(raw.withdrawals?.pendingCount) ? raw.withdrawals.pendingCount : null },
		kyc: kycStates.has(raw.kyc) ? raw.kyc : null,
		flags,
		bonuses: bonuses.map((bonus) => ({
			name: text(bonus?.name, 80) ?? '—',
			amount: money(bonus?.amount),
			wagered: money(bonus?.wagered),
			wager: money(bonus?.wager),
			expiresAt: when(bonus?.expiresAt),
		})),
		payments: payments.map((payment) => ({
			kind: payment?.kind === 'withdrawal' ? 'withdrawal' : 'deposit',
			amount: money(payment?.amount),
			status: text(payment?.status, 30) ?? '—',
			method: text(payment?.method, 40),
			at: when(payment?.at),
		})),
	};
}

/** Demo figures that stay the same for one address, so a reload does not change them. */
export function demoPlayer({ email, login, project }) {
	const seed = createHash('sha256').update(String(email || login || 'player').toLowerCase()).digest();
	const pick = (index, max) => seed[index] % max;
	const currency = ['EUR', 'USD', 'RUB', 'KZT'][pick(0, 4)];
	const scale = currency === 'RUB' ? 90 : currency === 'KZT' ? 450 : 1;
	const day = 86_400_000;
	// Rounded to the hour, so the same player looks the same between reloads.
	const now = Math.floor(Date.now() / 3_600_000) * 3_600_000;
	const total = (200 + pick(1, 50) * 40) * scale;
	const pending = pick(2, 3) === 0 ? (50 + pick(3, 20) * 10) * scale : 0;
	return {
		id: String(100000 + seed.readUInt16BE(4)),
		login: login || (email ? email.split('@')[0] : 'player'),
		project: project || null,
		currency,
		registeredAt: new Date(now - (60 + pick(5, 600)) * day).toISOString(),
		lastLoginAt: new Date(now - pick(6, 48) * 3_600_000).toISOString(),
		vipLevel: ['Bronze', 'Silver', 'Gold', 'Platinum'][pick(7, 4)],
		balance: { real: pick(8, 30) * 5 * scale, bonus: pick(9, 3) === 0 ? 0 : pick(10, 20) * 5 * scale },
		deposits: { total, count: 3 + pick(11, 30), lastAt: new Date(now - pick(12, 10) * day).toISOString(), lastAmount: (20 + pick(13, 10) * 10) * scale },
		withdrawals: { total: Math.round(total * 0.4), pending, pendingCount: pending ? 1 : 0 },
		kyc: ['verified', 'pending', 'not_started', 'verified'][pick(14, 4)],
		flags: pick(15, 5) === 0 ? ['Бонусная активность на проверке'] : [],
		bonuses: pick(16, 2) === 0 ? [] : [{ name: 'Welcome 100%', amount: 100 * scale, wagered: pick(17, 30) * 100 * scale, wager: 3500 * scale, expiresAt: new Date(now + (2 + pick(18, 10)) * day).toISOString() }],
		payments: [
			{ kind: 'deposit', amount: (20 + pick(13, 10) * 10) * scale, status: 'Успешно', method: 'Visa', at: new Date(now - pick(12, 10) * day).toISOString() },
			...(pending ? [{ kind: 'withdrawal', amount: pending, status: 'В обработке', method: 'Visa', at: new Date(now - 5 * 3_600_000).toISOString() }] : []),
			{ kind: 'deposit', amount: 50 * scale, status: 'Успешно', method: 'Skrill', at: new Date(now - (12 + pick(19, 20)) * day).toISOString() },
		],
	};
}

/** Link to the player's page in the back office, from BACKOFFICE_PLAYER_URL with {login}/{id}/{email}. */
export function playerLink(template, player, email) {
	if (!/^https:\/\//.test(template)) return null;
	const values = { login: player?.login ?? '', id: player?.id ?? '', email: email ?? '' };
	if (/\{(login|id)\}/.test(template) && !values.login && !values.id) return null;
	return template.replace(/\{(login|id|email)\}/g, (_, key) => encodeURIComponent(values[key]));
}

export async function findPlayer(query, { env = process.env, call = fetch, now = Date.now } = {}) {
	const cfg = backofficeConfig(env);
	if (!cfg.live) {
		const player = demoPlayer(query);
		return { source: 'demo', player, link: null };
	}
	const key = JSON.stringify([query.email, query.login, query.project]);
	const hit = cache.get(key);
	if (hit && now() - hit.at < CACHE_MS) return hit.value;
	const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value));
	const response = await call(`${cfg.url}/player?${params}`, {
		headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/json' },
		signal: AbortSignal.timeout(8_000),
	});
	let value;
	if (response.status === 404) value = { source: 'backoffice', player: null, link: null };
	else if (!response.ok) throw Object.assign(new Error('Бэк-офис не ответил. Попробуйте позже.'), { status: 502 });
	else {
		const player = normalizePlayer(await response.json());
		value = { source: 'backoffice', player, link: playerLink(cfg.link, player, query.email) };
	}
	cache.set(key, { at: now(), value });
	if (cache.size > 500) cache.delete(cache.keys().next().value);
	return value;
}
