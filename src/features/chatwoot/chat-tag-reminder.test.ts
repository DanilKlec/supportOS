import { describe, expect, it } from "vitest";
import { isBotTag, needsTagReminder } from "./chat-tag-reminder";

describe("isBotTag", () => {
	it("recognises the chatbot's tags", () => {
		for (const tag of ["chatbot", "bot", "Chatbot_handoff", "bot-transfer"])
			expect(isBotTag(tag)).toBe(true);
		for (const tag of ["verification", "deposit_500", "vip"])
			expect(isBotTag(tag)).toBe(false);
	});
});

describe("needsTagReminder", () => {
	it("reminds when the chat has no tags or only the bot's", () => {
		expect(needsTagReminder([])).toBe(true);
		expect(needsTagReminder(["chatbot"])).toBe(true);
		expect(needsTagReminder(["bot", "chatbot"])).toBe(true);
	});

	it("does not remind once the chat has a tag of the agent's", () => {
		expect(needsTagReminder(["chatbot", "verification"])).toBe(false);
		expect(needsTagReminder(["deposit_500"])).toBe(false);
	});
});
