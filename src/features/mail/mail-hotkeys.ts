import { dialogOpen } from "@/features/chatwoot/inbox-hotkeys";

export type MailHotkey =
	| "next"
	| "previous"
	| "take"
	| "reply"
	| "transfer"
	| "ticket"
	| "compose";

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

/** Same Alt layout as chats, by physical key, so it works in Russian and Latin layouts. */
const altKeys: Record<string, MailHotkey> = {
	ArrowDown: "next",
	ArrowUp: "previous",
	KeyA: "take",
	KeyR: "reply",
	KeyT: "transfer",
	KeyK: "ticket",
	KeyN: "compose",
};

export function mailHotkey(event: KeyLike): MailHotkey | null {
	if (event.defaultPrevented || event.isComposing) return null;
	if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
		return null;
	const action = altKeys[event.code] ?? null;
	if (event.repeat && action !== "next" && action !== "previous") return null;
	return action;
}

function clickable(root: ParentNode, selector: string) {
	const items = [...root.querySelectorAll<HTMLButtonElement>(selector)].filter(
		(item) => !item.disabled,
	);
	return items.at(-1);
}

/**
 * Runs a shortcut against the mail screen. It presses the same buttons an agent
 * would, so every shortcut follows the rules and permissions of its button.
 * Returns false when nothing on screen fits.
 */
export function runMailHotkey(root: HTMLElement, action: MailHotkey) {
	// Never act behind a dialog or an open letter editor: a shortcut there could replace the draft.
	if (dialogOpen() || document.querySelector("dialog[open], .mail-overlay"))
		return false;
	if (action === "next" || action === "previous") {
		const rows = [
			...root.querySelectorAll<HTMLButtonElement>(".mail-list .mail-row"),
		];
		if (!rows.length) return false;
		const index = rows.findIndex(
			(row) => row.getAttribute("aria-pressed") === "true",
		);
		const target =
			index === -1
				? action === "next"
					? rows[0]
					: rows.at(-1)
				: rows[index + (action === "next" ? 1 : -1)];
		if (!target) return false;
		target.click();
		target.focus();
		target.scrollIntoView?.({ block: "nearest" });
		return true;
	}
	const thread = root.querySelector<HTMLElement>(".mail-thread");
	const button =
		action === "compose"
			? clickable(root, "[data-mail-hotkey='compose']")
			: thread && clickable(thread, `[data-mail-hotkey='${action}']`);
	if (!button) return false;
	button.click();
	return true;
}
