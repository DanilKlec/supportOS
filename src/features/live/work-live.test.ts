// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
	LIVE_FALLBACK_MS,
	liveInterval,
	useLiveInterval,
	useLiveSignal,
	useWorkLive,
} from "./work-live";

afterEach(() =>
	useWorkLive.setState({ connected: false, mailBackground: false }),
);

it("polls as before without live updates, rarely with them", () => {
	expect(liveInterval(false, 15_000)).toBe(15_000);
	expect(liveInterval(true, 15_000)).toBe(LIVE_FALLBACK_MS);
	expect(liveInterval(true, 300_000)).toBe(300_000);
});

it("relaxes the letters only while the server syncs the mailboxes", () => {
	const { result, rerender } = renderHook(() =>
		useLiveInterval(15_000, "mail"),
	);
	expect(result.current).toBe(15_000);
	act(() => useWorkLive.getState().setConnected(true));
	rerender();
	expect(result.current).toBe(15_000);
	act(() => useWorkLive.getState().setMailBackground(true));
	rerender();
	expect(result.current).toBe(LIVE_FALLBACK_MS);
});

it("runs on each new signal of its kind, not on mount", () => {
	const run = vi.fn();
	renderHook(() => useLiveSignal("tickets", run));
	expect(run).not.toHaveBeenCalled();
	act(() => useWorkLive.getState().signal("mail"));
	expect(run).not.toHaveBeenCalled();
	act(() => useWorkLive.getState().signal("tickets"));
	act(() => useWorkLive.getState().signal("tickets"));
	expect(run).toHaveBeenCalledTimes(2);
});
