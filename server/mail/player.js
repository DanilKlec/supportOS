import { api, itemList, validChatId } from '../chatwoot/client.js';
import { config as chatwootConfig } from '../chatwoot/index.js';
import { addressOf, mailError, mailMetadata, validAddress } from './google.js';

const cache = new Map();
const keep = 5 * 60_000;

/** Addresses on the letters of a thread, so the card only looks up someone who wrote or was written to. */
export async function threadAddresses(g, threadId) {
	const thread = await g(`/threads/${threadId}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Reply-To&fields=messages(id,threadId,payload/headers)`);
	const found = new Set();
	for (const message of thread.messages ?? []) {
		const meta = mailMetadata(message);
		for (const value of [meta.from, meta.to, meta.cc, meta.replyTo ?? '']) {
			for (const match of value.matchAll(/[^\s<>,;"]+@[^\s<>,;"]+/g)) found.add(addressOf(match[0]));
		}
	}
	return found;
}

const text = (value) => (typeof value === 'string' || typeof value === 'number') && String(value).trim() ? String(value).trim().slice(0, 300) : undefined;

function attributes(raw) {
	const result = {};
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
	for (const [key, value] of Object.entries(raw).slice(0, 40)) {
		const shown = text(value);
		if (shown && key.length <= 80) result[key] = shown;
	}
	return result;
}

/** The chat contact with this exact email: who the player is in chats. */
export async function chatContact(email) {
	if (!validAddress(email)) throw mailError('Некорректный адрес игрока.');
	const cfg = chatwootConfig();
	if (!cfg) return { chats: false, contact: null };
	const key = `${cfg.base}:${cfg.accountId}:${email}`;
	const hit = cache.get(key);
	if (hit && Date.now() - hit.at < keep) return hit.value;
	const params = new URLSearchParams({ q: email, page: '1', include_contact_inboxes: 'false' });
	const rows = itemList(await api(cfg, `/accounts/${cfg.accountId}/contacts/search?${params}`, { timeout: 8000 }));
	const row = rows.find((item) => validChatId(item?.id) && addressOf(item.email) === email);
	const custom = attributes(row?.custom_attributes);
	const value = {
		chats: true,
		contact: row ? {
			id: Number(row.id), name: text(row.name) ?? null, email,
			login: text(row.custom_attributes?.player_login ?? row.custom_attributes?.login ?? row.identifier) ?? null,
			phone: text(row.phone_number) ?? null, blocked: row.blocked === true,
			labels: (Array.isArray(row.label_list) ? row.label_list : []).filter((label) => typeof label === 'string').slice(0, 40),
			attributes: custom, lastActivityAt: Number.isFinite(row.last_activity_at) ? row.last_activity_at : null,
		} : null,
	};
	if (cache.size > 500) cache.clear();
	cache.set(key, { at: Date.now(), value });
	return value;
}
