import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import {
	type ActivityNotice,
	publishNotifications,
} from "@/features/notifications/notification-feed";
import { ticketsService } from "@/services/tickets.service";
import { tv } from "@/shared/i18n";

const interval = 60_000;
const storageKey = (userId: string) => `supportos:ticket-feed:v1:${userId}`;

function savedCursor(userId: string) {
	try {
		const value = Number(localStorage.getItem(storageKey(userId)));
		return Number.isSafeInteger(value) && value > 0 ? value : null;
	} catch {
		return null;
	}
}

function saveCursor(userId: string, cursor: number) {
	try {
		// Another tab may already be further along; never move the cursor back.
		if (cursor > (savedCursor(userId) ?? 0))
			localStorage.setItem(storageKey(userId), String(cursor));
	} catch {
		/* The cursor lives in this tab only. */
	}
}

/** Polls the ticket feed and turns events meant for this person into notifications. */
export function TicketNotifications({ userId }: { userId: string }) {
	const client = useQueryClient();
	useEffect(() => {
		// Events that arrived while the app was closed are still delivered.
		let cursor = savedCursor(userId);
		let stopped = false;
		let timer = 0;
		let controller: AbortController | undefined;
		const poll = async () => {
			controller = new AbortController();
			try {
				const result = await ticketsService.feed(cursor, controller.signal);
				if (stopped) return;
				cursor = Math.max(result.cursor, cursor ?? 0);
				saveCursor(userId, cursor);
				if (result.events.length) {
					publishNotifications(
						userId,
						result.events.map(
							(event): ActivityNotice => ({
								key: `ticket:${event.id}`,
								source: "ticket",
								ticketId: event.ticketId,
								title: tv(event.title),
								detail: event.detail,
								stamp: event.createdAt,
							}),
						),
					);
					void client.invalidateQueries({ queryKey: ["tickets"] });
				}
				if (!stopped && result.more) {
					timer = window.setTimeout(poll, 0);
					return;
				}
			} catch {
				/* The next poll retries; a failed feed never blocks the workspace. */
			}
			if (!stopped) timer = window.setTimeout(poll, interval);
		};
		timer = window.setTimeout(poll, 4_000);
		return () => {
			stopped = true;
			window.clearTimeout(timer);
			controller?.abort();
		};
	}, [client, userId]);
	return null;
}
