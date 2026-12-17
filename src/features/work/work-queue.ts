import type { ZammadTicket } from "@/features/zammad/zammad-mock";
import type { ChatwootConversation } from "@/services/chatwoot.service";
import type { MailCase } from "@/services/mail-cases.service";

export type WorkKind = "chat" | "ticket" | "mail";

/** One thing to work on, whatever channel it came from. */
export type WorkItem = {
	key: string;
	kind: WorkKind;
	title: string;
	who: string;
	/** When the player started waiting for us, or when the item last moved. */
	since: number;
	/** The next move is ours: the player wrote last, or nobody has answered. */
	ours: boolean;
	/** Assigned to this person; otherwise it waits in the team's queue. */
	mine: boolean;
	/** When the response target runs out, if one applies. */
	due: number | null;
	chatId?: number;
	ticketId?: string;
	mail?: { boxId: string; threadId: string };
};

const seconds = (value: number | string | null | undefined) => {
	const number = Number(value);
	if (!Number.isFinite(number) || number <= 0) return null;
	return number > 1e12 ? number : number * 1000;
};

export function chatItems(rows: ChatwootConversation[]): WorkItem[] {
	return rows.map((row) => {
		const last = row.last_non_activity_message;
		// Chatwoot: 0 is the player's message, 1 ours, 2 activity.
		const incoming = last && String(last.message_type) === "0";
		const since =
			seconds(row.waiting_since) ??
			seconds(last?.created_at) ??
			seconds(row.updated_at) ??
			Date.now();
		return {
			key: `chat:${row.id}`,
			kind: "chat",
			title: last?.content?.trim().slice(0, 140) || `#${row.id}`,
			who: row.meta?.sender?.name || row.meta?.sender?.email || `#${row.id}`,
			since,
			ours: Boolean(incoming),
			mine: true,
			due: null,
			chatId: row.id,
		};
	});
}

const closedTypes = new Set(["closed", "merged", "removed"]);

export function ticketItems(
	tickets: ZammadTicket[],
	me: string | null,
	groupAgents?: Record<string, string[]>,
): WorkItem[] {
	return tickets
		.filter(
			(ticket) =>
				!ticket.id.startsWith("mail:") &&
				!closedTypes.has(ticket.stateType ?? ticket.state) &&
				ticket.state !== "closed",
		)
		.filter((ticket) =>
			ticket.owner
				? Boolean(me) && ticket.owner === me
				: !me ||
					!groupAgents?.[ticket.group] ||
					groupAgents[ticket.group].includes(me),
		)
		.map((ticket) => ({
			key: `ticket:${ticket.id}`,
			kind: "ticket",
			title: ticket.title,
			who: ticket.customer.name || ticket.customer.email,
			since: Date.parse(ticket.updatedAt) || Date.parse(ticket.createdAt),
			ours: !(ticket.stateType ?? "").startsWith("pending"),
			mine: Boolean(ticket.owner),
			due: ticket.escalationAt ? Date.parse(ticket.escalationAt) : null,
			ticketId: ticket.id,
		}));
}

export function mailItems(
	cases: MailCase[],
	userId: string | undefined,
	slaMinutes = 0,
): WorkItem[] {
	return cases
		.filter((item) => item.status !== "closed")
		.filter((item) =>
			item.assigneeId ? item.assigneeId === userId : item.status === "new",
		)
		.map((item) => {
			const since =
				Date.parse(item.lastInboundAt ?? item.receivedAt) ||
				Date.parse(item.receivedAt);
			return {
				key: `mail:${item.boxId}:${item.threadId}`,
				kind: "mail",
				title: item.subject || item.snippet,
				who: item.player.name || item.player.email || "—",
				since,
				ours: item.status !== "pending",
				mine: Boolean(item.assigneeId),
				due:
					slaMinutes > 0 && !item.firstReplyAt
						? since + slaMinutes * 60_000
						: null,
				mail: { boxId: item.boxId, threadId: item.threadId },
			};
		});
}

/** Ours to answer first, the soonest deadline, then whoever waited longest. */
export function byUrgency(a: WorkItem, b: WorkItem) {
	if (a.ours !== b.ours) return a.ours ? -1 : 1;
	const dueA = a.due ?? Number.POSITIVE_INFINITY;
	const dueB = b.due ?? Number.POSITIVE_INFINITY;
	if (dueA !== dueB) return dueA - dueB;
	return a.since - b.since;
}

/** The next free ticket or letter for "Take next": the same order as the list. */
export function nextFree(items: WorkItem[]) {
	return items
		.filter((item) => !item.mine && item.kind !== "chat")
		.sort(byUrgency)[0];
}
