import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import {
	type ActivityNotice,
	publishNotifications,
} from "@/features/notifications/notification-feed";
import { ticketsService } from "@/services/tickets.service";
import { type ZammadNotice, zammadService } from "@/services/zammad.service";
import { t, tv } from "@/shared/i18n";
import { liveInterval, useWorkLive } from "@/features/live/work-live";

const interval = 60_000;
/** While live updates are on, the timer is only a safety net. */
const nextPoll = () => liveInterval(useWorkLive.getState().connected, interval);
function onLive(kind: "notice" | "tickets", run: () => void) {
	return useWorkLive.subscribe((state, previous) => {
		if (state[kind] !== previous[kind]) run();
	});
}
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

const zammadKey = (userId: string) => `supportos:zammad-notices:v1:${userId}`;

/** The server writes notices in Russian; the person reads them in their language. */
export function zammadNoticeTitle(
	notice: Pick<ZammadNotice, "kind" | "title">,
) {
	const number = /#\d+/.exec(notice.title)?.[0] ?? "";
	if (notice.kind === "resolved")
		return t("Тикет {number} решён: можно ответить игроку", { number });
	const name = /^(.+) упомянул\(а\) вас в тикете/.exec(notice.title)?.[1] ?? "";
	return t("{name} упомянул(а) вас в тикете {number}", { name, number });
}

/** Zammad tickets: a ticket the person created is solved, or a colleague mentioned them. */
function useZammadNotices(userId: string) {
	useEffect(() => {
		let cursor: number | null = null;
		try {
			const saved = Number(localStorage.getItem(zammadKey(userId)));
			if (Number.isSafeInteger(saved) && saved > 0) cursor = saved;
		} catch {
			/* Start from now. */
		}
		let stopped = false;
		let timer = 0;
		let controller: AbortController | undefined;
		let busy = false;
		let again = false;
		const poll = async () => {
			busy = true;
			controller = new AbortController();
			try {
				const result = await zammadService.notices(cursor, controller.signal);
				if (stopped) return;
				// Before the migration there is nothing to poll.
				if (!result.ready) return;
				cursor = result.cursor;
				try {
					localStorage.setItem(zammadKey(userId), String(cursor));
				} catch {
					/* The cursor lives in this tab only. */
				}
				if (result.notices.length)
					publishNotifications(
						userId,
						result.notices.map(
							(notice): ActivityNotice => ({
								key: `zammad-notice:${notice.id}`,
								source: "ticket",
								ticketId: notice.ticket_id,
								title: zammadNoticeTitle(notice),
								detail: notice.detail,
								stamp: notice.created_at,
							}),
						),
					);
			} catch {
				/* Zammad may be off; the next poll retries. */
			}
			busy = false;
			if (!stopped) timer = window.setTimeout(poll, again ? 0 : nextPoll());
			again = false;
		};
		timer = window.setTimeout(poll, 6_000);
		// A live signal ("a notice for you") polls at once instead of waiting for the timer.
		const unsubscribe = onLive("notice", () => {
			// A poll in flight finishes first, then the next one runs at once.
			if (busy) {
				again = true;
				return;
			}
			window.clearTimeout(timer);
			timer = window.setTimeout(poll, 0);
		});
		return () => {
			stopped = true;
			unsubscribe();
			window.clearTimeout(timer);
			controller?.abort();
		};
	}, [userId]);
}

/** Polls the ticket feed and turns events meant for this person into notifications. */
export function TicketNotifications({ userId }: { userId: string }) {
	const client = useQueryClient();
	useZammadNotices(userId);
	useEffect(() => {
		// Events that arrived while the app was closed are still delivered.
		let cursor = savedCursor(userId);
		let stopped = false;
		let timer = 0;
		let controller: AbortController | undefined;
		let busy = false;
		let again = false;
		const poll = async () => {
			busy = true;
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
			busy = false;
			if (!stopped) timer = window.setTimeout(poll, again ? 0 : nextPoll());
			again = false;
		};
		timer = window.setTimeout(poll, 4_000);
		const unsubscribe = onLive("tickets", () => {
			// A poll in flight finishes first, then the next one runs at once.
			if (busy) {
				again = true;
				return;
			}
			window.clearTimeout(timer);
			timer = window.setTimeout(poll, 0);
		});
		return () => {
			stopped = true;
			unsubscribe();
			window.clearTimeout(timer);
			controller?.abort();
		};
	}, [client, userId]);
	return null;
}
