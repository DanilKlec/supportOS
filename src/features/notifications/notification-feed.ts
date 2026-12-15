import { useEffect } from "react";
import { create } from "zustand";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";

type Notice = { key: string; title: string; stamp: string };
export type ActivityNotice = Notice &
	(
		| { source: "chat"; conversationId: number; assigned?: boolean }
		| {
				source: "mail";
				mailboxId: string;
				address?: string;
				threadId?: string;
				from?: string;
				subject?: string;
				/** Set when the letter is a case on the Tickets page: the notice opens it there. */
				caseNumber?: number;
		  }
		| { source: "ticket"; ticketId: string; detail?: string }
	);
export type DeliveredNotice = ActivityNotice | (Notice & { source: "team" });

type Profile = { items: ActivityNotice[]; read: string[]; delivered: string[] };
const empty: Profile = { items: [], read: [], delivered: [] };
const storageKey = (userId: string) => `supportos:notifications:v1:${userId}`;
const useFeed = create<{ profiles: Record<string, Profile> }>(() => ({
	profiles: {},
}));
export const notificationDeliveryEvent = "supportos:notification-delivered";
export const openNotificationCenterEvent = "supportos:open-notifications";

function load(userId: string) {
	try {
		const saved = JSON.parse(
			localStorage.getItem(storageKey(userId)) || "null",
		);
		if (
			saved &&
			Array.isArray(saved.items) &&
			Array.isArray(saved.read) &&
			Array.isArray(saved.delivered)
		)
			return saved as Profile;
	} catch {
		/* Recent events remain available in this tab. */
	}
	return useFeed.getState().profiles[userId] ?? empty;
}

function cache(userId: string, profile: Profile) {
	useFeed.setState((current) => ({
		profiles: { ...current.profiles, [userId]: profile },
	}));
}

function save(userId: string, profile: Profile) {
	try {
		localStorage.setItem(storageKey(userId), JSON.stringify(profile));
	} catch {
		/* Keep the feed in memory. */
	}
	cache(userId, profile);
}

function withProfile(userId: string, update: () => void) {
	const active = () => {
		if (useAuthStore.getState().session?.user.id === userId) update();
	};
	if (navigator.locks)
		void navigator.locks.request(storageKey(userId), active).catch(active);
	else active();
}

export function useNotificationProfile(userId?: string) {
	const profile = useFeed(
		(state) => (userId && state.profiles[userId]) || empty,
	);
	useEffect(() => {
		if (!userId) return;
		cache(userId, load(userId));
		const sync = (event: StorageEvent) => {
			if (event.key === storageKey(userId) || event.key === null)
				cache(userId, load(userId));
		};
		window.addEventListener("storage", sync);
		return () => window.removeEventListener("storage", sync);
	}, [userId]);
	return profile;
}

export function markNotificationsRead(userId: string, keys: string[]) {
	if (!keys.length) return;
	withProfile(userId, () => {
		const profile = load(userId);
		save(userId, {
			...profile,
			read: [...new Set([...profile.read, ...keys])].slice(-2500),
		});
	});
}

export function publishNotifications(
	userId: string,
	events: DeliveredNotice[],
	silent = false,
) {
	if (!events.length) return;
	withProfile(userId, () => {
		const profile = load(userId);
		const keys = new Set([
			...profile.delivered,
			...profile.items.map(({ key }) => key),
		]);
		const fresh = events.filter((event) => {
			if (keys.has(event.key)) return false;
			keys.add(event.key);
			return true;
		});
		if (!fresh.length) return;
		save(userId, {
			...profile,
			items: [
				...fresh.filter(
					(event): event is ActivityNotice => event.source !== "team",
				),
				...profile.items,
			].slice(0, 150),
			delivered: [...profile.delivered, ...fresh.map(({ key }) => key)].slice(
				-1000,
			),
		});
		if (!silent)
			window.dispatchEvent(
				new CustomEvent(notificationDeliveryEvent, {
					detail: { userId, events: fresh },
				}),
			);
	});
}

/** Where a notice leads: the chat, the ticket or the letter itself. */
export function noticeDestination(notice: ActivityNotice) {
	if (notice.source === "chat")
		return {
			to: "/inbox",
			state: { workspaceSearch: { chatId: notice.conversationId } },
		} as const;
	if (notice.source === "ticket")
		return {
			to: "/tickets",
			state: { workspaceSearch: { ticketId: notice.ticketId } },
		} as const;
	if (notice.caseNumber && notice.threadId)
		return {
			to: "/tickets",
			state: {
				workspaceSearch: {
					mailCase: { boxId: notice.mailboxId, threadId: notice.threadId },
				},
			},
		} as const;
	return {
		to: "/mail",
		state: {
			workspaceSearch: {
				mailboxId: notice.mailboxId,
				threadId: notice.threadId,
				subject: notice.subject,
			},
		},
	} as const;
}

/** Sender name without the address: "Иван <ivan@x.com>" → "Иван". */
export function senderName(from?: string) {
	const value = from?.trim() ?? "";
	const name = value
		.replace(/<[^>]*>/, "")
		.replace(/^"|"$/g, "")
		.trim();
	return name || value.replace(/^<|>$/g, "");
}

/** One short line under the notice title. */
export function noticeDetail(notice: ActivityNotice) {
	if (notice.source === "chat")
		return `${t("Диалог #")}${notice.conversationId}`;
	if (notice.source === "ticket") return notice.detail ?? "";
	const sender = senderName(notice.from);
	const parts = [sender, notice.subject].filter(Boolean);
	return parts.length ? parts.join(" · ") : (notice.address ?? "");
}
