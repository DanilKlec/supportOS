import { useNavigate } from "@tanstack/react-router";
import { Bell, Mail, Megaphone, MessagesSquare, Ticket } from "lucide-react";
import { useEffect } from "react";
import { useToast } from "@/shared/hooks/useToast";
import { t } from "@/shared/i18n";
import {
	type DeliveredNotice,
	markNotificationsRead,
	noticeDestination,
	noticeDetail,
	notificationDeliveryEvent,
	openNotificationCenterEvent,
} from "./notification-feed";
import {
	enableAudio,
	playNotificationSound,
	soundForNotices,
} from "./notification-sound";
import { useTeamNoticeAlerts } from "./team-notices";

const sourceIcons = {
	chat: MessagesSquare,
	mail: Mail,
	ticket: Ticket,
	team: Megaphone,
} as const;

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
			const played = playNotificationSound(soundForNotices(detail.events));
			const first = detail.events[0];
			const single = detail.events.length === 1;
			const label = single
				? first.title
				: t("Новых уведомлений: {length}", { length: detail.events.length });
			const activity = single && first.source !== "team" ? first : undefined;
			const line = activity ? noticeDetail(activity) : "";
			const open = () => {
				if (!activity) {
					window.dispatchEvent(new Event(openNotificationCenterEvent));
					return;
				}
				void navigate(noticeDestination(activity));
				markNotificationsRead(userId, [activity.key]);
			};
			const Icon = single ? sourceIcons[first.source] : Bell;
			if (!document.hidden && document.hasFocus()) {
				showToast(label, {
					notification: true,
					action: { label: t("Открыть"), onClick: open },
					detail: line,
					icon: <Icon size={16} aria-hidden="true" />,
					tone: single ? first.source : undefined,
					duration: 7000,
				});
			} else if (
				typeof Notification !== "undefined" &&
				Notification.permission === "granted"
			) {
				// The system alert stays silent when SupportOS's own sound played,
				// so the agent hears the sound they chose, not the browser's.
				void played.then((own) => {
					try {
						const alert = new Notification(label, {
							body: line || "SupportOS",
							icon: "/logo192.png",
							tag: `supportos-${first.source}`,
							silent: own,
						});
						alert.onclick = () => {
							window.focus();
							open();
							alert.close();
						};
					} catch {
						/* Some browsers require a service worker for system alerts. */
					}
				});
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
