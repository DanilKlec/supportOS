import { api, itemList, validChatId } from "./client.js";

function shiftFilterDate(date, days) {
	const shifted = new Date(`${date}T00:00:00.000Z`);
	shifted.setUTCDate(shifted.getUTCDate() + days);
	return shifted.toISOString().slice(0, 10);
}

/**
 * @param {{ status?: string | string[], assigneeId?: string, agentId?: string, inboxId?: unknown, label?: string, from?: string, to?: string, displayIds?: unknown[], contactIds?: unknown[] }} filters
 */
export function conversationFilters({ status, assigneeId, agentId, inboxId, label, from, to, displayIds, contactIds }) {
	const filters = [];
	const add = (attribute_key, filter_operator, values) => filters.push({ attribute_key, filter_operator, values: Array.isArray(values) ? values : [values], query_operator: 'AND' });
	if (status) add('status', 'equal_to', status);
	if (assigneeId) add('assignee_id', 'equal_to', assigneeId);
	if (agentId) add('assignee_id', 'equal_to', agentId);
	if (inboxId) add('inbox_id', 'equal_to', inboxId);
	if (label) add('labels', 'equal_to', label);
	if (displayIds) add('display_id', 'equal_to', displayIds);
	if (contactIds) add('contact_id', 'equal_to', contactIds);
	// Chatwoot compares calendar dates with strict operators. Include both days selected in the archive.
	if (from && from > '0001-01-01') add('created_at', 'is_greater_than', shiftFilterDate(from, -1));
	if (to && to < '9999-12-31') add('created_at', 'is_less_than', shiftFilterDate(to, 1));
	if (filters.length) filters[filters.length - 1].query_operator = null;
	return filters;
}

export async function archiveEmailSearch(cfg, search) {
	const ids = new Set();
	const pageLimit = 10;
	for (let page = 1; page <= pageLimit; page++) {
		const params = new URLSearchParams({ q: search, page: String(page), include_contact_inboxes: 'false' });
		const result = await api(cfg, `/accounts/${cfg.accountId}/contacts/search?${params}`);
		const contacts = itemList(result);
		for (const contact of contacts) {
			if (validChatId(contact?.id) && typeof contact.email === 'string' && contact.email.toLowerCase().includes(search))
				ids.add(Number(contact.id));
		}
		const hasMore = result.meta?.has_more ?? result.data?.meta?.has_more ?? contacts.length >= 15;
		if (!contacts.length || !hasMore) return { ids, truncated: false };
	}
	return { ids, truncated: true };
}

export async function archiveSearch(cfg, search) {
	const exactId = /^#?([1-9]\d{0,14})$/.exec(search);
	if (exactId) return { ids: new Set([Number(exactId[1])]), truncated: false };

	const ids = new Set();
	const pageLimit = 4;
	const sections = await Promise.all(['conversations', 'messages'].map(async (kind) => {
		const seen = new Set();
		for (let page = 1; page <= pageLimit; page++) {
			const params = new URLSearchParams({ q: search, page: String(page) });
			const result = await api(cfg, `/accounts/${cfg.accountId}/search/${kind}?${params}`);
			const rows = result?.payload?.[kind] ?? itemList(result);
			if (!Array.isArray(rows) || !rows.length) return false;
			const before = seen.size;
			for (const row of rows) {
				seen.add(row.id);
				const id = Number(kind === 'messages' ? row.conversation_id : row.id);
				if (Number.isSafeInteger(id) && id > 0) ids.add(id);
			}
			if (rows.length < 15) return false;
			if (seen.size === before) return true;
		}
		return true;
	}));
	return { ids, truncated: sections.some(Boolean) };
}

export function scopeConversationQuery(query, inboxIds) {
	if (inboxIds?.length === 1) query.set('inbox_id', inboxIds[0]);
	else for (const id of inboxIds ?? []) query.append('inbox_id[]', id);
	return query;
}
