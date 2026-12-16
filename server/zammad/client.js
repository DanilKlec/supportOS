import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { db, equal } from '../supabase-rest.js';

export function zammadError(message, status = 400, code) {
	return Object.assign(new Error(message), { status, code });
}

/**
 * Key for the Zammad token. ZAMMAD_ENCRYPTION_KEY (32 bytes, base64) when set;
 * otherwise derived from the service key, which every environment has. A new
 * service key means connecting Zammad again.
 */
export function sealKey(env) {
	if (env.ZAMMAD_ENCRYPTION_KEY) {
		const key = Buffer.from(env.ZAMMAD_ENCRYPTION_KEY, 'base64');
		if (key.length === 32) return key;
	}
	if (!env.SUPABASE_SERVICE_ROLE_KEY) throw zammadError('Не настроен ключ сервера.', 503);
	return Buffer.from(hkdfSync('sha256', env.SUPABASE_SERVICE_ROLE_KEY, 'supportos', 'zammad-credentials', 32));
}

export function sealSecret(env, value, purpose) {
	const iv = randomBytes(12);
	const cipher = createCipheriv('aes-256-gcm', sealKey(env), iv);
	cipher.setAAD(Buffer.from(purpose));
	const data = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
	return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}

export function openSecret(env, sealed, purpose) {
	if (!sealed) return null;
	try {
		const data = Buffer.from(sealed, 'base64url');
		const decipher = createDecipheriv('aes-256-gcm', sealKey(env), data.subarray(0, 12));
		decipher.setAAD(Buffer.from(purpose));
		decipher.setAuthTag(data.subarray(12, 28));
		return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
	} catch {
		return null;
	}
}

/** An https address of a Zammad server, without a path. Local and private hosts are refused. */
export function checkedBaseUrl(raw) {
	if (typeof raw !== 'string') throw zammadError('Укажите адрес Zammad.');
	let url;
	try { url = new URL(raw.trim()); } catch { throw zammadError('Адрес Zammad указан неверно.'); }
	if (url.protocol !== 'https:') throw zammadError('Адрес Zammad должен начинаться с https://');
	if (url.username || url.password || url.search || url.hash) throw zammadError('Адрес Zammad указан неверно.');
	const host = url.hostname.toLowerCase();
	if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || /^[\d.]+$/.test(host) || host.includes(':'))
		throw zammadError('Укажите публичный адрес Zammad, а не IP или локальный адрес.');
	return url.origin;
}

export async function loadSettings(env) {
	const [row] = await db(env, 'supportos_zammad_settings?id=eq.1&select=*');
	if (!row) return { connected: false, row: null };
	const token = openSecret(env, row.token_sealed, 'zammad-token');
	const secret = openSecret(env, row.webhook_secret_sealed, 'zammad-webhook');
	return { connected: Boolean(row.base_url && token), baseUrl: row.base_url, token, secret, row };
}

/** Inserts or updates rows by their key (PostgREST upsert). */
export async function upsert(env, table, rows, onConflict = 'id') {
	const list = Array.isArray(rows) ? rows : [rows];
	if (!list.length) return;
	const response = await fetch(`${env.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/${table}?on_conflict=${onConflict}`, {
		method: 'POST',
		headers: {
			apikey: env.SUPABASE_SERVICE_ROLE_KEY,
			Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
			'Content-Type': 'application/json',
			Prefer: 'resolution=merge-duplicates,return=minimal',
		},
		body: JSON.stringify(list),
		signal: AbortSignal.timeout(15_000),
	});
	if (!response.ok) {
		console.warn('zammad upsert failed', table, response.status, (await response.text()).slice(0, 300));
		throw zammadError('Не удалось сохранить данные Zammad. Проверьте, что миграция применена.', 502);
	}
}

export async function saveSettings(env, patch) {
	await upsert(env, 'supportos_zammad_settings', { id: 1, ...patch, updated_at: new Date().toISOString() });
}

/**
 * Calls the Zammad REST API. onBehalfOf makes the change appear as that agent's.
 * @param {any} cfg
 * @param {string} path
 * @param {{ method?: string, body?: unknown, onBehalfOf?: string | null, timeout?: number }} [options]
 */
export async function zammad(cfg, path, { method = 'GET', body, onBehalfOf, timeout = 15_000 } = {}) {
	if (!cfg?.connected) throw zammadError('Zammad не подключён.', 409, 'not-connected');
	let response;
	try {
		response = await fetch(`${cfg.baseUrl}/api/v1/${path}`, {
			method,
			headers: {
				Authorization: `Token token=${cfg.token}`,
				Accept: 'application/json',
				...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
				...(onBehalfOf ? { 'X-On-Behalf-Of': onBehalfOf } : {}),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
			redirect: 'error',
			signal: AbortSignal.timeout(timeout),
		});
	} catch {
		throw zammadError('Zammad не отвечает. Проверьте адрес и попробуйте позже.', 502, 'unreachable');
	}
	const text = await response.text();
	let data = null;
	try { data = text ? JSON.parse(text) : null; } catch { data = null; }
	if (!response.ok) {
		if (response.status === 401) throw zammadError('Zammad не принял токен. Создайте новый токен и сохраните его.', 502, 'token');
		if (response.status === 403) throw zammadError('У токена Zammad не хватает прав для этого действия.', 502, 'forbidden');
		if (response.status === 404) throw zammadError('В Zammad это не найдено.', 404, 'not-found');
		if (response.status === 422) throw zammadError(`Zammad отклонил изменение: ${String(data?.error_human ?? data?.error ?? '').slice(0, 200)}`, 422, 'rejected');
		throw zammadError(`Zammad ответил ошибкой ${response.status}.`, 502, 'upstream');
	}
	if (text && data === null) throw zammadError('Zammad вернул неожиданный ответ. Проверьте адрес.', 502, 'format');
	return data;
}

/** A file from Zammad as bytes, up to 10 MB. */
export async function zammadFile(cfg, path) {
	if (!cfg?.connected) throw zammadError('Zammad не подключён.', 409, 'not-connected');
	let response;
	try {
		response = await fetch(`${cfg.baseUrl}/api/v1/${path}`, {
			headers: { Authorization: `Token token=${cfg.token}` },
			redirect: 'error',
			signal: AbortSignal.timeout(30_000),
		});
	} catch {
		throw zammadError('Zammad не отвечает. Проверьте адрес и попробуйте позже.', 502, 'unreachable');
	}
	if (response.status === 404) throw zammadError('Файл не найден.', 404, 'not-found');
	if (!response.ok) throw zammadError(`Zammad ответил ошибкой ${response.status}.`, 502, 'upstream');
	const bytes = Buffer.from(await response.arrayBuffer());
	if (bytes.length > 10 * 1024 * 1024) throw zammadError('Файл слишком большой.', 413, 'too-large');
	return bytes;
}

/** Checks the X-Hub-Signature-256 (or SHA1) header of a webhook body. */
export function validSignature(secret, raw, headers) {
	if (!secret) return false;
	const sha256 = String(headers['x-hub-signature-256'] ?? '');
	if (sha256.startsWith('sha256='))
		return equal(sha256.slice(7), createHmac('sha256', secret).update(raw).digest('hex'));
	const sha1 = String(headers['x-hub-signature'] ?? '');
	if (sha1.startsWith('sha1='))
		return equal(sha1.slice(5), createHmac('sha1', secret).update(raw).digest('hex'));
	return false;
}
