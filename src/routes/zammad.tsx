import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/zammad")({
	component: lazyRouteComponent(
		() => import("@/features/zammad/ZammadPage"),
		"ZammadPage",
	),
});
