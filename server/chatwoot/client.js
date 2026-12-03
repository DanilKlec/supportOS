export function api(cfg, path, options) {
	return chatwootRequest(cfg, `/api/v1${path}`, options);
}

/**
 * @param {{ base: string, token: string }} cfg
 * @param {string} path
 * @param {{ method?: string, body?: any, timeout?: number }} [options]
 */
export async function chatwootRequest(cfg, path, { method = 'GET', body, timeout = 15000 } = {}) {
	let response;
	const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
	try {
		response = await fetch(`${cfg.base}${path}`, {
			method,
			headers: {
				Authorization: `Bearer ${cfg.token}`,
				'api-access-token': cfg.token,
				...(body && !multipart ? { 'Content-Type': 'application/json' } : {}),
			},
			body: body ? multipart ? body : JSON.stringify(body) : undefined,
			signal: AbortSignal.timeout(timeout),
		});
	} catch {
		throw Object.assign(new Error('Не удалось подключиться к Chatwoot'), { status: 502 });
	}
	const text = await response.text();
	let data;
	try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
	if (!response.ok) {
		const upstreamMessage = [data?.message, data?.error]
			.filter((value) => typeof value === 'string' && value.trim())
			.join('; ')
			|| (text && !/<(?:!doctype|html|head|body)/i.test(text) ? text.slice(0, 400).trim() : '');
		const safeMessage = upstreamMessage.replaceAll(cfg.token, '[токен скрыт]');
		const statusText = response.statusText ? ` ${response.statusText}` : '';
		const message = `Chatwoot API ${method} ${path}: HTTP ${response.status}${statusText}${safeMessage ? ` — ${safeMessage}` : ''}`;
		throw Object.assign(new Error(message), { status: response.status === 404 ? 404 : 502, chatwootStatus: response.status });
	}
	return data;
}

const idPattern = /^\d{1,18}$/;
export const validId = (value) => typeof value === 'string' && idPattern.test(value);

export function listPayload(data) {
	if (Array.isArray(data)) return data;
	if (Array.isArray(data?.payload)) return data.payload;
	if (Array.isArray(data?.data?.payload)) return data.data.payload;
	return null;
}

export const itemList = (data) => listPayload(data) ?? [];

export const validChatId = (id) => validId(String(id ?? '')) && Number.isSafeInteger(Number(id)) && Number(id) > 0;
