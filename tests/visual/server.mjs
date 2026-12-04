import { readFileSync } from "node:fs";
import { build, preview } from "vite";

// Serve the deployment's own headers. The Report-Only CSP is enforced here so a
// screen that would break under it fails the suite before the policy is enforced.
const deploymentHeaders = JSON.parse(
	readFileSync("vercel.json", "utf8"),
).headers.map(({ source, headers }) => ({
	pattern: new RegExp(`^${source}$`),
	headers: headers.map(({ key, value }) => [
		key === "Content-Security-Policy-Report-Only"
			? "Content-Security-Policy"
			: key,
		value,
	]),
}));

// Render the real production bundle, but NEVER load .env or connect its APIs.
// configureServer hooks (including backend/auth handlers) do not run in preview.
const config = {
	configFile: "vite.config.ts",
	mode: "visual",
	envDir: false,
	logLevel: "warn",
	define: {
		"import.meta.env.VITE_SUPABASE_URL": JSON.stringify(
			"https://supportos-visual.invalid",
		),
		"import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
			"visual-fixture-public-key-not-a-credential",
		),
		"import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify(
			"visual-fixture-public-key-not-a-credential",
		),
		// AI screens are hidden in production for now; keep their screenshots
		// and flows covered so they still work when the interface comes back.
		"import.meta.env.VITE_AI_INTERFACE": JSON.stringify("on"),
	},
	build: { outDir: "test-results/visual-app" },
	preview: { host: "127.0.0.1", port: 4173, strictPort: true },
	plugins: [
		{
			name: "visual-preview-no-backend",
			configurePreviewServer(server) {
				server.middlewares.use((request, response, next) => {
					const pathname = new URL(request.url, "http://127.0.0.1").pathname;
					const csp = [];
					for (const rule of deploymentHeaders) {
						if (!rule.pattern.test(pathname)) continue;
						for (const [key, value] of rule.headers) {
							if (key === "Content-Security-Policy") csp.push(value);
							else response.setHeader(key, value);
						}
					}
					if (csp.length) response.setHeader("Content-Security-Policy", csp);
					next();
				});
				server.middlewares.use((request, response, next) => {
					if (
						!new URL(request.url, "http://127.0.0.1").pathname.startsWith(
							"/api/",
						)
					)
						return next();
					response.writeHead(403, { "Content-Type": "application/json" });
					response.end(
						JSON.stringify({ error: "Visual preview has no backend" }),
					);
				});
			},
		},
	],
};

await build(config);
const server = await preview(config);
for (const signal of ["SIGINT", "SIGTERM"]) {
	process.once(signal, () => server.httpServer.close(() => process.exit(0)));
}
