import type { MailTicket } from "./MailTickets";
import type { ZammadTicket } from "./zammad-mock";

export function boardTeamMatches(
	ticket: ZammadTicket,
	group: string,
	groupLabels: Record<string, string>,
) {
	if (!group) return true;
	const mail = (ticket as Partial<MailTicket>).mail;
	if (!mail) return ticket.group === group;
	const team = (ticket as MailTicket).team?.trim().toLowerCase();
	return Boolean(
		team &&
			[group, groupLabels[group]].some(
				(name) => name?.trim().toLowerCase() === team,
			),
	);
}

const timestamp = (date?: string | null) => {
	const time = date ? Date.parse(date) : Number.NaN;
	return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY;
};

/** Queue for the selected group. No waiting-on-player or closed work is taken. */
export function ticketQueue(
	tickets: ZammadTicket[],
	{
		me,
		group,
		groupLabels,
		groupAgents,
		lettersOnly,
		mailReady,
		zammadReady,
	}: {
		me: string | null;
		group: string;
		groupLabels: Record<string, string>;
		groupAgents?: Record<string, string[]>;
		lettersOnly?: boolean;
		mailReady: boolean;
		zammadReady: boolean;
	},
) {
	return tickets
		.filter((ticket) => {
			if (ticket.owner || !boardTeamMatches(ticket, group, groupLabels))
				return false;
			const mail = (ticket as Partial<MailTicket>).mail;
			if (mail)
				return (
					mailReady &&
					!mail.assigneeId &&
					(mail.status === "new" || mail.status === "open")
				);
			const state = ticket.stateType ?? ticket.state;
			return (
				!lettersOnly &&
				zammadReady &&
				Boolean(me) &&
				(state === "new" || state === "open") &&
				(!groupAgents?.[ticket.group] ||
					groupAgents[ticket.group].some((name) => name === me))
			);
		})
		.sort(
			(a, b) =>
				timestamp(a.escalationAt) - timestamp(b.escalationAt) ||
				b.priority - a.priority ||
				timestamp(a.createdAt) - timestamp(b.createdAt) ||
				a.id.localeCompare(b.id),
		);
}
