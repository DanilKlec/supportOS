import { useEffect, useSyncExternalStore } from "react";

/**
 * Errors of user actions appear in the corner, in the same card as
 * notifications, but never reach the notification center: they live only
 * in this store and disappear on their own.
 */
export interface ErrorToastItem {
	id: number;
	message: string;
}

const DURATION = 6000;
let items: ErrorToastItem[] = [];
let nextId = 0;
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function emit() {
	for (const listener of listeners) listener();
}

export function dismissErrorToast(id: number) {
	clearTimeout(timers.get(id));
	timers.delete(id);
	items = items.filter((item) => item.id !== id);
	emit();
}

/** Shows an error in the corner. The same text again restarts its timer. */
export function showErrorToast(message: string) {
	const text = message.trim();
	if (!text) return;
	const same = items.find((item) => item.message === text);
	if (same) dismissErrorToast(same.id);
	const id = ++nextId;
	// A burst of errors keeps only the three newest on screen.
	for (const old of items.slice(0, Math.max(0, items.length - 2)))
		dismissErrorToast(old.id);
	items = [...items, { id, message: text }];
	timers.set(
		id,
		setTimeout(() => dismissErrorToast(id), DURATION),
	);
	emit();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useErrorToasts() {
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
		if (text) showErrorToast(text);
	}, [text]);
	if (!text) return null;
	return (
		<span role="alert" className="sr-only">
			{text}
		</span>
	);
}
