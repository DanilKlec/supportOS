/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { authorize } from "./server/_auth.js";
import { workspaceApiPlugin } from "./server/_vite.js";
import { chatwootPlugin } from "./server/chatwoot/_vite.js";
import { loadSportsBettingLive } from "./server/sports-betting/_live.js";

const GOOGLE_SHEETS_PROXY_PATH = "/api/google-sheets/fetch";
const SPORTS_BETTING_LIVE_PATH = "/api/sports-betting/live";
const ALLOWED_GOOGLE_HOSTS = new Set([
	"docs.google.com",
	"spreadsheets.google.com",
]);

function sendProxyText(
	response: {
		statusCode: number;
		setHeader: (name: string, value: string) => void;
		end: (value?: string | Uint8Array) => void;
	},
	status: number,
	body: string | Uint8Array,
	contentType = "text/plain; charset=utf-8",
) {
	response.statusCode = status;
	response.setHeader("Access-Control-Allow-Origin", "*");
	response.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS");
	response.setHeader("Access-Control-Allow-Headers", "Content-Type");
	response.setHeader("Cache-Control", "no-store");
	response.setHeader("Content-Type", contentType);
	response.end(body);
}

function googleSheetsProxyPlugin(): Plugin {
	return {
		name: "supportos-google-sheets-proxy",
		configureServer(server) {
			server.middlewares.use(async (request, response, next) => {
				const requestUrl = request.url ?? "";

				if (!requestUrl.startsWith(GOOGLE_SHEETS_PROXY_PATH)) {
					next();
					return;
				}

				if (request.method === "OPTIONS") {
					sendProxyText(response, 204, "");
					return;
				}

				if (request.method !== "GET") {
					sendProxyText(response, 405, "Method not allowed");
					return;
				}

				try {
					const parsed = new URL(requestUrl, "http://localhost");
					const rawTargetUrl = parsed.searchParams.get("url");

					if (!rawTargetUrl) {
						sendProxyText(response, 400, "Google Sheets URL is required");
						return;
					}

					const target = new URL(rawTargetUrl);

					if (
						target.protocol !== "https:" ||
						!ALLOWED_GOOGLE_HOSTS.has(target.hostname)
					) {
						sendProxyText(
							response,
							400,
							"Only Google Sheets HTTPS URLs are supported",
						);
						return;
					}

					const googleResponse = await fetch(target.toString(), {
						redirect: "follow",
						headers: {
							"User-Agent": "SupportOS Google Sheets Import",
						},
					});
					const bytes = new Uint8Array(await googleResponse.arrayBuffer());

					sendProxyText(
						response,
						googleResponse.status,
						bytes,
						googleResponse.headers.get("content-type") ??
							"application/octet-stream",
					);
				} catch (error) {
					sendProxyText(
						response,
						502,
						error instanceof Error
							? error.message
							: "Unable to load Google Sheet",
					);
				}
			});
		},
	};
}

function sportsBettingLivePlugin(): Plugin {
	return {
		name: "supportos-sports-betting-live",
		configureServer(server) {
			server.middlewares.use(async (request, response, next) => {
				const requestUrl = request.url ?? "";

				if (!requestUrl.startsWith(SPORTS_BETTING_LIVE_PATH)) {
					next();
					return;
				}

				if (request.method === "OPTIONS") {
					sendProxyText(response, 204, "");
					return;
				}

				if (request.method !== "GET") {
					sendProxyText(response, 405, "Method not allowed");
					return;
				}

				try {
					const parsed = new URL(requestUrl, "http://localhost");
					const query = Object.fromEntries(parsed.searchParams.entries());
					const data = await loadSportsBettingLive({
						query,
						env: process.env,
					});

					sendProxyText(
						response,
						200,
						JSON.stringify(data),
						"application/json; charset=utf-8",
					);
				} catch (error) {
					const body = JSON.stringify({
						error:
							error instanceof Error
								? error.message
								: "Unable to load sports betting data",
						details:
							typeof error === "object" && error && "details" in error
								? error.details
								: undefined,
					});
					const status =
						typeof error === "object" &&
						error &&
						"status" in error &&
						typeof error.status === "number"
							? error.status
							: 502;

					sendProxyText(
						response,
						status,
						body,
						"application/json; charset=utf-8",
					);
				}
			});
		},
	};
}

export default defineConfig({
	resolve: {
		tsconfigPaths: true,
	},

	plugins: [
		{
			name: "supportos-api-auth",
			configureServer(server) {
				const env = loadEnv(server.config.mode, server.config.root, "");
				for (const [key, value] of Object.entries(env)) {
					if (
						/^(SUPABASE_|VITE_SUPABASE_)/.test(key) &&
						process.env[key] === undefined
					)
						process.env[key] = value;
				}
				server.middlewares.use(async (req, res, next) => {
					const path = new URL(req.url ?? "", "http://localhost").pathname;
					if (
						!/^\/api\/(ai|translator|google-sheets|sports-betting)(\/|$)/.test(
							path,
						)
					)
						return next();
					if (await authorize(req, res)) next();
				});
			},
		},
		workspaceApiPlugin(),
		chatwootPlugin(),
		tanstackRouter({
			target: "react",
			autoCodeSplitting: !process.env.VITEST,
		}),

		googleSheetsProxyPlugin(),

		sportsBettingLivePlugin(),

		tailwindcss(),

		VitePWA({
			registerType: "autoUpdate",
			injectRegister: "auto",
			includeAssets: ["icon.svg"],
			manifest: false,
			workbox: {
				cleanupOutdatedCaches: true,
				// HTML must come from the current deployment, never an old app shell.
				navigateFallback: null,
				globIgnores: ["**/index.html", "**/startup.js"],
				// Download sections on demand instead of fetching every page on login.
				globPatterns: ["**/*.{ico,png,svg,webmanifest}"],
				runtimeCaching: [
					{
						urlPattern: ({ url }) =>
							url.origin === self.location.origin &&
							/^\/assets\/.*\.(?:js|css)$/.test(url.pathname),
						handler: "CacheFirst",
						options: {
							cacheName: "supportos-assets-v1",
							cacheableResponse: { statuses: [200] },
							expiration: { maxEntries: 100, maxAgeSeconds: 7 * 24 * 60 * 60 },
						},
					},
				],
			},
			devOptions: {
				enabled: false,
			},
		}),
	],

	server: {
		port: 3000,
	},

	test: {
		coverage: {
			provider: "v8",
			include: ["src/**", "server/**", "shared/**"],
			exclude: [
				"**/*.test.*",
				"**/*.d.ts",
				"src/routeTree.gen.ts",
				// Generated from the .ts sources by the postinstall build.
				"server/_auth.js",
				"server/_rbac.js",
				"server/mfa.js",
				"server/supabase-rest.js",
				"server/mail/mail-sanitizer.cjs",
			],
			reporter: ["text-summary", "json-summary", "html"],
			reportsDirectory: "coverage",
			// A floor a little under today's numbers: CI fails if coverage drops
			// noticeably. Raise it as tests are added.
			thresholds: {
				statements: 46,
				branches: 41,
				functions: 42,
				lines: 47,
			},
		},
	},
});
