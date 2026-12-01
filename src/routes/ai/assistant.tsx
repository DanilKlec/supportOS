import { createFileRoute, redirect } from "@tanstack/react-router";
export const Route = createFileRoute("/ai/assistant")({
	beforeLoad: () => {
		throw redirect({ to: "/binds", hash: "composer-answer", replace: true });
	},
});
