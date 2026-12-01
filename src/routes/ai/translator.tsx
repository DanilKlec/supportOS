import { createFileRoute, redirect } from "@tanstack/react-router";
export const Route = createFileRoute("/ai/translator")({
	beforeLoad: () => {
		throw redirect({ to: "/assistant", hash: "composer-translate", replace: true });
	},
});
