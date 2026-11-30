import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { subscribeToChatwootEvents } from "@/services/chatwoot-realtime";
import { assignedChatsKey, inboxRealtimeKey } from "./chat-alerts";

export function useInboxRealtime({
	client,
	notificationClient,
	accessToken,
	userId,
	configured,
	hasWebhook,
	canWork,
	canSupervise,
}: {
	client: QueryClient;
	notificationClient: QueryClient;
	accessToken?: string;
	userId?: string;
	configured?: boolean;
	hasWebhook: boolean;
	canWork: boolean;
	canSupervise: boolean;
}) {
	const [realtimeSubscribed, setRealtimeSubscribed] = useState(false);
	const [coachingRealtimeConnected, setCoachingRealtimeConnected] =
		useState(false);
	const [webhookSeen, setWebhookSeen] = useState(false);
	const realtimeConnected = realtimeSubscribed && (webhookSeen || hasWebhook);
	useEffect(() => {
		if (!configured || !accessToken || !userId || !(canWork || canSupervise)) {
			setRealtimeSubscribed(false);
			setCoachingRealtimeConnected(false);
			return;
		}
		setRealtimeSubscribed(false);
		setCoachingRealtimeConnected(false);
		let refreshTimer: number | undefined;
		let disposed = false;
		const scheduleRefresh = () => {
			if (refreshTimer !== undefined) return;
			refreshTimer = window.setTimeout(() => {
				refreshTimer = undefined;
				void notificationClient.invalidateQueries(
					{ queryKey: assignedChatsKey },
					{ cancelRefetch: false },
				);
				if (document.hidden) return;
				void client.invalidateQueries(
					{ queryKey: ["chatwoot", "conversations"] },
					{ cancelRefetch: false },
				);
				void client.invalidateQueries(
					{ queryKey: ["chatwoot", "active-overview"] },
					{ cancelRefetch: false },
				);
				void client.invalidateQueries(
					{ queryKey: ["chatwoot", "conversation-counts"] },
					{ cancelRefetch: false },
				);
				void client.invalidateQueries(
					{ queryKey: ["chatwoot", "messages"] },
					{ cancelRefetch: false },
				);
				void client.invalidateQueries(
					{ queryKey: ["chatwoot", "conversation"] },
					{ cancelRefetch: false },
				);
			}, 900);
		};
		const unsubscribe = subscribeToChatwootEvents(
			accessToken,
			() => {
				if (disposed) return;
				setWebhookSeen(true);
				scheduleRefresh();
			},
			(status) => {
				if (disposed) return;
				setRealtimeSubscribed(status === "SUBSCRIBED");
				if (status === "SUBSCRIBED") scheduleRefresh();
			},
			{
				userId: userId,
				onAssignment: () => {
					scheduleRefresh();
				},
				onNote: () => {
					void client.invalidateQueries({
						queryKey: ["chatwoot", "coaching-notes"],
					});
				},
				onStatus: (status) => {
					if (disposed) return;
					setCoachingRealtimeConnected(status === "SUBSCRIBED");
					if (status === "SUBSCRIBED")
						void client.invalidateQueries({
							queryKey: ["chatwoot", "coaching-notes"],
						});
				},
			},
		);
		const onVisibility = () => {
			if (!document.hidden) scheduleRefresh();
		};
		document.addEventListener("visibilitychange", onVisibility);
		return () => {
			document.removeEventListener("visibilitychange", onVisibility);
			disposed = true;
			if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
			unsubscribe();
		};
	}, [
		configured,
		accessToken,
		userId,
		canWork,
		canSupervise,
		client,
		notificationClient,
	]);

	useEffect(() => {
		notificationClient.setQueryData(inboxRealtimeKey, realtimeConnected);
		return () => {
			notificationClient.setQueryData(inboxRealtimeKey, false);
		};
	}, [notificationClient, realtimeConnected]);
	return { realtimeConnected, coachingRealtimeConnected };
}
