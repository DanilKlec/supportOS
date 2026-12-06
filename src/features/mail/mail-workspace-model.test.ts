import { describe, expect, it } from "vitest";
import type { MailRow } from "@/services/mail.service";
import {
	applyLabelChanges,
	labelChangesFor,
	dropReorder,
	labelCountGroups,
	moveItem,
	orderFolders,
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

describe("orderFolders", () => {
	const list = [
		{ id: "INBOX" },
		{ id: "SENT" },
		{ id: "SPAM" },
		{ id: "TRASH" },
	];
	const ids = (items: { id: string }[]) => items.map(({ id }) => id);

	it("keeps the built-in order when nothing is saved", () => {
		expect(ids(orderFolders(list, []))).toEqual([
			"INBOX",
			"SENT",
			"SPAM",
			"TRASH",
		]);
		expect(ids(orderFolders(list, undefined))).toEqual([
			"INBOX",
			"SENT",
			"SPAM",
			"TRASH",
		]);
	});

	it("follows the saved order, skips unknown ids and appends the rest", () => {
		expect(ids(orderFolders(list, ["SPAM", "GONE", "INBOX", "SPAM"]))).toEqual([
			"SPAM",
			"INBOX",
			"SENT",
			"TRASH",
		]);
	});
});

describe("moveItem", () => {
	it("swaps with the neighbour and leaves the ends in place", () => {
		expect(moveItem(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
		expect(moveItem(["a", "b", "c"], 1, 1)).toEqual(["a", "c", "b"]);
		expect(moveItem(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
		expect(moveItem(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]);
	});
});

describe("dropReorder", () => {
	const ids = ["a", "b", "c", "d"];
	it("drops before or after the target", () => {
		expect(dropReorder(ids, "d", "a", "before")).toEqual(["d", "a", "b", "c"]);
		expect(dropReorder(ids, "a", "c", "after")).toEqual(["b", "c", "a", "d"]);
		expect(dropReorder(ids, "a", "d", "after")).toEqual(["b", "c", "d", "a"]);
	});
	it("ignores drops on itself and unknown ids", () => {
		expect(dropReorder(ids, "b", "b", "after")).toEqual(ids);
		expect(dropReorder(ids, "x", "b", "after")).toEqual(ids);
	});
});
