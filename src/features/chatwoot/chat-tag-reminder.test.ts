// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
	initialChatTags,
	needsTagReminder,
	rememberInitialChatTags,
} from "./chat-tag-reminder";

afterEach(() => sessionStorage.clear());

describe("needsTagReminder", () => {
	it("reminds when the chat has no tags or only the bot's", () => {
		expect(needsTagReminder([], undefined)).toBe(true);
		expect(needsTagReminder(["deposit_500"], ["deposit_500"])).toBe(true);
		expect(needsTagReminder(["Deposit_500"], ["deposit_500"])).toBe(true);
	});

	it("does not remind once the agent added a tag of their own", () => {
		expect(
			needsTagReminder(["deposit_500", "verification"], ["deposit_500"]),
		).toBe(false);
		expect(needsTagReminder(["verification"], [])).toBe(false);
		expect(needsTagReminder(["verification"], undefined)).toBe(false);
	});
});

describe("initial chat tags", () => {
	it("keeps the first snapshot per account and chat", () => {
		rememberInitialChatTags("u1", 7, ["deposit_500"]);
		rememberInitialChatTags("u1", 7, ["deposit_500", "verification"]);
		expect(initialChatTags("u1", 7)).toEqual(["deposit_500"]);
		expect(initialChatTags("u2", 7)).toBeUndefined();
		expect(initialChatTags(undefined, 7)).toBeUndefined();
	});

	it("survives broken storage", () => {
		sessionStorage.setItem("supportos:chatwoot:initial-tags:u1", "{broken");
		expect(initialChatTags("u1", 7)).toBeUndefined();
		rememberInitialChatTags("u1", 7, []);
		expect(initialChatTags("u1", 7)).toEqual([]);
	});
});
