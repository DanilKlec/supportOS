import type { ParsedLocation } from "@tanstack/react-router";

type ScrollRouter = {
	latestLocation: ParsedLocation;
	emit: (event: {
		type: "onBeforeLoad";
		fromLocation: ParsedLocation;
		toLocation: ParsedLocation;
		pathChanged: false;
		hrefChanged: false;
		hashChanged: false;
	}) => void;
};

/**
 * TanStack Router's scroll restoration remembers every element that fired a
 * scroll event and forgets them only on the next navigation. Support agents
 * stay on /inbox or /mail for hours, so every closed chat log or email pane
 * stays in memory with its whole DOM and React tree.
 *
 * Once a remembered element has left the page, replay the router's own
 * pre-navigation step for the current location: it saves the scroll positions
 * of the elements still on the page and then forgets the tracked set.
 */
export function releaseDetachedScrollTargets(
	router: ScrollRouter,
	intervalMs = 5_000,
) {
	if (typeof document === "undefined") return () => undefined;
	const scrolled = new Set<EventTarget>();
	const track = (event: Event) => {
		if (event.target && event.target !== document) scrolled.add(event.target);
	};
	const sweep = () => {
		let detached = false;
		for (const target of scrolled)
			if (!(target as Node).isConnected) {
				detached = true;
				break;
			}
		if (!detached) return;
		const location = router.latestLocation;
		router.emit({
			type: "onBeforeLoad",
			fromLocation: location,
			toLocation: location,
			pathChanged: false,
			hrefChanged: false,
			hashChanged: false,
		});
		scrolled.clear();
	};
	document.addEventListener("scroll", track, { capture: true, passive: true });
	const timer = window.setInterval(sweep, intervalMs);
	return () => {
		window.clearInterval(timer);
		document.removeEventListener("scroll", track, { capture: true });
		scrolled.clear();
	};
}
