import { expect, it } from "vitest";
import type { HistoryEntry } from "@/services/zammad.service";
import { groupThread } from "./ticket-thread";
import type { ZammadArticle } from "./zammad-mock";

const time = (second: number) => new Date(second * 1000).toISOString();
const article = (second: number): ZammadArticle => ({
	id: String(second),
	from: "QA",
	sender: "customer",
	type: "email",
	internal: false,
	body: "Text",
	at: time(second),
});
const event = (second: number, field = "owner"): HistoryEntry => ({
	at: time(second),
	actor: "QA",
	via: null,
	changes: [{ field, from: "first", to: "second" }],
});

it("groups adjacent system changes but keeps messages in chronological order", () => {
	const thread = groupThread(
		[article(3), article(7)],
		[event(1, "created"), event(2), event(4), event(5), event(9)],
	);
	expect(
		thread.map((entry) =>
			entry.kind === "message"
				? entry.article.id
				: entry.events.map(({ at }) => at),
		),
	).toEqual([[time(2)], "3", [time(4), time(5)], "7", [time(9)]]);
});
