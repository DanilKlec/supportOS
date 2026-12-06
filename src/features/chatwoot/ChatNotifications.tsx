import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { publishNotifications } from "@/features/notifications/notification-feed";
import { chatwootService } from "@/services/chatwoot.service";
import { subscribeToChatwootEvents } from "@/services/chatwoot-realtime";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import {
	assignedChats,
	assignedChatsKey,
	getChatAlerts,
	hasRecentChatWebhook,
	inboxRealtimeKey,
} from "./chat-alerts";
import { useChatPolling } from "./useChatPolling";

export function ChatNotifications({
	userId,
	chatWorkspaceOpen,
}: {
	userId: string;
	chatWorkspaceOpen: boolean;
}) {
	const email = useAuthStore((state) => state.session?.user.email);
	const accessToken = useAuthStore((state) => state.session?.accessToken);
	const client = useQueryClient();
	const baseline = useRef<Map<number, number | undefined> | null>(null);
	const [connected, setConnected] = useState(false);
	const inboxRealtime = useQuery<boolean>({
		queryKey: inboxRealtimeKey,
		enabled: false,
	});
	const poll = useChatPolling(
		chatWorkspaceOpen ? inboxRealtime.data === true : connected,
	);
	const health = useQuery({
		queryKey: ["chatwoot", "health", email],
		queryFn: chatwootService.health,
		retry: false,
	});
	const snapshots = useQuery({
		queryKey: assignedChatsKey,
		queryFn: () => chatwootService.conversations(assignedChats),
		enabled: health.data?.configured === true,
		staleTime: 8_000,
		refetchInterval: poll,
		refetchOnWindowFocus: true,
		refetchOnReconnect: "always",
		retry: false,
	});

	useEffect(() => {
		setConnected(false);
		if (chatWorkspaceOpen || !accessToken || !health.data?.configured) return;
		let timer: number | undefined;
		let subscribed = false;
		let hasWebhook = hasRecentChatWebhook(health.data.lastWebhookAt);
		const refresh = () => {
			if (timer !== undefined) return;
			timer = window.setTimeout(() => {
				timer = undefined;
				void client.invalidateQueries(
					{ queryKey: assignedChatsKey },
					{ cancelRefetch: false },
				);
			}, 1_500);
		};
		const unsubscribe = subscribeToChatwootEvents(
			accessToken,
			() => {
				hasWebhook = true;
				setConnected(subscribed);
				refresh();
			},
			(status) => {
				subscribed = status === "SUBSCRIBED";
				setConnected(subscribed && hasWebhook);
				if (subscribed) refresh();
			},
			{
				userId,
				onAssignment: refresh,
				onStatus: (status) => {
					if (status === "SUBSCRIBED") refresh();
				},
			},
		);
		return () => {
			window.clearTimeout(timer);
			unsubscribe();
		};
	}, [
		accessToken,
		chatWorkspaceOpen,
		client,
		health.data?.configured,
		health.data?.lastWebhookAt,
		userId,
	]);

	useEffect(() => {
		if (!snapshots.data) return;
		const rows = snapshots.data.payload ?? snapshots.data.data?.payload ?? [];
		const now = Date.now();
		const { next, alerts } = getChatAlerts(baseline.current, rows, now);
		baseline.current = next;
		publishNotifications(
			userId,
			alerts.map((alert) => ({
				key: `chat:${alert.key}`,
				source: "chat",
				conversationId: alert.conversationId,
				assigned: alert.assignment,
				title: alert.assignment
					? t("Вам назначен диалог")
					: t("Новое сообщение в чате"),
				stamp: new Date(now).toISOString(),
			})),
		);
	}, [snapshots.data, userId]);
	return null;
}
