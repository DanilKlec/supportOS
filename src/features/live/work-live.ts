import { useEffect, useRef } from "react";
import { create } from "zustand";

/** Whether the live updates for letters and tickets are on, and their last signals. */
type WorkLiveState = {
	connected: boolean;
	/** The server's minute timer syncs the mailboxes, so screens need not ask Gmail. */
	mailBackground: boolean;
	mail: number;
	tickets: number;
	notice: number;
	setConnected: (connected: boolean) => void;
	setMailBackground: (on: boolean) => void;
	signal: (kind: "mail" | "tickets" | "notice") => void;
};

export const useWorkLive = create<WorkLiveState>((set) => ({
	connected: false,
	mailBackground: false,
	mail: 0,
	tickets: 0,
	notice: 0,
	setConnected: (connected) => set({ connected }),
	setMailBackground: (mailBackground) => set({ mailBackground }),
	signal: (kind) =>
		set((state) => ({ [kind]: state[kind] + 1 }) as Partial<WorkLiveState>),
}));

/** While live updates are on, polling is only a rare safety net. */
export const LIVE_FALLBACK_MS = 120_000;

export function liveInterval(connected: boolean, ms: number) {
	return connected ? Math.max(ms, LIVE_FALLBACK_MS) : ms;
}

/**
 * A refetch interval that relaxes while live updates are on. For letters it relaxes only while
 * the server syncs the mailboxes itself: otherwise reading the queue is what syncs them.
 */
export function useLiveInterval(
	ms: number,
	kind: "mail" | "tickets" = "tickets",
) {
	const live = useWorkLive(
		(state) => state.connected && (kind === "tickets" || state.mailBackground),
	);
	return liveInterval(live, ms);
}

/** Calls `run` whenever a live signal of this kind arrives (not on mount). */
export function useLiveSignal(
	kind: "mail" | "tickets" | "notice",
	run: () => void,
) {
	const count = useWorkLive((state) => state[kind]);
	const latest = useRef(run);
	latest.current = run;
	const seen = useRef(count);
	useEffect(() => {
		if (count === seen.current) return;
		seen.current = count;
		latest.current();
	}, [count]);
}
