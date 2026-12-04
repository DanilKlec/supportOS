import { describe, expect, it } from "vitest";
import { adjacentChatId, inboxHotkey } from "./inbox-hotkeys";

const key = (code: string, extra: Partial<KeyboardEvent> = {}) =>
	({
		code,
		altKey: false,
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		repeat: false,
		isComposing: false,
		defaultPrevented: false,
		...extra,
	}) as KeyboardEvent;

describe("inboxHotkey", () => {
	it("maps Alt shortcuts by physical key", () => {
		expect(inboxHotkey(key("ArrowDown", { altKey: true }))).toBe("next-chat");
		expect(inboxHotkey(key("ArrowUp", { altKey: true }))).toBe("previous-chat");
		expect(inboxHotkey(key("KeyN", { altKey: true }))).toBe("take-oldest");
		expect(inboxHotkey(key("KeyR", { altKey: true }))).toBe("resolve");
		expect(inboxHotkey(key("KeyT", { altKey: true }))).toBe("transfer");
		expect(inboxHotkey(key("KeyK", { altKey: true }))).toBe("ticket");
		expect(inboxHotkey(key("KeyM", { altKey: true }))).toBe("toggle-note");
		expect(inboxHotkey(key("Slash", { ctrlKey: true }))).toBe("binds");
		expect(inboxHotkey(key("Slash", { metaKey: true }))).toBe("binds");
	});

	it("ignores other modifiers, plain keys, composition and repeats of one-shot actions", () => {
		expect(inboxHotkey(key("KeyR"))).toBeNull();
		expect(
			inboxHotkey(key("KeyR", { altKey: true, ctrlKey: true })),
		).toBeNull();
		expect(
			inboxHotkey(key("KeyR", { altKey: true, shiftKey: true })),
		).toBeNull();
		expect(inboxHotkey(key("KeyR", { altKey: true, repeat: true }))).toBeNull();
		expect(inboxHotkey(key("ArrowDown", { altKey: true, repeat: true }))).toBe(
			"next-chat",
		);
		expect(
			inboxHotkey(key("KeyR", { altKey: true, isComposing: true })),
		).toBeNull();
		expect(
			inboxHotkey(key("KeyR", { altKey: true, defaultPrevented: true })),
		).toBeNull();
		expect(inboxHotkey(key("Digit1", { altKey: true }))).toBeNull();
	});
});

describe("adjacentChatId", () => {
	it("walks the list and stops at its ends", () => {
		expect(adjacentChatId([1, 2, 3], 2, 1)).toBe(3);
		expect(adjacentChatId([1, 2, 3], 2, -1)).toBe(1);
		expect(adjacentChatId([1, 2, 3], 3, 1)).toBeNull();
		expect(adjacentChatId([1, 2, 3], null, 1)).toBe(1);
		expect(adjacentChatId([1, 2, 3], 9, -1)).toBe(3);
		expect(adjacentChatId([], 1, 1)).toBeNull();
	});
});
