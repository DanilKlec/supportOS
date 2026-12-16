import { t } from "@/shared/i18n";
import type { TicketMacro } from "../../shared/ticket-macros.js";
import type {
	TicketPriority,
	TicketStatus,
	TicketType,
} from "../../shared/ticket-types.js";
import { authenticatedFetch } from "./authenticated-fetch";

export type TicketPerson = { id: string; name: string };
export type TicketPlayer = {
	login?: string;
	email?: string;
	name?: string;
	project?: string;
	language?: string;
};
export type TicketSourceKind = "chat" | "mail" | "manual";
/** A player's message attached to a ticket, shown in it in full. */
export type TicketQuote = { from: string; at: string | null; text: string };
export type TicketSource = {
	conversationId?: number;
	quotes?: TicketQuote[];
	files?: {
		name: string;
		url?: string;
		messageId?: string;
		fileId?: string;
	}[];
	url?: string;
	mailboxId?: string;
	threadId?: string;
	subject?: string;
	address?: string;
};
export type Ticket = {
	id: string;
	number: number;
	type: string;
	teamId: string;
	status: TicketStatus;
	priority: TicketPriority;
	title: string;
	details: string;
	fields: Record<string, string>;
	player: TicketPlayer;
	sourceKind: TicketSourceKind;
	source: TicketSource;
	resolution: string;
	author: TicketPerson | null;
	assignee: TicketPerson | null;
	createdAt: string;
	updatedAt: string;
	resolvedAt: string | null;
	firstResponseAt: string | null;
	responseDueAt: string | null;
	resolveDueAt: string | null;
	slaPausedAt: string | null;
};
export type TicketAttachment = {
	id: string;
	name: string;
	mime: string;
	size: number;
	createdAt: string;
	uploadedBy: TicketPerson | null;
};
export type TicketEvent = {
	id: number;
	kind:
		| "created"
		| "status"
		| "assignee"
		| "priority"
		| "comment"
		| "attachment";
	body: string;
	data: { from?: string | null; to?: string | null };
	createdAt: string;
	actor: TicketPerson | null;
};
export type TicketMailMessage = {
	id: string;
	date: number;
	from: string;
	to: string;
	cc: string;
	subject: string;
	sent: boolean;
	text: string;
	clipped: boolean;
	attachments: { id: string; name: string; type: string; size: number }[];
};
export type TicketTeamReport = {
	created: number;
	open: number;
	overdue: number;
	resolved: number;
	resolvedOnTime: number | null;
	reactionOnTime: number | null;
	medianReactionMinutes: number | null;
};
export type TicketReport = {
	days: number;
	total: TicketTeamReport;
	teams: (TicketTeamReport & { id: string; name: string })[];
};
export type TicketMeta = {
	/** Every type, archived ones included, as the admin ordered them. */
	types: TicketType[];
	macros: TicketMacro[];
	/** False until the ticket directory migration runs: the lists then come from the code and cannot be edited. */
	catalogStored: boolean;
	teams: { id: string; name: string }[];
	myTeams: string[];
	admin: boolean;
	waiting: number;
	overdue: number;
};
export type TicketDraft = {
	requestId?: string;
	type: string;
	title: string;
	details: string;
	priority?: TicketPriority;
	/** Receiving team; the ticket type's team when left out. */
	team?: string;
	/** One person on the receiving team; empty leaves it to the whole team. */
	assignee?: string;
	fields: Record<string, string>;
	player: TicketPlayer;
	sourceKind: TicketSourceKind;
	source: TicketSource;
};
export type CreatedTicket = {
	id: string;
	number: string;
	title: string;
	url: string;
};
export type TicketChange = {
	id: string;
	status?: TicketStatus;
	priority?: TicketPriority;
	assignee?: string | null;
	resolution?: string;
	comment?: string;
};
export type PlayerTicket = Pick<
	Ticket,
	"id" | "number" | "type" | "teamId" | "status" | "createdAt"
> & {
	/** Only for tickets the agent may open. */
	title: string | null;
};

export type TicketFeedEvent = {
	id: number;
	ticketId: string;
	title: string;
	detail: string;
	createdAt: string;
};

