import type { BrowserContext } from "@playwright/test";
import {
	accessToken,
	authSession,
	authUser,
	bindRows,
	fixedTime,
	knowledge,
	permissions,
	roles,
	userId,
	users,
	visualLoginReport,
	visualProfile,
} from "../visual/data";

// Production role → permission sets (read from supportos_role_permissions, 2026-12-06).
export const rolePermissions: Record<string, string[]> = {
	support: ["bonuses.read", "mail.use", "projects.read", "work"],
	shift: ["ai.playground", "ai.publish", "ai.rules", "ai.tests", "ai.train", "binds.read", "bonuses.read", "bonuses.write", "chats.use", "composer.use", "knowledge.write", "mail.use", "monitor.read", "monitor.write", "projects.read", "tickets.use", "tools", "translator.use", "work"],
	qc: ["binds.read", "bonuses.read", "bonuses.write", "chats.quality", "chats.use", "composer.use", "knowledge.write", "mail.use", "monitor.read", "projects.read", "team.notices", "tickets.use", "tools", "translator.use", "work"],
	admin: ["ai.playground", "ai.publish", "ai.rules", "ai.tests", "ai.train", "binds.manage", "binds.read", "bonuses.read", "bonuses.write", "chats.manage", "chats.quality", "chats.use", "composer.use", "knowledge.write", "mail.folders.manage", "mail.manage", "mail.use", "monitor.read", "monitor.write", "projects.read", "projects.write", "roles.manage", "team.notices", "tickets.manage", "tickets.use", "tools", "translator.use", "users.manage", "work"],
};
rolePermissions.creator = [...rolePermissions.admin, "technical"];

const allRoles = [
	...roles,
	{ id: "shift", name: "Смена", description: "Старший смены", is_system: true, version: 1, level: 20, permissions: rolePermissions.shift },
	{ id: "creator", name: "Создатель", description: "Владелец", is_system: true, version: 1, level: 100, permissions: rolePermissions.creator },
];

const mailbox = { id: "box1", address: "support@example.invalid", provider: "gmail", icon: { text: "S", tone: 2 } };
const mailMessage = {
	id: "m1", threadId: "t1", date: Date.parse(fixedTime) - 3_600_000, labels: ["INBOX", "UNREAD"],
	from: "Player <player@example.invalid>", to: mailbox.address, subject: "Не пришёл депозит", snippet: "Здравствуйте, депозит не пришёл",
	count: 1, text: "Здравствуйте, депозит не пришёл", html: "<p>Здравствуйте, депозит не пришёл</p>", attachments: [],
};
const ticketMeta = {
	types: [{ id: "account_closure", name: "Закрытие аккаунта", team: "vip", priority: "high", fields: [{ id: "reason", label: "Причина", kind: "select", required: true, options: ["Не устраивает сервис", "Другое"] }] }],
	statuses: { new: "Новый", in_progress: "В работе", need_info: "Нужна информация", resolved: "Решён", rejected: "Отклонён", closed: "Закрыт" },
	priorities: { normal: "Обычный", high: "Высокий", urgent: "Срочный" },
	teams: [{ id: "vip", name: "VIP-команда" }], myTeams: ["vip"], admin: true, waiting: 1, overdue: 0,
};
const ticket = {
	id: "t-12", number: 12, type: "account_closure", teamId: "vip", status: "new", priority: "high", title: "Закрыть аккаунт",
	details: "Игрок просит закрыть аккаунт", fields: { reason: "Другое" }, player: { login: "ivan77", email: "player@example.invalid", project: "Тестовый проект" },
	sourceKind: "mail", source: { mailboxId: "box1", threadId: "t1", subject: "Закройте", address: mailbox.address }, resolution: "",
	author: { id: "a", name: "Агент" }, assignee: null, createdAt: fixedTime, updatedAt: fixedTime, resolvedAt: null,
	firstResponseAt: null, responseDueAt: fixedTime, resolveDueAt: fixedTime, slaPausedAt: null,
};

export type Log = { unknown: Set<string>; writes: Set<string> };

