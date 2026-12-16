import { readFileSync } from "node:fs";
import { test as base, expect } from "@playwright/test";
import {
	accessToken,
	authSession,
	authUser,
	bindRows,
	fixedTime,
	knowledge,
	permissions,
	roles,
	supportPermissions,
	userId,
	users,
	visualLoginReport,
	visualProfile,
} from "./data";

// Every CSP the deployment sends, so a violation of it fails the test.
const deploymentCsp = (
	JSON.parse(readFileSync("vercel.json", "utf8")).headers as {
		headers: { key: string; value: string }[];
	}[]
)
	.flatMap((rule) => rule.headers)
	.filter(({ key }) => key.startsWith("Content-Security-Policy"))
	.flatMap(({ value }) => value.split(";").map((part) => part.trim()));

type VisualAuth = "admin" | "support" | "anonymous" | "invalid";
type Network = { reads: Set<string>; blocked: string[] };

export const test = base.extend<{
	network: Network;
	visualAuth: VisualAuth;
	seedAppearance: boolean;
}>({
	visualAuth: ["admin", { option: true }],
	seedAppearance: [true, { option: true }],
	network: async ({ context, baseURL, visualAuth, seedAppearance }, use) => {
		if (baseURL !== "http://127.0.0.1:4173")
			throw new Error("Visual fixture requires its isolated loopback preview");
		const origin = new URL(baseURL).origin;
		const network: Network = { reads: new Set(), blocked: [] };
		const effectivePermissions =
			visualAuth === "support"
				? supportPermissions
				: permissions.map((p) => p.id);
		await context.addInitScript(
			({ session, origin, seedAppearance }) => {
				if (location.origin !== origin) return;
				// Only seed the SDK session, not application auth/permission stores.
				if (session)
					localStorage.setItem(
						"sb-supportos-visual-auth-token",
						JSON.stringify(session),
					);
				if (!seedAppearance) return;
				for (const [key, value] of Object.entries({
					"supportos-theme-mode": "dark",
					"supportos-palette:v2": "slate",
					"supportos-density": "comfortable",
					"supportos-radius": "balanced",
					"supportos-font-scale": "normal",
					"supportos-accent:v2": "#a1a1aa",
				}))
					localStorage.setItem(key, value);
			},
			{
				session: visualAuth === "anonymous" ? null : authSession,
				origin,
				seedAppearance,
			},
		);

		await context.route("**/*", async (route) => {
			const request = route.request();
			const url = new URL(request.url());
			const path = url.pathname;
			const action = url.searchParams.get("action");
			const identity = `${request.method()} ${url.origin}${path}${action ? ` (${action})` : ""}`;
			const json = (body: unknown, status = 200) =>
				route.fulfill({
					status,
					json: body,
					headers: {
						"Access-Control-Allow-Origin": origin,
						"Cache-Control": "no-store",
						"X-Supabase-Api-Version": "2024-01-01",
					},
				});
			const block = async () => {
				network.blocked.push(identity); // Never log headers, tokens or payloads.
				await route.abort("blockedbyclient");
			};
			if (
				url.origin === "https://supportos-visual.invalid" &&
				path === "/auth/v1/user" &&
				request.method() === "GET"
			) {
				if (request.headers().authorization !== `Bearer ${accessToken}`)
					return block();
				network.reads.add("auth/user");
				return visualAuth === "invalid"
					? json({ code: "bad_jwt", message: "Invalid test session" }, 401)
					: json(authUser);
			}
			if (
				url.origin === origin &&
				path === "/api/chatwoot" &&
				action === "presence-heartbeat" &&
				request.method() === "POST"
			) {
				return request.headers().authorization === `Bearer ${accessToken}` &&
					visualAuth !== "anonymous" &&
					visualAuth !== "invalid"
					? json({ ok: true })
					: block();
			}
			if (url.origin !== origin || request.method() !== "GET") return block();
			if (!path.startsWith("/api/")) return route.continue();
			if (
				request.headers().authorization !== `Bearer ${accessToken}` ||
				visualAuth === "anonymous"
			)
				return block();
			network.reads.add(`${path}${action ? `?action=${action}` : ""}`);
			if (path === "/api/notifications") return json({ notices: [] });
			// Shift hand-overs and statuses: as before the migration, the panel stays hidden.
			if (path === "/api/work")
				return json({ ready: false, me: null, people: [], handovers: [] });
			// The back office is not connected here: the card says the player is not found.
			if (path === "/api/players")
				return json({ source: "backoffice", player: null, link: null });
			// AI quality review: as before the migration, the section stays hidden.
			if (path === "/api/quality")
				return json({ ready: false, reviews: [], agents: [] });
			// Zammad is not connected here: the tickets section shows the built-in tickets.
			if (path === "/api/zammad" && action === "meta")
				return json({ connected: false });
			if (path === "/api/tickets" && action === "meta")
				return json({
					types: [],
					teams: [],
					myTeams: [],
					admin: false,
					waiting: 0,
				});
			if (path === "/api/tickets" && action === "list")
				return json({ tickets: [] });
			if (path === "/api/chatwoot" && action === "health")
				return json({ configured: false });
			if (path === "/api/chatwoot" && action === "vip-reply-profiles")
				return json({ profiles: [] });
			if (path === "/api/chatwoot" && action === "dashboard-summary")
				return json({ handling: 18, waiting: 4, accepting: 6, online: 8 });
			if (path === "/api/chatwoot" && action === "team-status")
				return json({ online: 0, accepting: 0, bots: 0 });
			if (path === "/api/mail" && action === "list")
				return json({ configured: false, admin: false, mailboxes: [] });
			if (path === "/api/accounts") {
				switch (action) {
					case "me":
						if (visualAuth === "invalid")
							return json({ error: "Invalid test session" }, 401);
						return json({
							access: {
								userId,
								status: "active",
								roles: [
									roles.find(
										(r) =>
											r.id === (visualAuth === "support" ? "support" : "admin"),
									),
								],
								permissions: effectivePermissions,
							},
						});
					case "catalog":
						return json({ roles, permissions });
					case "invitation":
						return json({ pending: false, canResend: false, sentAt: null });
					case "users":
						return json({ users, total: users.length, hasMore: false });
					case "profile":
						return json(visualProfile(url.searchParams.get("target") ?? ""));
					case "telegram-links":
						return json({ requests: [] });
					case "login-history":
						return json({ events: [], nextCursor: null });
					case "login-report":
						return json({ events: visualLoginReport, nextCursor: null });
				}
			}
			if (path === "/api/binds") {
				switch (action) {
					case "workspace":
						return json({
							...knowledge,
							branches: { choices: {}, incoming: [], outgoing: [] },
						});
					case "quality-signals":
						return json({ feedback: [], gaps: [] });
					case "knowledge":
						return json(knowledge);
					case "shared-structure":
						if (request.method() === "GET")
							return json({
								categories: knowledge.categories.map((category) => ({
									...category,
									updatedAt: fixedTime,
								})),
								folders: knowledge.folders.map((folder) => ({
									...folder,
									updatedAt: fixedTime,
								})),
							});
						break;
					case "shared":
						return json({ rows: bindRows });
					case "branches":
						return json({ choices: {}, incoming: [], outgoing: [] });
					case "proposals":
					case "proposal-results":
					case "history":
						return json([]);
					case null:
						if (url.searchParams.get("user_id") === userId)
							return json({ rows: [] });
				}
			}
			if (
				path === "/api/content" &&
				["emails", "bonuses", "bonus-tools"].includes(
					url.searchParams.get("dataset") ?? "",
				)
			) {
				return json({
					id: "visual-publication",
					data: [],
					version: 1,
					updated_at: fixedTime,
				});
			}
			if (path === "/api/projects")
				return json({
					projects: [
						{
							id: "visual-project",
							name: "Тестовый проект",
							slug: "visual-project",
						},
					],
				});
			// Side widgets of the workspace: the ticket feed and the player card start empty.
			if (path === "/api/tickets" && action === "feed")
				return json({ cursor: 0, events: [] });
			if (path === "/api/zammad" && action === "player")
				return json({ tickets: [] });
			if (path === "/api/zammad" && action === "notices")
				return json({ ready: true, cursor: 0, notices: [] });
			if (path === "/api/zammad" && action === "history")
				return json({ history: [] });
			if (path === "/api/mail" && action === "changes")
				return json({ push: false, at: null });
			// Mail cases need their migration; until a test mocks them they answer "not ready".
			if (
				path === "/api/mail" &&
				["cases", "case-poll", "case-tag-list", "case-stats"].includes(
					action ?? "",
				)
			)
				return json({ ready: false, error: "Обращения из писем не включены." });
			if (path === "/api/mail" && action === "player")
				return json({ chats: true, contact: null });
			if (path === "/api/ai/status")
				return json({
					configured: true,
					provider: "openai",
					model: "visual-fixture",
				});
			return block();
		});
		await context.routeWebSocket("**/*", (socket) => {
			const url = new URL(socket.url());
			// The live-update listener (Supabase Realtime) only listens; with no
			// server here it stays offline and the screens poll as before.
			if (
				url.origin === "wss://supportos-visual.invalid" &&
				url.pathname === "/realtime/v1/websocket"
			)
				return socket.close();
			network.blocked.push(`WEBSOCKET ${url.origin}${url.pathname}`);
			socket.close();
		});
		await use(network);
		expect(
			network.blocked,
			"Unknown API, writes and external requests must not escape the fixture",
		).toEqual([]);
	},
	page: async ({ page, network }, use) => {
		void network; // Install network/auth fixture before navigation.
		const errors: string[] = [];
		const cspViolations: string[] = [];
		page.on("pageerror", (error) => errors.push(error.name));
		page.on("console", (message) => {
			const directive = /Content Security Policy directive: "([^"]+)"/.exec(
				message.text(),
			)?.[1];
			// Email previews carry their own stricter srcdoc CSP (images off until asked).
			if (directive && deploymentCsp.includes(directive))
				cspViolations.push(message.text());
		});
		await page.clock.setFixedTime(new Date(fixedTime));
		await use(page);
		expect(
			errors,
			"Screenshots must not accept an application crash as a baseline",
		).toEqual([]);
		expect(
			cspViolations,
			"The deployment CSP (vercel.json) must not block anything the app needs",
		).toEqual([]);
	},
});
export { expect };
