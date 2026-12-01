import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/manual")({
	component: lazyRouteComponent(
		() => import("@/features/help/ManualPage"),
		"ManualPage",
	),
});
