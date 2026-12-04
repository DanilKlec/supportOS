export type InboxHotkey =
	| "next-chat"
	| "previous-chat"
	| "take-oldest"
	| "resolve"
	| "transfer"
	| "ticket"
	| "toggle-note"
	| "binds";

type KeyLike = Pick<
	KeyboardEvent,
	| "code"
	| "altKey"
	| "ctrlKey"
	| "metaKey"
	| "shiftKey"
	| "repeat"
	| "isComposing"
	| "defaultPrevented"
>;

const altKeys: Record<string, InboxHotkey> = {
	ArrowDown: "next-chat",
	ArrowUp: "previous-chat",
	KeyN: "take-oldest",
	KeyR: "resolve",
	KeyT: "transfer",
	KeyK: "ticket",
	KeyM: "toggle-note",
};

/**
 * Inbox shortcuts. They use physical key codes, so they work the same in the
 * Russian and Latin layouts, and also while the agent is typing a reply.
 */
export function inboxHotkey(event: KeyLike): InboxHotkey | null {
	if (event.defaultPrevented || event.isComposing) return null;
	if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
		const action = altKeys[event.code] ?? null;
		// Holding an arrow walks through the list; other actions fire once.
		if (event.repeat && action !== "next-chat" && action !== "previous-chat")
			return null;
		return action;
	}
	if (
		(event.ctrlKey || event.metaKey) &&
		!event.altKey &&
		!event.shiftKey &&
		!event.repeat &&
		event.code === "Slash"
	)
		return "binds";
	return null;
}

export function dialogOpen() {
	return Boolean(document.querySelector('[aria-modal="true"]'));
}

/** Rows in list order; returns the neighbour of the active one, or the first row. */
export function adjacentChatId(
	ids: readonly number[],
	activeId: number | null | undefined,
	step: 1 | -1,
) {
	if (!ids.length) return null;
	const index = activeId == null ? -1 : ids.indexOf(activeId);
	if (index === -1) return step === 1 ? ids[0] : ids[ids.length - 1];
	const next = ids[index + step];
	return next ?? null;
}
