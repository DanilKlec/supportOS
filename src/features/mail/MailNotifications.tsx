import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
	type ActivityNotice,
	publishNotifications,
} from "@/features/notifications/notification-feed";
import { mailService } from "@/services/mail.service";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { useMailNotificationPreference } from "./useMailNotificationPreference";
import { useMailPushRefresh } from "./useMailPushRefresh";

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
	const stats = useQuery({
		queryKey: ["mail", "stats", userId],
		queryFn: ({ signal }) => mailService.stats(signal),
		enabled: started && hasMail,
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
