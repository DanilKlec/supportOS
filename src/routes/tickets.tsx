import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/tickets")({
	component: lazyRouteComponent(
		() => import("@/features/tickets/TicketsPage"),
		"TicketsPage",
	),
});