export async function installMocks(context: BrowserContext, role: string, log: Log) {
	const perms = rolePermissions[role];
	await context.addInitScript(({ session }) => {
		if (location.origin !== "http://127.0.0.1:4173") return;
		localStorage.setItem("sb-supportos-visual-auth-token", JSON.stringify(session));
	}, { session: authSession });
	await context.route("**/*", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const path = url.pathname;
		const action = url.searchParams.get("action");
		const method = request.method();
		const json = (body: unknown, status = 200) => route.fulfill({ status, json: body, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" } });
		if (url.origin === "https://supportos-visual.invalid") {
			if (method === "OPTIONS") return json({});
			if (path === "/auth/v1/user") return json(authUser);
			if (path.startsWith("/auth/v1/factors") || path === "/auth/v1/factors") return json({ all: [], totp: [] });
			if (path === "/auth/v1/logout") return route.fulfill({ status: 204 });
			if (path.startsWith("/realtime")) return route.abort();
			log.unknown.add(`${method} supabase${path}`);
			return json({});
		}
		if (url.origin !== "http://127.0.0.1:4173") {
			log.unknown.add(`${method} ${url.origin}${path}`);
			return route.abort("blockedbyclient");
		}
		if (!path.startsWith("/api/")) return route.continue();
		const id = `${method} ${path}${action ? `?action=${action}` : ""}`;
		if (method !== "GET") {
			log.writes.add(id);
			if (path === "/api/chatwoot" && action === "presence-heartbeat") return json({ ok: true });
			return json({ ok: true });
		}
		switch (path) {
			case "/api/notifications": return json({ notices: [] });
			case "/api/tickets":
				switch (action) {
					case "meta": return json(ticketMeta);
					case "list": return json({ tickets: [ticket] });
					case "get": return json({ ticket, canWork: true, attachments: [], events: [{ id: 1, kind: "created", body: "", data: {}, createdAt: fixedTime, actor: { id: "a", name: "Агент" } }] });
					case "team": return json({ members: [{ id: userId, name: "Я" }] });
					case "feed": return json({ cursor: 0, events: [] });
					case "player": return json({ tickets: [{ id: "t-9", number: 9, type: "account_closure", teamId: "vip", status: "in_progress", title: "Закрыть аккаунт", createdAt: fixedTime }] });
					case "report": {
						const row = { created: 4, open: 2, overdue: 1, resolved: 2, resolvedOnTime: 0.5, reactionOnTime: 1, medianReactionMinutes: 12 };
						return json({ days: Number(url.searchParams.get("days") ?? 7), total: row, teams: [{ id: "vip", name: "VIP-команда", ...row }] });
					}
				}
				break;
			case "/api/mail":
				switch (action) {
					case "list": return json({ configured: true, admin: perms.includes("mail.manage"), canManageFolders: perms.includes("mail.folders.manage"), mailboxes: [mailbox] });
					case "folder": return json({ rows: [{ ...mailMessage, html: undefined }], next: null });
					case "queue": return json({ rows: [{ ...mailMessage, mailboxId: mailbox.id, html: undefined }], next: null, total: 1 });
					case "thread": return json({ messages: [mailMessage], before: null });
					case "labels": return json({ labels: [] });
					case "folder-counts": return json({ counts: {} });
					case "changes": return json({ push: false, at: null });
					case "stats": return json({ stats: [] });
					case "settings": return json({ showImages: true });
					case "player": return json({ chats: true, contact: null });
					case "groups": return json({ groups: [] });
				}
				break;
			case "/api/chatwoot":
				switch (action) {
					case "health": return json({ configured: false });
					case "vip-reply-profiles": return json({ profiles: [] });
					case "dashboard-summary": return json({ handling: 3, waiting: 1, accepting: 2, online: 2 });
					case "team-status": return json({ online: 0, accepting: 0, bots: 0 });
				}
				break;
			case "/api/accounts":
				switch (action) {
					case "me": return json({ access: { userId, status: "active", roles: [allRoles.find((r) => r.id === role)], permissions: perms } });
					case "catalog": return json({ roles: allRoles, permissions: [...permissions, ...["ai.playground", "ai.publish", "ai.tests", "binds.manage", "monitor.read", "monitor.write", "technical"].map((p) => ({ id: p, name: p, description: p, creator_only: p === "technical" }))] });
					case "invitation": return json({ pending: false, canResend: false, sentAt: null });
					case "users": return json({ users, total: users.length, hasMore: false });
					case "profile": return json(visualProfile(url.searchParams.get("target") ?? userId));
					case "telegram-links": return json({ requests: [] });
					case "login-report": return json({ events: visualLoginReport, nextCursor: null });
					case "login-history": return json({ events: [], nextCursor: null });
					case "audit": return json({ rows: [], hasMore: false });
					case "sessions": return json({ sessions: [] });
				}
				break;
			case "/api/binds":
				switch (action) {
					case "workspace": return json({ ...knowledge, branches: { choices: {}, incoming: [], outgoing: [] } });
					case "quality-signals": return json({ feedback: [], gaps: [] });
					case "knowledge": return json(knowledge);
					case "shared-structure": return json({ categories: knowledge.categories.map((c) => ({ ...c, updatedAt: fixedTime })), folders: knowledge.folders.map((f) => ({ ...f, updatedAt: fixedTime })) });
					case "shared": return json({ rows: bindRows });
					case "branches": return json({ choices: {}, incoming: [], outgoing: [] });
					case "proposals": case "proposal-results": case "history": return json([]);
					case null: return json({ rows: [] });
				}
				break;
			case "/api/content": return json({ id: "pub", data: [], version: 1, updated_at: fixedTime });
			case "/api/projects": return json({ projects: [{ id: "p1", name: "Тестовый проект", slug: "p1" }] });
			case "/api/ai/status": return json({ configured: true, provider: "openai", model: "audit" });
		}
		log.unknown.add(id);
		return json({ error: "audit: no mock" }, 404);
	});
	await context.routeWebSocket("**/*", (socket) => socket.close());
}
export { accessToken };