async function request<T>(
	action: string,
	query: Record<string, string> = {},
	body?: unknown,
	signal?: AbortSignal,
): Promise<T> {
	const response = await authenticatedFetch(
		`/api/tickets?${new URLSearchParams({ action, ...query })}`,
		body === undefined
			? { signal }
			: {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				},
	);
	const result = await response.json().catch(() => ({}));
	if (!response.ok)
		throw Object.assign(
			new Error(result.error ?? t("Не удалось загрузить тикеты.")),
			{ status: response.status, code: result.code },
		);
	return result;
}

export const ticketsService = {
	meta: (signal?: AbortSignal) =>
		request<TicketMeta>("meta", {}, undefined, signal),
	list: (
		scope: "team" | "mine" | "assigned",
		state: "open" | "done" | "all",
		team = "",
		signal?: AbortSignal,
		q = "",
	) =>
		request<{ tickets: Ticket[] }>(
			"list",
			{ scope, state, ...(team ? { team } : {}), ...(q ? { q } : {}) },
			undefined,
			signal,
		),
	mail: (id: string, signal?: AbortSignal) =>
		request<{ messages: TicketMailMessage[] }>(
			"mail",
			{ id },
			undefined,
			signal,
		),
	mailAttachment: (id: string, message: string, file: string) =>
		request<{ name: string; type: string; data: string }>("mail-attachment", {
			id,
			message,
			file,
		}),
	merge: (id: string, into: string) =>
		request<{ ticket: Ticket; into: { id: string; number: number } }>(
			"merge",
			{},
			{ id, into },
		),
	remove: (id: string) =>
		request<{ ok: true; number: number }>("delete", {}, { id }),
	report: (days: number, signal?: AbortSignal) =>
		request<TicketReport>("report", { days: String(days) }, undefined, signal),
	feed: (after: number | null, signal?: AbortSignal) =>
		request<{
			cursor: number;
			events: TicketFeedEvent[];
			more?: boolean;
		}>(
			"feed",
			after === null ? {} : { after: String(after) },
			undefined,
			signal,
		),
	player: (player: TicketPlayer, signal?: AbortSignal) =>
		request<{ tickets: PlayerTicket[] }>(
			"player",
			{ login: player.login ?? "", email: player.email ?? "" },
			undefined,
			signal,
		),
	get: (id: string, signal?: AbortSignal) =>
		request<{
			ticket: Ticket;
			events: TicketEvent[];
			attachments: TicketAttachment[];
			canWork: boolean;
			/** Admin and creator: the ticket may be deleted for good. */
			canDelete?: boolean;
		}>("get", { id }, undefined, signal),
	create: (draft: TicketDraft) =>
		request<{ ticket: CreatedTicket }>("create", {}, draft),
	update: (change: TicketChange) =>
		request<{ ticket: Ticket }>("update", {}, change),
	comment: (id: string, body: string) =>
		request<{ ok: true }>("comment", {}, { id, body }),
	attach: (id: string, name: string, data: string) =>
		request<{ attachment: TicketAttachment }>("attach", {}, { id, name, data }),
	attachmentUrl: (id: string, download = false) =>
		request<{ url: string }>("attachment", {
			id,
			...(download ? { download: "1" } : {}),
		}),
	saveType: (type: Omit<TicketType, "id"> & { id?: string }) =>
		request<{ type: TicketType }>("catalog-type", {}, type),
	saveMacro: (macro: Omit<TicketMacro, "id"> & { id?: string }) =>
		request<{ macro: TicketMacro }>("catalog-macro", {}, macro),
	removeMacro: (id: string) =>
		request<{ macro: null }>("catalog-macro", {}, { id, remove: true }),
	team: (team: string, signal?: AbortSignal) =>
		request<{ members: TicketPerson[] }>("team", { team }, undefined, signal),
	teamAdd: (team: string, email: string) =>
		request<{ ok: true }>("team-add", {}, { team, email }),
	teamRemove: (team: string, userId: string) =>
		request<{ ok: true }>("team-remove", {}, { team, userId }),
};
