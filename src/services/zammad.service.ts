import type { ZammadTicket } from "@/features/zammad/zammad-mock";
import { t } from "@/shared/i18n";
import { authenticatedFetch } from "./authenticated-fetch";

export type ZammadMeta =
	| { connected: false }
	| {
			connected: true;
			baseUrl: string;
			lastSyncAt: string | null;
			lastError: string | null;
			me: string | null;
			publicEmail?: boolean;
			groups: string[];
			/** Zammad group name → linked SupportOS team name. */
			groupLabels?: Record<string, string>;
			agents: string[];
			/** Zammad group name → agents who can own its tickets. */
			groupAgents?: Record<string, string[]>;
			states: { name: string; type: string }[];
	  };

export type ZammadDelivery = {
	id: string;
	trigger_name: string;
	ticket_id: number | null;
	ok: boolean;
	note: string;
	received_at: string;
};

export type ZammadConnection = {
	connected: boolean;
	baseUrl: string;
	hasToken: boolean;
	hasSecret: boolean;
	syncEnabled: boolean;
	lastSyncAt: string | null;
	lastError: string | null;
	/** The server's minute timer for mail and Zammad (null before its migration). */
	background?: { ranAt: string; ok: boolean } | null;
	deliveries: ZammadDelivery[];
};

export type ZammadAdmin = ZammadConnection & {
	webhookUrl: string;
	groups: {
		id: number;
		name: string;
		active: boolean;
		team_id: string | null;
	}[];
	teams: { id: string; name: string }[];
	agents: { id: number; name: string; email: string; linked: boolean }[];
};

export type Figures = {
	created: number;
	closed: number;
	replies: number;
	notes: number;
	touched: number;
	firstResponses: number;
	frtMedianMin: number | null;
	resolutionMedianMin: number | null;
	slaBreaches: number;
	reopened: number;
	openNow: number;
};

export type ProductivityStats = {
	connected: boolean;
	lastSyncAt: string | null;
	from: string;
	to: string;
	totals: Figures & { unassignedOpen: number };
	before: Figures;
	agents: (Figures & {
		id: number;
		name: string;
		email: string;
		userId: string | null;
		before: Figures;
	})[];
	teams: (Figures & { id: string; name: string; before: Figures })[];
	/** The team every figure is limited to, or null for all tickets. */
	team: string | null;
	/** Teams linked to a Zammad group: the choices of the team filter. */
	teamList: { id: string; name: string }[];
	/** The person every total is limited to, or null for the whole team. */
	agent?: number | null;
	/** Everyone who can be picked in the person filter. */
	agentList?: { id: number; name: string; userId: string | null }[];
	daily: { date: string; created: number; closed: number; replies: number }[];
	heatmap: number[][];
};

async function request<T>(
	action: string,
	query: Record<string, string> = {},
	body?: unknown,
	signal?: AbortSignal,
): Promise<T> {
	const response = await authenticatedFetch(
		`/api/zammad?${new URLSearchParams({ action, ...query })}`,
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
			new Error(result.error ?? t("Zammad временно недоступен.")),
			{ status: response.status, code: result.code },
		);
	return result;
}

export type TicketChange = {
	state?: string;
	priority?: number;
	group?: string;
	owner?: string | null;
	pendingUntil?: string | null;
	addTags?: string[];
	removeTags?: string[];
};

export type HistoryChange = {
	field: string;
	from?: string;
	to?: string;
};

export type HistoryEntry = {
	at: string;
	/** Null when Zammad or SupportOS made the change itself. */
	actor: string | null;
	via: {
		kind: "macro" | "trigger" | "filter" | "scheduler";
		name: string;
	} | null;
	changes: HistoryChange[];
};

export type ZammadNotice = {
	id: number;
	ticket_id: string;
	kind: "resolved" | "mention";
	title: string;
	detail: string;
	created_at: string;
};

