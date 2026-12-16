import { t } from "@/shared/i18n";
import { authenticatedFetch } from "./authenticated-fetch";

export type QualityVerdict = "pass" | "fail" | "na";

export type QualityReview = {
	key: string;
	source: "mail" | "chat";
	agent: { id: string; name: string } | null;
	title: string;
	player: string;
	closedAt: string;
	score: number | null;
	flagged: boolean;
	criteria: Record<string, { verdict: QualityVerdict; note: string }>;
	summary: string;
	topic: string;
	/** The manager's verdict on the AI review. */
	verdict: "agree" | "disagree" | null;
	verdictNote: string;
};

export type QualityAgent = {
	id: string | null;
	name: string;
	count: number;
	average: number | null;
	flagged: number;
	fails: Record<string, number>;
};

export type QualityList = {
	ready?: false;
	ai: boolean;
	manager: boolean;
	flagBelow: number;
	criteria: { id: string; label: string; critical: boolean }[];
	agents: QualityAgent[];
	reviews: QualityReview[];
};

async function request<T>(
	action: string,
	params: Record<string, string> = {},
	body?: unknown,
	signal?: AbortSignal,
): Promise<T> {
	const query = new URLSearchParams({ action, ...params });
	const response = await authenticatedFetch(`/api/quality?${query}`, {
		method: body === undefined ? "GET" : "POST",
		headers:
			body === undefined ? undefined : { "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
		signal,
	});
	const result = await response.json().catch(() => ({}));
	if (!response.ok)
		throw Object.assign(
			new Error(
				result.error ?? t("Не удалось выполнить действие. Попробуйте ещё раз."),
			),
			{ status: response.status },
		);
	return result as T;
}

export const qualityService = {
	list: (query: { days: number; agent?: string }, signal?: AbortSignal) =>
		request<QualityList>(
			"list",
			{
				days: String(query.days),
				...(query.agent ? { agent: query.agent } : {}),
			},
			undefined,
			signal,
		),
	verdict: (key: string, verdict: "agree" | "disagree" | null, note = "") =>
		request<{ ok: true }>("verdict", {}, { key, verdict, note }),
	run: () => request<{ reviewed?: number; skipped?: string }>("run", {}, {}),
};
