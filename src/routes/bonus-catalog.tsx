import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/bonus-catalog")({
	component: lazyRouteComponent(
		() => import("@/features/bonuses/BonusCatalogPage"),
		"BonusCatalogPage",
	),
});
