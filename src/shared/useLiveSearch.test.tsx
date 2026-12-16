// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLiveSearch } from "./useLiveSearch";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("applies typed text after a pause and only once", () => {
	const onApply = vi.fn();
	const { result } = renderHook(() => useLiveSearch({ onApply }));
	act(() => result.current.setDraft("бо"));
	act(() => result.current.setDraft("бонус "));
	expect(result.current.draft).toBe("бонус ");
	expect(result.current.search).toBe("");
	act(() => vi.advanceTimersByTime(300));
	expect(result.current.search).toBe("бонус");
	expect(onApply).toHaveBeenCalledTimes(1);
	act(() => result.current.setDraft("бонус"));
	act(() => vi.advanceTimersByTime(300));
	expect(onApply).toHaveBeenCalledTimes(1);
});

it("applies at once on Enter and when the field is cleared", () => {
	const { result } = renderHook(() => useLiveSearch());
	act(() => result.current.setDraft("кэшбэк"));
	act(() => result.current.flush());
	expect(result.current.search).toBe("кэшбэк");
	act(() => result.current.setDraft(""));
	expect(result.current.search).toBe("");
	act(() => result.current.set("from:a@b.c"));
	expect(result.current.draft).toBe("from:a@b.c");
	expect(result.current.search).toBe("from:a@b.c");
});
