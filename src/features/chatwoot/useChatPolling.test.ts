// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useChatPolling } from "./useChatPolling";

it("backs off while disconnected and resets after a new outage", () => {
	vi.useFakeTimers();
	try {
		const { result, rerender, unmount } = renderHook(
			({ connected }) => useChatPolling(connected),
			{ initialProps: { connected: false } },
		);
		expect(result.current()).toBe(10_000);
		vi.advanceTimersByTime(30_000);
		expect(result.current()).toBe(20_000);
		vi.advanceTimersByTime(60_000);
		expect(result.current()).toBe(45_000);
		rerender({ connected: true });
		expect(result.current()).toBe(60_000);
		rerender({ connected: false });
		expect(result.current()).toBe(10_000);
		unmount();
	} finally {
		vi.useRealTimers();
	}
});
