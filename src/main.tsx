import "./styles.css";
import "./dark-glass.css";
import { initI18n } from "#/shared/i18n";
import { setAIInterface } from "../shared/access.js";

// AI features are hidden from the interface for now. Their code, permissions
// and server endpoints stay; build with VITE_AI_INTERFACE=on to bring them back.
setAIInterface(import.meta.env.VITE_AI_INTERFACE === "on");

// The English dictionary loads before the application modules are evaluated,
// so every label, including ones computed at module level, is translated.
void initI18n()
	.then(() =>
		Promise.all([
			import("react-dom/client"),
			import("#/app/App"),
			import("#/app/ApplicationStatus"),
		]),
	)
	.then(([{ createRoot }, { App }, { ApplicationBoundary }]) => {
		createRoot(document.getElementById("app")!).render(
			<ApplicationBoundary>
				<App />
			</ApplicationBoundary>,
		);
	});

// Drop-down lists are drawn by the page (see styles.css), so Escape on an open list now
// reaches the page too. It only closes the list: dialogs and panels must not close with it.
window.addEventListener(
	"keydown",
	(event) => {
		const select =
			event.key === "Escape" && event.target instanceof Element
				? event.target.closest("select")
				: null;
		if (!select) return;
		try {
			if (select.matches(":open")) event.stopImmediatePropagation();
		} catch {
			// Browsers without :open draw the list themselves and keep Escape to it.
		}
	},
	true,
);

// Real page speed of the team's browsers (Vercel Speed Insights): load time and how fast
// clicks respond, per section. Addresses go without search and hash, and person ids are
// folded, so no player or colleague data leaves the browser. Only on Vercel: a local
// production build has no /_vercel/speed-insights script.
if (
	import.meta.env.PROD &&
	!["localhost", "127.0.0.1"].includes(window.location.hostname)
)
	void import("@vercel/speed-insights").then(({ injectSpeedInsights }) =>
		injectSpeedInsights({
			framework: "vite",
			beforeSend: (event) => {
				const address = new URL(event.url);
				const path = address.pathname.replace(
					/^\/people\/[^/]+/,
					"/people/[id]",
				);
				return { ...event, url: address.origin + path, route: path };
			},
		}),
	);
