import { describe, expect, it } from "vitest";
import type { MailRow } from "@/services/mail.service";
import {
	applyLabelChanges,
	labelChangesFor,
	labelCountGroups,
	systemCountIds,
	threadClosingActions,
	threadLeavesFolder,
	virtualCountIds,
} from "./mail-workspace-model";

function row(patch: Partial<MailRow> = {}): MailRow {
	return {
		id: "m1",
		threadId: "t1",
		labels: ["INBOX", "UNREAD"],
		count: 1,
		date: 0,
		from: "",
		to: "",
		cc: "",
		bcc: "",
		subject: "",
		snippet: "",
		replyTo: null,
		messageId: null,
		...patch,
	};
}

const changes = (request: Parameters<typeof labelChangesFor>[0]) => {
	const { add, remove } = labelChangesFor(request);
	return { add, remove: [...remove] };
};

describe("labelCountGroups", () => {
	it("asks for system folders without the virtual ones, then virtual, then sorted labels in batches", () => {
		expect(systemCountIds).toBe(
			"INBOX,STARRED,SENT,DRAFT,IMPORTANT,SPAM,TRASH",
		);
		expect(virtualCountIds).toBe("ALL,SNOOZED");
		expect(labelCountGroups(["c", "a", "b"], 2)).toEqual([
			systemCountIds,
			virtualCountIds,
			"a,b",
			"c",
		]);
		expect(labelCountGroups([])).toEqual([systemCountIds, virtualCountIds]);
	});

	it("does not reorder the caller's array", () => {
		const ids = ["b", "a"];
		labelCountGroups(ids);
		expect(ids).toEqual(["b", "a"]);
	});
});

describe("labelChangesFor", () => {
	const base = { id: "t1", box: "box" };

	it("maps read and unread to the UNREAD label", () => {
		expect(changes({ ...base, action: "read" })).toEqual({
			add: [],
			remove: ["UNREAD"],
		});
		expect(changes({ ...base, action: "unread" })).toEqual({
			add: ["UNREAD"],
			remove: [],
		});
	});

	it("adds, removes and moves user labels", () => {
		expect(changes({ ...base, action: "add-label", label: "L1" })).toEqual({
			add: ["L1"],
			remove: [],
		});
		expect(changes({ ...base, action: "remove-label", label: "L1" })).toEqual({
			add: [],
			remove: ["L1"],
		});
		expect(
			changes({ ...base, action: "move-label", label: "L2", source: "INBOX" }),
		).toEqual({ add: ["L2"], remove: ["INBOX"] });
	});

	it("removes the source folder for other actions and prefers explicit label sets", () => {
		expect(changes({ ...base, action: "archive", source: "INBOX" })).toEqual({
			add: [],
			remove: ["INBOX"],
		});
		expect(changes({ ...base, action: "trash" })).toEqual({
			add: [],
			remove: [],
		});
		expect(
			changes({
				...base,
				action: "set-labels",
				label: "ignored",
				labels: { add: ["A"], remove: ["B", "C"] },
			}),
		).toEqual({ add: ["A"], remove: ["B", "C"] });
	});
});

describe("applyLabelChanges", () => {
	it("changes only rows of the thread and keeps labels unique", () => {
		const own = row();
		const other = row({ threadId: "t2" });

		expect(
			applyLabelChanges(own, "t1", ["STARRED", "INBOX"], new Set(["UNREAD"]))
				.labels,
		).toEqual(["INBOX", "STARRED"]);
		expect(applyLabelChanges(other, "t1", ["STARRED"], new Set())).toBe(other);
	});
});

describe("threadLeavesFolder", () => {
	it("is true when the folder label is removed, or INBOX is removed from a category", () => {
		const remove = new Set(["INBOX"]);

		expect(threadLeavesFolder("INBOX", remove)).toBe(true);
		expect(threadLeavesFolder("CATEGORY_SOCIAL", remove)).toBe(true);
		expect(threadLeavesFolder("STARRED", remove)).toBe(false);
		expect(threadLeavesFolder("L1", new Set(["L1"]))).toBe(true);
	});
});

describe("threadClosingActions", () => {
	it("closes the thread when it moves away, not when it is only marked", () => {
		expect(threadClosingActions.has("archive")).toBe(true);
		expect(threadClosingActions.has("move-label")).toBe(true);
		expect(threadClosingActions.has("read")).toBe(false);
		expect(threadClosingActions.has("add-label")).toBe(false);
	});
});
