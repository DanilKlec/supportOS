// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import {
	chatDraftsKey,
	chatDraftTtlMs,
	readChatDrafts,
	writeChatDrafts,
} from "./chat-drafts";

const key = chatDraftsKey("user-1");

afterEach(() => sessionStorage.clear());

it("restores reply and note text per conversation", () => {
	writeChatDrafts(
		key,
		new Map([
			[
				7,
				{
					mode: "note",
					reply: "Здравствуйте",
					note: "проверить депозит",
					replyLanguage: "en",
				},
			],
		]),
		1000,
	);
	expect(readChatDrafts(key, 2000).get(7)).toEqual({
		mode: "note",
		reply: "Здравствуйте",
		note: "проверить депозит",
		replyLanguage: "en",
	});
});

it("drops empty drafts and clears storage when none are left", () => {
	writeChatDrafts(
		key,
		new Map([[7, { mode: "reply", reply: "текст", note: "" }]]),
	);
	writeChatDrafts(
		key,
		new Map([[7, { mode: "reply", reply: "  ", note: "" }]]),
	);
	expect(key && sessionStorage.getItem(key)).toBeNull();
});

it("forgets drafts older than the time limit", () => {
	writeChatDrafts(
		key,
		new Map([[7, { mode: "reply", reply: "текст", note: "" }]]),
		0,
	);
	expect(readChatDrafts(key, chatDraftTtlMs + 1).size).toBe(0);
});

it("keeps drafts of different accounts apart and survives broken data", () => {
	writeChatDrafts(
		key,
		new Map([[7, { mode: "reply", reply: "текст", note: "" }]]),
	);
	expect(readChatDrafts(chatDraftsKey("user-2")).size).toBe(0);
	expect(readChatDrafts(chatDraftsKey(undefined)).size).toBe(0);
	if (key) sessionStorage.setItem(key, "{broken");
	expect(readChatDrafts(key).size).toBe(0);
});
