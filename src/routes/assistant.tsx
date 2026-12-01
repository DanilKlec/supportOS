import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/assistant")({
	component: lazyRouteComponent(
		() => import("@/features/spaces/SupportComposer"),
		"SupportComposer",
	),
});
