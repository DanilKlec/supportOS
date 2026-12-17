import { describe, expect, it } from "vitest";
import type { MailTicket } from "./MailTickets";
import { boardTeamMatches, ticketQueue } from "./ticket-queue";
import type { ZammadTicket } from "./zammad-mock";

const t = (id: string, values: Partial<ZammadTicket> = {}): ZammadTicket => ({
	id,
	number: id,
	title: id,
	state: "open",
	priority: 2,
	group: "Team A",
	owner: null,
	customer: { name: "", email: "" },
	channel: "email",
	tags: [],
	createdAt: "2026-12-01T08:00:00Z",
	updatedAt: "2026-12-01T08:00:00Z",
	escalationAt: null,
	pendingUntil: null,
	articles: [],
	articleCount: 0,
	...values,
});

const m = (
	id: string,
	values: Partial<MailTicket["mail"]> = {},
	team: string | null = "Support",
): MailTicket => ({
	...t(`mail:box:${id}`, {
		state: "new",
		group: "",
		escalationAt: "2026-12-01T09:00:00Z",
	}),
	team,
	related: [],
	mail: {
		boxId: "box",
		address: "qa@example.test",
		threadId: id,
		number: 1,
		status: "new",
		subject: id,
		snippet: "",
		player: { email: null, name: null },
		tags: [],
		assigneeId: null,
		receivedAt: "2026-12-01T08:00:00Z",
		lastInboundAt: null,
		firstReplyAt: null,
		lastReplyAt: null,
		closedAt: null,
		inbound: 1,
		replies: 0,
		...values,
	},
});

const scope = {
	me: "QA",
	group: "Team A",
	groupLabels: { "Team A": "Support" },
	groupAgents: { "Team A": ["QA"], "Team B": ["Other"] },
	mailReady: true,
	zammadReady: true,
};

describe("unified ticket queue", () => {
	it("sorts both sources by deadline, then priority and age", () => {
		const bySla = t("first", { escalationAt: "2026-12-01T08:45:00Z" });
		const urgent = t("urgent", { priority: 3 });
		const oldest = t("old", { createdAt: "2026-12-01T07:00:00Z" });
		const normal = t("normal");
		const letter = m("letter");
		expect(ticketQueue([normal, urgent, letter, bySla, oldest], scope)).toEqual(
			[bySla, letter, urgent, oldest, normal],
		);
	});

	it("only claims unassigned actionable work and respects the selected group", () => {
		const ticket = t("zammad");
		const letter = m("mapped", {}, " support ");
		const rows = [
			ticket,
			letter,
			t("wait", { state: "pending reminder" }),
			t("closed", { state: "closed" }),
			t("owned", { owner: "QA" }),
			t("other group", { group: "Team B" }),
			m("assigned", { assigneeId: "already-owned" }),
			m("pending", { status: "pending" }),
			m("closed", { status: "closed" }),
			m("untriaged", {}, null),
			m("other", {}, "Risk"),
		];
		expect(boardTeamMatches(letter, "Team A", scope.groupLabels)).toBe(true);
		expect(ticketQueue(rows, scope)).toEqual([letter, ticket]);
		expect(ticketQueue(rows, { ...scope, lettersOnly: true })).toEqual([
			letter,
		]);
		expect(ticketQueue(rows, { ...scope, zammadReady: false })).toEqual([
			letter,
		]);
		expect(ticketQueue(rows, { ...scope, mailReady: false })).toEqual([ticket]);
		expect(
			ticketQueue(rows, {
				...scope,
				group: "",
				groupAgents: { "Team A": [], "Team B": [] },
			}).every((row) => row.id.startsWith("mail:")),
		).toBe(true);
	});
});
