import { expect, it } from "vitest";
import type { ZammadTicket } from "@/features/zammad/zammad-mock";
import type { MailCase } from "@/services/mail-cases.service";
import {
	byUrgency,
	chatItems,
	mailItems,
	nextFree,
	ticketItems,
} from "./work-queue";

const ticket = (
	id: string,
	owner: string | null,
	extra: Partial<ZammadTicket> = {},
) =>
	({
		id,
		number: id,
		title: id,
		state: "open",
		stateType: "open",
		priority: 2,
		group: "Support",
		owner,
		customer: { name: id, email: `${id}@x.test` },
		channel: "email",
		tags: [],
		createdAt: "2026-01-15T10:00:00Z",
		updatedAt: "2026-01-15T10:00:00Z",
		escalationAt: null,
		pendingUntil: null,
		articles: [],
		...extra,
	}) as ZammadTicket;

it("keeps my open tickets and the free ones I may own", () => {
	const items = ticketItems(
		[
			ticket("1", "Анна"),
			ticket("2", "Борис"),
			ticket("3", null),
			ticket("4", null, { group: "VIP" }),
			ticket("5", "Анна", { stateType: "closed" }),
			ticket("mail:b:t", null),
		],
		"Анна",
		{ VIP: ["Борис"] },
	);
	expect(items.map((item) => [item.ticketId, item.mine])).toEqual([
		["1", true],
		["3", false],
	]);
});

it("counts a chat as ours when the player wrote last", () => {
	const [mine, theirs] = chatItems([
		{
			id: 1,
			status: "open",
			last_non_activity_message: {
				id: 1,
				message_type: 0,
				created_at: 1_700_000_000,
			},
		},
		{
			id: 2,
			status: "open",
			last_non_activity_message: {
				id: 2,
				message_type: 1,
				created_at: 1_700_000_000,
			},
		},
	]);
	expect(mine.ours).toBe(true);
	expect(theirs.ours).toBe(false);
	expect(mine.since).toBe(1_700_000_000_000);
});

it("takes my letters and new free ones, with the response deadline", () => {
	const base = {
		address: "a",
		number: 1,
		subject: "s",
		snippet: "",
		player: { email: null, name: null },
		tags: [],
		receivedAt: "2026-01-15T10:00:00Z",
		lastInboundAt: null,
		firstReplyAt: null,
		lastReplyAt: null,
		closedAt: null,
		inbound: 1,
		replies: 0,
	};
	const items = mailItems(
		[
			{ ...base, boxId: "b", threadId: "1", status: "new", assigneeId: null },
			{ ...base, boxId: "b", threadId: "2", status: "open", assigneeId: null },
			{
				...base,
				boxId: "b",
				threadId: "3",
				status: "pending",
				assigneeId: "me",
			},
			{
				...base,
				boxId: "b",
				threadId: "4",
				status: "open",
				assigneeId: "other",
			},
		] as MailCase[],
		"me",
		60,
	);
	expect(items.map((item) => item.mail?.threadId)).toEqual(["1", "3"]);
	expect(items[0].due).toBe(Date.parse("2026-01-15T11:00:00Z"));
	expect(items[1]).toMatchObject({ mine: true, ours: false });
});

it("puts our move first, then the nearest deadline, then the longest wait", () => {
	const item = (
		key: string,
		ours: boolean,
		due: number | null,
		since: number,
		mine = false,
	) =>
		({
			key,
			kind: "ticket",
			title: key,
			who: key,
			ours,
			due,
			since,
			mine,
		}) as const;
	const sorted = [
		item("a", false, null, 1),
		item("b", true, null, 5),
		item("c", true, 10, 9),
		item("d", true, null, 2),
	].sort(byUrgency);
	expect(sorted.map(({ key }) => key)).toEqual(["c", "d", "b", "a"]);
	expect(
		nextFree([item("x", true, null, 1, true), item("y", true, null, 3)])?.key,
	).toBe("y");
});
