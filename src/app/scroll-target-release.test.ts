// @vitest-environment jsdom
import type { ParsedLocation } from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { releaseDetachedScrollTargets } from "./scroll-target-release";

afterEach(() => {
	vi.useRealTimers();
	document.body.replaceChildren();
});

function setup() {
	vi.useFakeTimers();
	const location = { href: "/inbox" } as ParsedLocation;
	const emit = vi.fn();
	const stop = releaseDetachedScrollTargets(
		{ latestLocation: location, emit },
		1000,
	);
	const pane = () => {
		const element = document.createElement("div");
		document.body.append(element);
		element.dispatchEvent(new Event("scroll"));
		return element;
	};
	return { emit, location, pane, stop };
}

it("lets the router forget a scrolled pane once it leaves the page", () => {
	const { emit, location, pane, stop } = setup();
	const chat = pane();
	vi.advanceTimersByTime(1000);
	expect(emit).not.toHaveBeenCalled();
	chat.remove();
	vi.advanceTimersByTime(1000);
	expect(emit).toHaveBeenCalledOnce();
	expect(emit).toHaveBeenCalledWith({
		type: "onBeforeLoad",
		fromLocation: location,
		toLocation: location,
		pathChanged: false,
		hrefChanged: false,
		hashChanged: false,
	});
	vi.advanceTimersByTime(5000);
	expect(emit).toHaveBeenCalledOnce();
	stop();
});

it("stops watching after cleanup", () => {
	const { emit, pane, stop } = setup();
	const chat = pane();
	stop();
	chat.remove();
	vi.advanceTimersByTime(5000);
	expect(emit).not.toHaveBeenCalled();
});