export const zammadService = {
	queueNext: (group: string, exclude: string) =>
		request<{ ticket: ZammadTicket | null }>("queue-next", { group, exclude }),
	history: (id: string, signal?: AbortSignal) =>
		request<{ history: HistoryEntry[] }>("history", { id }, undefined, signal),
	macros: (id: string, signal?: AbortSignal) =>
		request<{ macros: { id: string; name: string }[] }>(
			"macros",
			{ id },
			undefined,
			signal,
		),
	groupMacros: (group: string, signal?: AbortSignal) =>
		request<{ macros: { id: string; name: string; group?: string }[] }>(
			"macros",
			{ group },
			undefined,
			signal,
		),
	macro: (id: string, macro: string) =>
		request<{ ticket: ZammadTicket }>("macro", {}, { id, macro }),
	meta: (signal?: AbortSignal) =>
		request<ZammadMeta>("meta", {}, undefined, signal),
	player: (email: string, signal?: AbortSignal) =>
		request<{
			tickets: Pick<ZammadTicket, "id" | "number" | "title" | "state">[];
		}>("player", { email }, undefined, signal),
	list: (q = "", signal?: AbortSignal) =>
		request<{ tickets: ZammadTicket[]; lastSyncAt: string | null }>(
			"list",
			q ? { q } : {},
			undefined,
			signal,
		),
	ticket: (id: string, signal?: AbortSignal) =>
		request<{ ticket: ZammadTicket }>("ticket", { id }, undefined, signal),
	take: (id: string) => request<{ ticket: ZammadTicket }>("take", {}, { id }),
	update: (id: string, change: TicketChange) =>
		request<{ ticket: ZammadTicket }>("update", {}, { id, ...change }),
	article: (id: string, body: string, internal: boolean, state?: string) =>
		request<{ ticket: ZammadTicket }>(
			"article",
			{},
			{ id, body, internal, ...(state ? { state } : {}) },
		),
	/** A file of a ticket message, for a preview or a download. */
	file: async (
		ticketId: string,
		articleId: string,
		fileId: number,
		signal?: AbortSignal,
	) => {
		const response = await authenticatedFetch(
			`/api/zammad?${new URLSearchParams({ action: "attachment", id: ticketId, article: articleId, file: String(fileId) })}`,
			{ signal },
		);
		if (!response.ok) {
			const result = await response.json().catch(() => ({}));
			throw new Error(result.error ?? t("Файл не загрузился."));
		}
		return response.blob();
	},
	/** Closes the ticket with a result for the player; whoever created it is told. */
	resolve: (id: string, summary: string) =>
		request<{ ticket: ZammadTicket }>("resolve", {}, { id, summary }),
	/** The mailbox, its project and the thread of the letter the ticket was made from. */
	replyBox: (id: string, project: string | null, signal?: AbortSignal) =>
		request<{
			mailboxId: string | null;
			departmentId: string | null;
			threadId: string | null;
			project: ReplyProject | null;
			teams?: string[];
		}>("reply-box", { id, ...(project ? { project } : {}) }, undefined, signal),
	notices: (since: number | null, signal?: AbortSignal) =>
		request<{
			ready: boolean;
			cursor: number;
			notices: ZammadNotice[];
		}>(
			"notices",
			since == null ? {} : { since: String(since) },
			undefined,
			signal,
		),
	create: (input: {
		title: string;
		group: string;
		customerEmail: string;
		body: string;
		priority: number;
		owner?: string | null;
		internal: boolean;
		macro?: string;
	}) => request<{ ticket: ZammadTicket }>("create", {}, input),
	admin: (signal?: AbortSignal) =>
		request<ZammadAdmin>("admin", {}, undefined, signal),
	saveSettings: (input: {
		baseUrl?: string;
		token?: string;
		newSecret?: boolean;
		syncEnabled?: boolean;
	}) => request<ZammadConnection & { secret?: string }>("settings", {}, input),
	disconnect: () => request<ZammadConnection>("disconnect", {}, {}),
	check: () =>
		request<{ ok: true; as: string; groups: number }>("check", {}, {}),
	sync: () =>
		request<{ copied: number; complete: boolean; at: string }>("sync", {}, {}),
	syncTeams: () =>
		request<{
			groupsCreated: number;
			groupsLinked: number;
			agentsCreated: number;
			agentsUpdated: number;
			problems: string[];
		}>("teams-sync", {}, {}),
	addGroup: (name: string, teamId: string | null) =>
		request<{ group: { id: number; name: string } }>(
			"group-add",
			{},
			{ name, teamId },
		),
	deleteGroup: (groupId: number) =>
		request<{ deleted: boolean; reason?: string }>(
			"group-delete",
			{},
			{ groupId },
		),
	linkGroup: (groupId: number, teamId: string | null) =>
		request<{ ok: true }>("group-team", {}, { groupId, teamId }),
	stats: (
		query: {
			from: string;
			to: string;
			tz: string;
			team?: string;
			/** A Zammad person id: that person's own figures. */
			agent?: string;
		},
		signal?: AbortSignal,
	) =>
		request<ProductivityStats>(
			"stats",
			Object.fromEntries(
				Object.entries(query).filter(([, value]) => value),
			) as Record<string, string>,
			undefined,
			signal,
		),
};

/** A project from the project directory with its team addresses. */
export type ReplyProject = {
	name: string;
	slug: string;
	emails: { type: string; email: string }[];
};
