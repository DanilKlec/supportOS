import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const BuiltInTickets = lazy(() =>
	import("@/features/tickets/TicketsPage").then((module) => ({
		default: module.TicketsPage,
	})),
);

const TicketsSection = lazyRouteComponent(
	() => import("@/features/zammad/ZammadPage"),
	"TicketsSection",
);

/** Tickets, with players' letters on the same board and list. */
function TicketsRoute() {
	return (
		<TicketsSection
			offline={
				<Suspense fallback={null}>
					<BuiltInTickets />
				</Suspense>
			}
		/>
	);
}

export const Route = createFileRoute("/tickets")({ component: TicketsRoute });
