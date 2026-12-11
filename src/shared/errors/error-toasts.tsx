import { type ReactNode, useEffect, useSyncExternalStore } from "react";

/**
 * Results of user actions appear in the corner, in the same card as
 * notifications, but never reach the notification center: they live only
 * in this store and disappear on their own.
 */
export type ActionToastTone = "success" | "warning" | "error";
export interface ActionToastDetails {
	action?: { label: string; onClick: () => void };
	detail?: string;
	icon?: ReactNode;
}

export interface ActionToastItem extends ActionToastDetails {
	id: number;
	message: string;
	tone: ActionToastTone;
	announce: boolean;
}

const duration: Record<ActionToastTone, number> = {
	success: 4500,
	warning: 7500,
	error: 6000,
};
let items: ActionToastItem[] = [];
let nextId = 0;
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function emit() {
	for (const listener of listeners) listener();
}

export function dismissActionToast(id: number) {
	clearTimeout(timers.get(id));
	timers.delete(id);
	items = items.filter((item) => item.id !== id);
	emit();
}

/** Shows an action result in the corner. The same text again restarts its timer. */
export function showActionToast(
	message: string,
	tone: ActionToastTone = "success",
	announce = true,
	options?: ActionToastDetails & { duration?: number },
) {
	const text = message.trim();
	if (!text) return;
	const same = items.find(
		(item) => item.message === text && item.tone === tone,
	);
	if (same) dismissActionToast(same.id);
	const id = ++nextId;
	const { duration: timeout, ...details } = options ?? {};
	// A burst of errors keeps only the three newest on screen.
	for (const old of items.slice(0, Math.max(0, items.length - 2)))
		dismissActionToast(old.id);
	items = [...items, { id, message: text, tone, announce, ...details }];
	timers.set(
		id,
		setTimeout(() => dismissActionToast(id), timeout ?? duration[tone]),
	);
	emit();
}

export function showErrorToast(message: string) {
	showActionToast(message, "error");
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function useActionToasts() {
	return useSyncExternalStore(
		subscribe,
		() => items,
		() => items,
	);
}

/**
 * Drop-in replacement for an inline `<p role="alert">` with an action error:
 * shows the error as a toast each time it appears. Screen readers still hear
 * it here, next to the control that failed, while the visible card sits in
 * the corner.
 */
export function ErrorToast({ message }: { message?: string | null | false }) {
	const text = typeof message === "string" ? message : "";
	useEffect(() => {
		if (text) showActionToast(text, "error", false);
	}, [text]);
	if (!text) return null;
	return (
		<span role="alert" className="sr-only">
			{text}
		</span>
	);
}
