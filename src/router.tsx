import { createRouter } from "@tanstack/react-router";
import { ApplicationError } from "./app/ApplicationStatus";
import { releaseDetachedScrollTargets } from "./app/scroll-target-release";
import { RoutePending } from "./components/ui/LoadingState";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
	const router = createRouter({
		routeTree,
		scrollRestoration: true,
		// Sections open inside the workspace shell: a quiet in-place loader, not a
		// second full-screen start card.
		defaultPendingComponent: RoutePending,
		defaultPendingMs: 150,
		defaultPendingMinMs: 150,
		defaultErrorComponent: ApplicationError,
	});

	releaseDetachedScrollTargets(router);
	return router;
}
