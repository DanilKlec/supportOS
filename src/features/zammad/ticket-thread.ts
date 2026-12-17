import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import type { HistoryEntry } from "@/services/zammad.service";
import { restoreTicketPosition, useTicketPosition } from "./ticket-drafts";
import type { ZammadArticle } from "./zammad-mock";

type ThreadChange = HistoryEntry & { key: string };

export type ThreadRow =
	| { kind: "message"; article: ZammadArticle }
	| { kind: "changes"; key: string; events: ThreadChange[] };

/** Only adjacent changes are grouped; messages never move out of order. */
export function groupThread(
	articles: ZammadArticle[],
	history: HistoryEntry[],
): ThreadRow[] {
	const occurrences = new Map<string, number>();
	const sorted = [
		...articles.map((article) => ({ at: article.at, article }) as const),
		...history
			.filter((event) => event.changes.some(({ field }) => field !== "created"))
			.map((event) => {
				const signature = JSON.stringify([
					event.at,
					event.actor,
					event.via,
					event.changes,
				]);
				const count = (occurrences.get(signature) ?? 0) + 1;
				occurrences.set(signature, count);
				return {
					at: event.at,
					event: { ...event, key: `${signature}:${count}` },
				} as const;
			}),
	].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
	const groups: ThreadRow[] = [];
	for (const item of sorted) {
		if ("article" in item)
			groups.push({ kind: "message", article: item.article });
		else {
			const previous = groups.at(-1);
			if (previous?.kind === "changes") previous.events.push(item.event);
			else
				groups.push({
					kind: "changes",
					key: item.event.key,
					events: [item.event],
				});
		}
	}
	return groups;
}

const nearEnd = (box: HTMLElement) =>
	box.scrollHeight - box.clientHeight - box.scrollTop <= 38;
function messageNode(box: HTMLElement, id: string) {
	return Array.from(box.querySelectorAll<HTMLElement>("[data-article]")).find(
		(item) => item.dataset.article === id,
	);
}
function goTo(box: HTMLElement, item: HTMLElement) {
	box.scrollTop +=
		item.getBoundingClientRect().top - box.getBoundingClientRect().top - 12;
}

/** Follow replies only if the reader was already at the end. */
export function useNewTicketMessages({
	enabled,
	viewport,
	articles,
	firstNew,
	agent,
	onRead,
	ticketId,
}: {
	enabled?: boolean;
	viewport: RefObject<HTMLElement | null>;
	articles: ZammadArticle[];
	firstNew?: string;
	agent: string | null;
	onRead: () => void;
	ticketId?: string;
}) {
	const { get: getPosition, save: savePosition } = useTicketPosition(
		enabled ? ticketId : undefined,
	);
	const known = useRef<{ ids: Set<string>; newest: number } | null>(null);
	const following = useRef(true);
	const [unread, setUnread] = useState<string[]>([]);
	useLayoutEffect(() => {
		const box = viewport.current;
		if (!enabled || !box || !articles.length) return;
		const previous = known.current;
		known.current = {
			ids: new Set(articles.map(({ id }) => id)),
			newest: Math.max(
				...articles.map(({ at }) => Date.parse(at)).filter(Number.isFinite),
			),
		};
		if (!previous) {
			const first = firstNew ? messageNode(box, firstNew) : undefined;
			const saved = getPosition();
			if (saved) restoreTicketPosition(box, saved);
			else if (first) goTo(box, first);
			else box.scrollTop = box.scrollHeight;
			if (saved && first && !nearEnd(box)) setUnread([firstNew as string]);
			following.current = nearEnd(box);
			if (following.current) onRead();
			return;
		}
		const additions = articles.filter(
			({ id, at }) =>
				!previous.ids.has(id) && Date.parse(at) >= previous.newest,
		);
		if (!additions.length) return;
		if (following.current) {
			box.scrollTop = box.scrollHeight;
			onRead();
		} else {
			const received = additions
				.filter(({ from }) => !agent || from !== agent)
				.map(({ id }) => id);
			if (received.length)
				setUnread((current) => [...new Set([...current, ...received])]);
		}
	}, [enabled, viewport, articles, firstNew, agent, onRead, getPosition]);

	return {
		unread: unread.length,
		onScroll: () => {
			if (!enabled || !viewport.current) return;
			savePosition(viewport.current);
			const wasFollowing = following.current;
			following.current = nearEnd(viewport.current);
			if (following.current && (!wasFollowing || unread.length > 0)) {
				if (unread.length) setUnread([]);
				onRead();
			}
		},
		jump: () => {
			const box = viewport.current;
			if (!box || !unread.length) return;
			const first = messageNode(box, unread[0]);
			if (first) {
				goTo(box, first);
				first.focus({ preventScroll: true });
			} else box.scrollTop = box.scrollHeight;
			following.current = nearEnd(box);
			onRead();
			setUnread([]);
		},
	};
}
