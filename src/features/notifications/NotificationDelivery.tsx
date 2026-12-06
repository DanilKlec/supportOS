import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { useToast } from "@/shared/hooks/useToast";
import { t } from "@/shared/i18n";
import {
	type DeliveredNotice,
	markNotificationsRead,
	notificationDeliveryEvent,
	openNotificationCenterEvent,
} from "./notification-feed";
import {
	enableAudio,
	playNotificationSound,
	soundForSources,
} from "./notification-sound";
import { useTeamNoticeAlerts } from "./team-notices";

const unlockEvents = ["pointerdown", "pointerup", "click", "keydown"] as const;

export function NotificationDelivery({ userId }: { userId: string }) {
	const { showToast } = useToast();
	const navigate = useNavigate();
	useTeamNoticeAlerts(userId);

	useEffect(() => {
		const unlock = () => void enableAudio();
		const deliver = (event: Event) => {
			const detail = (
				event as CustomEvent<{ userId: string; events: DeliveredNotice[] }>
			).detail;
			if (!detail || detail.userId !== userId || detail.events.length === 0)
				return;
			playNotificationSound(
				soundForSources(detail.events.map(({ source }) => source)),
			);
			const first = detail.events[0];
			const label =
				detail.events.length === 1
					? first.title
					: t("Новых уведомлений: {length}", { length: detail.events.length });
			const open = () => {
				if (detail.events.length > 1 || first.source === "team") {
					window.dispatchEvent(new Event(openNotificationCenterEvent));
					return;
				}
				if (first.source === "chat") {
					void navigate({
						to: "/inbox",
						state: { workspaceSearch: { chatId: first.conversationId } },
					});
				} else if (first.source === "ticket") {
					void navigate({
						to: "/tickets",
						state: { workspaceSearch: { ticketId: first.ticketId } },
					});
				} else {
					void navigate({
						to: "/mail",
						state: { workspaceSearch: { mailboxId: first.mailboxId } },
					});
				}
				markNotificationsRead(userId, [first.key]);
			};
			if (!document.hidden && document.hasFocus()) {
				showToast(label, { action: { label: t("Открыть"), onClick: open } });
			} else if (
				typeof Notification !== "undefined" &&
				Notification.permission === "granted"
			) {
				try {
					const alert = new Notification("SupportOS", {
						body: label,
						icon: "/logo192.png",
						tag: `supportos-${first.source}`,
					});
					alert.onclick = () => {
						window.focus();
						open();
						alert.close();
					};
				} catch {
					/* Some browsers require a service worker for system alerts. */
				}
			}
		};
		// Touch screens grant the gesture on pointerup/click, not pointerdown.
		for (const type of unlockEvents)
			window.addEventListener(type, unlock, true);
		window.addEventListener(notificationDeliveryEvent, deliver);
		return () => {
			for (const type of unlockEvents)
				window.removeEventListener(type, unlock, true);
			window.removeEventListener(notificationDeliveryEvent, deliver);
		};
	}, [navigate, showToast, userId]);
	return null;
}
