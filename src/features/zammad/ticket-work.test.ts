// @vitest-environment jsdom
import { expect, it } from "vitest";
import { hasNews, nextTicket } from "./TicketWork";
import type { ZammadTicket } from "./zammad-mock";

const ticket = (id: string, extra: Partial<ZammadTicket> = {}) =>
	({
		id,
		number: id,
		title: id,
		state: "open",
		priority: 2,
		group: "Support",
		owner: null,
		customer: { name: "", email: "" },
		channel: "email",
		tags: [],
		createdAt: "2026-01-15T08:00:00Z",
		updatedAt: "2026-01-15T08:00:00Z",
		escalationAt: null,
		pendingUntil: null,
		articles: [],
		...extra,
	}) as ZammadTicket;

it("takes the free ticket whose SLA ends first, then the most urgent, then the oldest", () => {
	const tickets = [
		ticket("old", { createdAt: "2026-01-15T06:00:00Z" }),
		ticket("urgent", { priority: 3 }),
		ticket("sla", { escalationAt: "2026-01-15T12:30:00Z" }),
		ticket("taken", { owner: "Олег", escalationAt: "2026-01-15T09:00:00Z" }),
		ticket("closed", { state: "closed", stateType: "closed", priority: 3 }),
		ticket("other-team", {
			group: "VIP",
			escalationAt: "2026-01-15T09:00:00Z",
		}),
	];
	const groups = { Support: ["Анна"], VIP: ["Олег"] };
	expect(nextTicket(tickets, "Анна", groups)?.id).toBe("sla");
	expect(nextTicket(tickets.slice(0, 2), "Анна", groups)?.id).toBe("urgent");
	expect(nextTicket([tickets[0]], "Анна", groups)?.id).toBe("old");
	expect(nextTicket([tickets[3], tickets[4]], "Анна", groups)).toBeUndefined();
});

it("flags a ticket changed after the agent last looked, never one not opened yet", () => {
	const seen = { a: "2026-01-15T08:00:00Z" };
	expect(
		hasNews(ticket("a", { updatedAt: "2026-01-15T09:00:00Z" }), seen),
	).toBe(true);
	expect(
		hasNews(ticket("a", { updatedAt: "2026-01-15T08:00:03Z" }), seen),
	).toBe(false);
	expect(
		hasNews(ticket("b", { updatedAt: "2026-01-15T09:00:00Z" }), seen),
	).toBe(false);
});
