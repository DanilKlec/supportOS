/**
 * Keeps the text of unsent chat replies and notes for the browser tab, so a
 * reload, a crash-restore or leaving the inbox does not lose what the agent typed.
 * Attachments are not kept: a File cannot be stored. sessionStorage is used on
 * purpose: drafts with client data do not outlive the tab on a shared computer.
 */
export type SavedChatDraft = {
	mode: "reply" | "note";
	reply: string;
	note: string;
	replyLanguage?: string;
};

type Stored = { v: 1; savedAt: number; drafts: Record<string, SavedChatDraft> };

export const chatDraftTtlMs = 12 * 60 * 60 * 1000;
const maxDrafts = 50;
const maxText = 20_000;

export function chatDraftsKey(userId: string | undefined) {
	return userId ? `supportos:chatwoot:drafts:${userId}` : null;
}

function storage(): Storage | null {
	try {
		return typeof sessionStorage === "undefined" ? null : sessionStorage;
	} catch {
		return null;
	}
}

function text(value: unknown) {
	return typeof value === "string" ? value.slice(0, maxText) : "";
}

export function readChatDrafts(key: string | null, now = Date.now()) {
	const drafts = new Map<number, SavedChatDraft>();
	const store = key ? storage() : null;
	if (!store || !key) return drafts;
	try {
		const saved = JSON.parse(store.getItem(key) ?? "null") as Stored | null;
		if (!saved || saved.v !== 1 || now - saved.savedAt > chatDraftTtlMs) {
			store.removeItem(key);
			return drafts;
		}
		for (const [id, draft] of Object.entries(saved.drafts ?? {})) {
			const conversationId = Number(id);
			if (!Number.isSafeInteger(conversationId) || !draft) continue;
			const entry: SavedChatDraft = {
				mode: draft.mode === "note" ? "note" : "reply",
				reply: text(draft.reply),
				note: text(draft.note),
				...(typeof draft.replyLanguage === "string"
					? { replyLanguage: draft.replyLanguage }
					: {}),
			};
			if (entry.reply || entry.note) drafts.set(conversationId, entry);
		}
	} catch {
		// A broken entry must not break the inbox.
	}
	return drafts;
}

export function writeChatDrafts(
	key: string | null,
	drafts: ReadonlyMap<number, SavedChatDraft>,
	now = Date.now(),
) {
	const store = key ? storage() : null;
	if (!store || !key) return;
	const entries = [...drafts]
		.filter(([, draft]) => draft.reply.trim() || draft.note.trim())
		.slice(-maxDrafts);
	try {
		if (!entries.length) store.removeItem(key);
		else
			store.setItem(
				key,
				JSON.stringify({
					v: 1,
					savedAt: now,
					drafts: Object.fromEntries(
						entries.map(([id, draft]) => [
							id,
							{ ...draft, reply: text(draft.reply), note: text(draft.note) },
						]),
					),
				} satisfies Stored),
			);
	} catch {
		// Storage full or blocked: the draft stays in memory for this session.
	}
}
