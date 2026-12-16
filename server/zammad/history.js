// Ticket history, macros and hand-overs between teams.

/** Fields people care about in a ticket's history. Everything else is Zammad bookkeeping. */
const FIELDS = new Set(['group', 'owner', 'state', 'priority', 'title', 'tag', 'request_type', 'customer']);

/** Tag a ticket keeps after leaving a team, so that team still finds it. */
export const HANDOFF_PREFIX = 'из-';

export function handoffTag(groupName) {
	return `${HANDOFF_PREFIX}${String(groupName ?? '').trim().toLowerCase().replace(/\s+/g, '-')}`.slice(0, 60);
}

export const isHandoffTag = (tag) => String(tag).startsWith(HANDOFF_PREFIX);

/** Tags SupportOS keeps for itself: the hand-over marks and the type and source of a ticket. */
export const isServiceTag = (tag) => isHandoffTag(tag) || String(tag).startsWith('supportos-');

const SOURCES = { Macro: 'macro', Trigger: 'trigger', PostmasterFilter: 'filter', Job: 'scheduler' };

/**
 * Zammad's ticket history, reduced to what changed, who changed it and through which macro or
 * rule. Bookkeeping (notifications, last contact times, sent letters) is dropped, and changes
 * made in the same moment by the same person are one entry.
 * @param {any} entries
 * @param {{ userName?: (userId: any) => string | null, systemIds?: any[] }} [options]
 */
export function cleanHistory(entries, { userName = (_userId) => null, systemIds = [1] } = {}) {
	const out = [];
	for (const entry of Array.isArray(entries) ? entries : []) {
		if (entry?.object !== 'Ticket') continue;
		let change;
		if (entry.type === 'created') change = { field: 'created' };
		else if (entry.attribute === 'tag' && (entry.type === 'added' || entry.type === 'removed')) {
			if (isServiceTag(entry.value_to)) continue;
			change = { field: 'tag', [entry.type === 'added' ? 'to' : 'from']: entry.value_to ?? '' };
		} else if (FIELDS.has(entry.attribute) && (entry.type === 'updated' || entry.type === 'set')) {
			const from = entry.value_from === '-' ? '' : (entry.value_from ?? '');
			const to = entry.value_to === '-' ? '' : (entry.value_to ?? '');
			if (from === to) continue;
			change = { field: entry.attribute, from, to };
		} else continue;
		const actorId = Number(entry.created_by_id) || null;
		const system = !actorId || systemIds.includes(actorId);
		const via = entry.sourceable_type && SOURCES[entry.sourceable_type]
			? { kind: SOURCES[entry.sourceable_type], name: String(entry.sourceable_name ?? '') }
			: null;
		const at = String(entry.created_at ?? '');
		const last = out.at(-1);
		const gap = last && last.actorId === actorId ? Math.abs(Date.parse(last.at) - Date.parse(at)) : Number.POSITIVE_INFINITY;
		const sameVia = (!via && !last?.via) || (via && last?.via && last.via.kind === via.kind && last.via.name === via.name);
		// Zammad marks only some changes of a macro or filter with their source; the rest land within milliseconds.
		const together = gap <= 50 && (!via || !last.via || sameVia);
		if (together || (gap <= 2000 && sameVia)) {
			last.via ??= via;
			if (change.field === 'created') last.changes.unshift(change);
			else last.changes.push(change);
			continue;
		}
		out.push({ at, actorId, actor: system ? null : (userName(actorId) ?? null), via, changes: [change] });
	}
	return out.map(({ actorId: _id, ...entry }) => entry);
}

/**
 * Active macros that Zammad allows on a ticket of this group, with the team a macro sends
 * the ticket to, when it does.
 * @param {any} macros
 * @param {any} groupId
 * @param {(groupId: number) => string | undefined} [groupName]
 */
export function macrosFor(macros, groupId, groupName = (_groupId) => undefined) {
	return (Array.isArray(macros) ? macros : [])
		.filter((macro) => macro?.active !== false)
		.filter((macro) => !macro.group_ids?.length || macro.group_ids.map(Number).includes(Number(groupId)))
		.map((macro) => {
			const target = Number(macro.perform?.['ticket.group_id']?.value);
			const group = Number.isFinite(target) && target !== Number(groupId) ? groupName(target) : undefined;
			return { id: String(macro.id), name: String(macro.name ?? ''), ...(group ? { group } : {}) };
		})
		.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

/**
 * SupportOS runs macros with the integration token and then writes «Макрос «name»» in the
 * person's name (or signed with it). That note tells whose macro run an entry is.
 */
export function macroNote(name) {
	return `Макрос «${name}»`;
}

export function creditMacros(history, articles) {
	const notes = (Array.isArray(articles) ? articles : []).filter((article) => article.internal && String(article.body ?? '').startsWith('Макрос «'));
	return history.map((entry) => {
		if (entry.actor || entry.via?.kind !== 'macro') return entry;
		const at = Date.parse(entry.at);
		const note = notes.find((article) => {
			const gap = Date.parse(article.created_at) - at;
			return gap >= 0 && gap <= 15_000 && String(article.body).startsWith(macroNote(entry.via.name));
		});
		if (!note) return entry;
		const signedBy = /\n\n— (.+)$/.exec(String(note.body))?.[1]?.trim();
		return { ...entry, actor: signedBy || note.author || null };
	});
}
