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
