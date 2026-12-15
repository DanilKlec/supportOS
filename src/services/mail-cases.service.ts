import { t } from "@/shared/i18n";
import { authenticatedFetch } from "./authenticated-fetch";
import type { Mailbox } from "./mail.service";

/** new: nobody answered yet; open: back to the team; pending: waits for the player. */
export type MailCaseStatus = "new" | "open" | "pending" | "closed";
export type MailCaseFilter = MailCaseStatus | "all" | "mine" | "active";

export type MailCase = {
	boxId: string;
	address: string;
	threadId: string;
	number: number;
	status: MailCaseStatus;
	subject: string;
	snippet: string;
	player: { email: string | null; name: string | null };
	tags: string[];
	assigneeId: string | null;
	receivedAt: string;
	lastInboundAt: string | null;
	firstReplyAt: string | null;
	lastReplyAt: string | null;
	closedAt: string | null;
	inbound: number;
	replies: number;
};

export type MailTag = { id: string; name: string; color: number };

export type MailCaseList = {
	ready?: false;
	error?: string;
	cases: MailCase[];
	next: number | null;
	counts: { new: number; open: number; pending: number };
	mailboxes: Mailbox[];
};

export type ResponseSummary = {
	count: number;
	median: number | null;
	p90: number | null;
	average: number | null;
};

export type MailCaseStats = {
	ready?: false;
	error?: string;
	from: string;
	to: string;
	totals: {
		received: number;
		answered: number;
		replies: number;
		closed: number;
	};
	firstResponse: ResponseSummary;
	waiting: {
		new: number;
		open: number;
		pending: number;
		oldestNew: string | null;
	};
	days: { day: string; received: number; replies: number; closed: number }[];
	tags: (MailTag & { cases: number; open: number })[];
	mailboxes: {
		id: string;
		address: string;
		received: number;
		answered: number;
		firstResponse: number | null;
	}[];
	agents: {
		id: string;
		name: string;
		replies: number;
		closed: number;
		firstReplies: number;
	}[];
};

async function request<T>(
	action: string,
	query: Record<string, string> = {},
	body?: unknown,
	signal?: AbortSignal,
): Promise<T> {
	const response = await authenticatedFetch(
		`/api/mail?${new URLSearchParams({ action, ...query })}`,
		body === undefined
			? {
					signal: signal
						? AbortSignal.any([signal, AbortSignal.timeout(40_000)])
						: AbortSignal.timeout(40_000),
				}
			: {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				},
	);
	const result = await response.json().catch(() => ({}));
	if (!response.ok)
		throw Object.assign(
			new Error(result.error ?? t("Не удалось загрузить обращения.")),
			{
				code: result.code,
				status: response.status,
			},
		);
	return result;
}

export const mailCasesService = {
	list: (
		filter: {
			status: MailCaseFilter;
			box?: string;
			tag?: string;
			q?: string;
			offset?: number;
			/** Rows per page, up to 200; 40 when left out. */
			size?: number;
		},
		signal?: AbortSignal,
	) =>
		request<MailCaseList>(
			"cases",
			Object.fromEntries(
				Object.entries({
					...filter,
					offset: String(filter.offset ?? 0),
					size: filter.size ? String(filter.size) : "",
				}).filter(([, value]) => value),
			) as Record<string, string>,
			undefined,
			signal,
		),
	poll: (since: string, signal?: AbortSignal) =>
		request<{ ready?: false; arrivals: MailCase[]; at: string }>(
			"case-poll",
			{ since },
			undefined,
			signal,
		),
	tags: (signal?: AbortSignal) =>
		request<{ ready?: false; tags: MailTag[]; canManage: boolean }>(
			"case-tag-list",
			{},
			undefined,
			signal,
		),
	saveTag: (tag: { id?: string; name: string; color: number }) =>
		request<MailTag>("case-tag-save", {}, tag),
	deleteTag: (id: string) =>
		request<{ ok: true }>("case-tag-delete", {}, { id }),
	setTags: (box: string, threadId: string, tags: string[]) =>
		request<{ tags: string[] }>("case-tags", { box }, { threadId, tags }),
	stats: (
		days: number,
		filter: { box?: string; agent?: string } = {},
		signal?: AbortSignal,
	) =>
		request<MailCaseStats>(
			"case-stats",
			{
				days: String(days),
				...(filter.box ? { box: filter.box } : {}),
				...(filter.agent ? { agent: filter.agent } : {}),
			},
			undefined,
			signal,
		),
};
