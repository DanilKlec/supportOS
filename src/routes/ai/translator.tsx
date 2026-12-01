import { createFileRoute, redirect } from "@tanstack/react-router";
export const Route = createFileRoute("/ai/translator")({
	beforeLoad: () => {
		throw redirect({ to: "/binds", hash: "composer-translate", replace: true });
	},
});
