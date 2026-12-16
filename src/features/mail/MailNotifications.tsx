import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
	type ActivityNotice,
	publishNotifications,
} from "@/features/notifications/notification-feed";
import { mailService } from "@/services/mail.service";
import { mailCasesService } from "@/services/mail-cases.service";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { useMailNotificationPreference } from "./useMailNotificationPreference";
import { useMailPushRefresh } from "./useMailPushRefresh";
import { liveInterval, useWorkLive } from "@/features/live/work-live";

export function MailNotifications() {
	const userId = useAuthStore((state) => state.session?.user.id);
	const [enabled] = useMailNotificationPreference(userId);
	return userId && enabled ? (
		<MailNotificationsSession key={userId} userId={userId} />
	) : null;
}

function MailNotificationsSession({ userId }: { userId: string }) {
	const baseline = useRef(new Map<string, number>());
	const [started, setStarted] = useState(false);
	useEffect(() => {
		const timer = window.setTimeout(() => setStarted(true), 3_000);
		return () => window.clearTimeout(timer);
	}, []);
	const list = useQuery({
		queryKey: ["mail", "list", userId],
		queryFn: ({ signal }) => mailService.list(signal),
		enabled: started,
		staleTime: 15_000,
		refetchInterval: 300_000,
		retry: false,
	});
	const hasMail = Boolean(list.data?.mailboxes.length);
	useMailPushRefresh(userId, started && hasMail);
	// Every letter becomes a case on the Tickets page; announce the cases, so
	// the team never has to watch the mailboxes. Before the migration the
	// server says it is not ready, and the counters below take over.
	const since = useRef(new Date().toISOString());
	// Relax only when the server syncs the mailboxes itself: otherwise this poll is what syncs them.
	const live = useWorkLive((state) => state.connected && state.mailBackground);
	const liveMs = liveInterval(live, 15_000);
	const cases = useQuery({
		queryKey: ["mail-cases", "poll", userId],
		queryFn: async ({ signal }) => {
			const result = await mailCasesService.poll(since.current, signal);
			if (result.ready !== false && result.at) since.current = result.at;
			useWorkLive.getState().setMailBackground(result.background === true);
			return result;
		},
		enabled: started && hasMail,
		// Live updates bring new letters at once; the poll is then only a safety net.
		refetchInterval: liveMs,
		refetchIntervalInBackground: !live,
		retry: false,
	});
	const casesReady = cases.data !== undefined && cases.data.ready !== false;
	useEffect(() => {
		if (!casesReady || !cases.data?.arrivals.length) return;
		publishNotifications(
			userId,
			cases.data.arrivals.map((item) => ({
				key: `mail-case:${item.boxId}:${item.threadId}:${item.lastInboundAt ?? item.receivedAt}`,
				source: "mail",
				mailboxId: item.boxId,
				address: item.address,
				threadId: item.threadId,
				caseNumber: item.number,
				from:
					item.player.name && item.player.email
						? `${item.player.name} <${item.player.email}>`
						: (item.player.email ?? item.player.name ?? undefined),
				subject: item.subject,
				title:
					item.inbound > 1
						? t("Новое письмо в обращении #{number}", { number: item.number })
						: t("Новое обращение #{number}", { number: item.number }),
				stamp: item.lastInboundAt ?? item.receivedAt,
			})),
		);
	}, [cases.data, casesReady, userId]);
	// A new letter past the team's response target is announced once, so it is not forgotten.
	useEffect(() => {
		if (!casesReady || !cases.data?.overdue?.length) return;
		publishNotifications(
			userId,
			cases.data.overdue.map((item) => ({
				key: `mail-overdue:${item.boxId}:${item.threadId}:${item.lastInboundAt ?? item.receivedAt}`,
				source: "mail",
				mailboxId: item.boxId,
				address: item.address,
				threadId: item.threadId,
				caseNumber: item.number,
				from: item.player.email ?? item.player.name ?? undefined,
				subject: item.subject,
				title: t("Письмо #{number} ждёт ответа дольше {minutes} мин", {
					number: item.number,
					minutes: cases.data?.slaMinutes ?? 0,
				}),
				stamp: new Date().toISOString(),
			})),
		);
	}, [cases.data, casesReady, userId]);
	const stats = useQuery({
		queryKey: ["mail", "stats", userId],
		queryFn: ({ signal }) => mailService.stats(signal),
		enabled:
			started && hasMail && (cases.data?.ready === false || cases.isError),
		refetchInterval: 30_000,
		refetchIntervalInBackground: true,
		staleTime: 30_000,
		retry: false,
	});
	useEffect(() => {
		const arrivals: ActivityNotice[] = [];
		const now = Date.now();
		for (const status of stats.data?.stats ?? []) {
			const mailbox = list.data?.mailboxes.find(({ id }) => id === status.id);
			if (!mailbox || status.unread === null) continue;
			const previous = baseline.current.get(status.id);
			const latest = status.recentDate ?? 0;
			if (previous !== undefined && latest > previous && status.unread > 0) {
				arrivals.push({
					key: `mail:${status.id}:${latest}`,
					source: "mail",
					mailboxId: status.id,
					address: mailbox.address,
					threadId: status.recentThreadId,
					from: status.recentFrom,
					subject: status.recentSubject,
					title: t("Новое входящее письмо"),
					stamp: new Date(now).toISOString(),
				});
			}
			baseline.current.set(status.id, Math.max(previous ?? 0, latest));
		}
		publishNotifications(userId, arrivals);
	}, [list.data, stats.data, userId]);
	return null;
}
