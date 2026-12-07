import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/productivity")({
	component: lazyRouteComponent(
		() => import("@/features/zammad/ProductivityPage"),
		"ProductivityPage",
	),
});
