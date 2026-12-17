import { createFileRoute } from "@tanstack/react-router";

// The parent owns both views so drafts and queue position survive navigation.
export const Route = createFileRoute("/tickets/$ticketId")({
	component: () => null,
});
