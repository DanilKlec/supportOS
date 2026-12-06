import { defineConfig } from "@playwright/test";
export default defineConfig({
	testDir: ".",
	testMatch: "**/*.audit.ts",
	fullyParallel: true,
	workers: 4,
	retries: 0,
	timeout: 1_800_000,
	outputDir: "../../test-results/audit",
	reporter: [["line"]],
	use: {
		baseURL: "http://127.0.0.1:4173",
		...(process.env.AUDIT_CHROMIUM
			? { launchOptions: { executablePath: process.env.AUDIT_CHROMIUM } }
			: {}),
		locale: "ru-RU",
		timezoneId: "UTC",
		colorScheme: "dark",
		reducedMotion: "reduce",
		serviceWorkers: "block",
		trace: "off",
		viewport: { width: 1440, height: 900 },
	},
	webServer: {
		command: "node tests/visual/server.mjs",
		cwd: "../..",
		url: "http://127.0.0.1:4173",
		reuseExistingServer: true,
		timeout: 180_000,
	},
});
