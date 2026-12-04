import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { authenticatedFetch } from "@/services/authenticated-fetch";
import { t } from "@/shared/i18n";
import { publishNotifications } from "./notification-feed";

export type TeamNotice = {
	id: string;
	title: string;
	message: string;
	author_name: string;
	created_at: string;
	own: boolean;
};
export type TeamNoticeDraft = Pick<TeamNotice, "id" | "title" | "message">;

async function request<T>(init?: RequestInit) {
	const response = await authenticatedFetch("/api/notifications", init);
	const body = await response.json().catch(() => null);
	if (!response.ok)
		throw new Error(
			body?.error || t("Объявления команды временно недоступны."),
		);
	return body as T;
}

export const teamNoticesKey = (userId?: string) =>
	["team-notices", userId] as const;
export const publishTeamNotice = (draft: TeamNoticeDraft) =>
	request<{ notice: TeamNotice }>({
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(draft),
	});

export function useTeamNotices(userId?: string, poll = false) {
	return useQuery({
		queryKey: teamNoticesKey(userId),
		queryFn: ({ signal }) =>
			request<{ notices: TeamNotice[] }>({
				signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
			}),
		enabled: Boolean(userId),
		staleTime: 30000,
		refetchInterval: poll ? 60000 : false,
		refetchOnWindowFocus: true,
		retry: false,
	});
}

export function useTeamNoticeAlerts(userId: string) {
	const query = useTeamNotices(userId, true);
	const initialized = useRef(false);
	useEffect(() => {
		if (!query.data) return;
		publishNotifications(
			userId,
			query.data.notices
				.filter((notice) => !notice.own)
				.map((notice) => ({
					key: `team:${notice.id}`,
					source: "team",
					title: t("Новое объявление команды"),
					stamp: notice.created_at,
				})),
			!initialized.current,
		);
		initialized.current = true;
	}, [query.data, userId]);
}
