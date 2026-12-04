import { afterEach, beforeEach, expect, test, vi } from "vitest";
import handler from "./index.js";
import { withMigratedPermissions } from "../../shared/role-access.test-helper.js";

const { actor } = vi.hoisted(() => ({
	actor: {
		id: "00000000-0000-4000-8000-000000000001",
		email: "agent@example.test",
		access: { status: "active", permissions: ["work"], roles: [{ id: "support" }] },
	},
}));
vi.mock("../_auth.js", () => ({ requireUser: async () => actor }));
vi.mock("../_rbac.js", () => ({ loadAccess: async () => actor.access }));
withMigratedPermissions(actor.access);

const alias = { id: 93, role: "agent", email: "vip-alias@example.test", name: "VIP Profile", available_name: "Алиса" };
const operator = { id: 12, role: "agent", email: actor.email, name: "Operator" };
const profile = { team_id: 7, operator_agent_id: operator.id, vip_agent_id: alias.id };

beforeEach(() => {
	actor.access.roles = [{ id: "support" }];
	vi.stubEnv("SUPABASE_URL", "https://db.example.test");
	vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-storage");
	vi.stubEnv("CHATWOOT_BASE_URL", "https://vip-profiles.example.test");
	vi.stubEnv("CHATWOOT_ACCOUNT_ID", "3");
	vi.stubEnv("CHATWOOT_ACCESS_TOKEN", "synthetic-account");
	vi.stubEnv("CHATWOOT_PLATFORM_APP_TOKEN", "synthetic-platform");
	vi.stubEnv("CHATWOOT_PLATFORM_PILOT_EMAIL", "");
	vi.stubEnv("CHATWOOT_AGENT_TOKENS", "");
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

async function call(action, body, method = body ? "POST" : "GET") {
	const response = { setHeader: vi.fn(), end: vi.fn() };
	await handler({ url: `/api/chatwoot?action=${action}`, method, body }, response);
	return { status: response.statusCode, body: JSON.parse(response.end.mock.calls[0][0]) };
}

function backend({ teamId = 7, membership = [12, 93], saved = true, aliasIsStaff = false, sealedToken, locked = false } = {}) {
	const writes = [];
	let choice;
	const fetch = vi.fn(async (url, init) => {
		const { pathname, searchParams } = new URL(url);
		const auth = init.headers["api-access-token"];
		if (pathname.endsWith("/agents")) return Response.json([operator, alias]);
		if (pathname.endsWith("/inbox_members/2")) return Response.json([{ id: operator.id }]);
		if (pathname.endsWith("/teams")) return Response.json([{ id: 7, name: "VIP" }, { id: 8, name: "Support" }]);
		if (pathname.endsWith("/7/team_members")) return Response.json(membership.map((id) => ({ id })));
		if (pathname.endsWith("/conversations/21")) return Response.json({ id: 21, inbox_id: 2, team_id: teamId, assignee_id: operator.id, status: "open" });
		if (pathname.endsWith("/supportos_users")) {
			const email = searchParams.get("email");
			return Response.json(email === `eq.${actor.email}` || aliasIsStaff ? [{ id: actor.id, status: "active" }] : []);
		}
		if (pathname.endsWith("/supportos_chatwoot_vip_profiles")) {
			if (init.method === "POST") {
				writes.push({ profile: JSON.parse(init.body) });
				return new Response(null, { status: 201 });
			}
			if (init.method === "PATCH") return Response.json(locked ? [] : [{ vip_agent_id: alias.id }]);
			if (searchParams.has("operator_user_id")) expect(searchParams.get("operator_user_id")).toBe(`eq.${actor.id}`);
			return Response.json(saved ? [{ ...profile, sealed_token: sealedToken }] : []);
		}
		if (pathname.endsWith("/supportos_chatwoot_vip_chat_identity"))
			return Response.json(choice ? [choice] : []);
		if (pathname.endsWith("/supportos_chatwoot_personal_profiles"))
			return Response.json([]);
		if (pathname.endsWith("/supportos_choose_vip_chat_identity")) {
			const selected = JSON.parse(init.body);
			expect(selected).toMatchObject({ p_operator: actor.id, p_conversation: 21 });
			if (!choice) choice = { vip_agent_id: selected.p_vip_agent };
			return Response.json(choice.vip_agent_id === selected.p_vip_agent);
		}
		if (pathname.endsWith("/users/93/token")) {
			expect(auth).toBe("synthetic-platform");
			return Response.json({ user: { id: alias.id, email: alias.email }, access_token: "synthetic-vip-token" });
		}
		if (pathname.endsWith("/profile")) {
			expect(auth).toBe("synthetic-vip-token");
			if (init.method === "PUT") {
				const name = init.body instanceof FormData ? init.body.get("profile[display_name]") : JSON.parse(init.body).profile.display_name;
				writes.push({ name, uploaded: init.body instanceof FormData });
				return Response.json({ ...alias, display_name: name, avatar_url: "https://vip-profiles.example.test/photo.png" });
			}
			return Response.json(alias);
		}
		if (pathname.endsWith("/messages")) {
			writes.push({ auth, message: JSON.parse(init.body) });
			return Response.json({ id: 74, sender: { id: alias.id, name: alias.available_name } });
		}
		throw new Error(`Unmocked path ${pathname}`);
	});
	vi.stubGlobal("fetch", fetch);
	return { fetch, writes };
}

test("sends as the linked VIP identity in the right team while leaving the assignee unchanged", async () => {
	const { writes } = backend();
	expect(await call("vip-reply-profiles")).toEqual({
		status: 200, body: { profiles: [{ id: alias.id, name: alias.available_name, teamId: 7 }], teams: [{ id: 7, name: "VIP" }], canCreate: true },
	});
	const result = await call("message", { conversationId: 21, content: "Здравствуйте", vipAgentId: alias.id });
	expect(result.status).toBe(200);
	expect(result.body.sender.name).toBe("Алиса");
	expect(writes).toEqual([{ auth: "synthetic-vip-token", message: { content: "Здравствуйте", message_type: "outgoing", private: false } }]);
});

test.each([
	["wrong chat team", { teamId: 8 }, alias.id, 403],
	["different alias", {}, 94, 403],
	["removed membership", { membership: [93] }, alias.id, 403],
	["no profile", { saved: false }, alias.id, 403],
	["private message", {}, alias.id, 400],
])("blocks VIP replies with %s", async (scenario, options, vipAgentId, status) => {
	const { writes } = backend(options);
	expect((await call("message", { conversationId: 21, content: "Здравствуйте", vipAgentId, private: scenario === "private message" })).status).toBe(status);
	expect(writes).toEqual([]);
});

test("allows only admins to link a separate profile and verifies that it is not a staff account", async () => {
	const link = { teamId: 7, operatorAgentId: operator.id, vipAgentId: alias.id };
	let mock = backend({ saved: false });
	expect((await call("vip-profiles", link)).status).toBe(403);
	expect(mock.fetch).not.toHaveBeenCalled();
	actor.access.roles = [{ id: "admin" }];
	mock = backend({ saved: false, aliasIsStaff: true });
	expect((await call("vip-profiles", link)).status).toBe(409);
	expect(mock.writes).toEqual([]);
	mock = backend({ saved: false });
	expect((await call("vip-profiles", link)).status).toBe(200);
	expect(mock.writes).toEqual([{
		profile: { ...profile, ready: false, account_key: expect.stringMatching(/^[0-9a-f]{64}$/), operator_user_id: actor.id },
	}]);
});

function managedBackend(member = true) {
	vi.stubEnv("CHATWOOT_BASE_URL", "https://managed-vip.example.test");
	const users = new Map();
	const agents = new Map([[operator.id, operator]]);
	const members = new Set(member ? [operator.id] : []);
	const stored = new Map();
	let appearanceWrites = 0;
	let failAppearance = false;
	const fetch = vi.fn(async (url, init) => {
		const { pathname, searchParams } = new URL(url);
		const body = () => JSON.parse(init.body);
		if (pathname.endsWith("/supportos_users")) return Response.json([]);
		if (pathname.endsWith("/supportos_chatwoot_vip_chat_identity")) return Response.json([]);
		if (pathname.endsWith("/supportos_choose_vip_chat_identity")) return Response.json(true);
		if (pathname.endsWith("/inbox_members/2")) return Response.json([{ id: operator.id }]);
		if (/\/conversations\/2[12]$/.test(pathname)) return Response.json({
			id: Number(pathname.split("/").at(-1)), inbox_id: 2, assignee_id: operator.id,
			team_id: pathname.endsWith("/21") ? 7 : null, status: "open",
		});
		if (pathname.endsWith("/messages")) {
			const id = Number(init.headers["api-access-token"].split("-").at(-1));
			return Response.json({ sender: { id, name: agents.get(id).display_name } });
		}
		if (pathname.endsWith("/supportos_chatwoot_vip_profiles")) {
			if (init.method === "POST") {
				const row = body();
				if (stored.has(row.vip_agent_id)) return Response.json({ code: "23505" }, { status: 409 });
				stored.set(row.vip_agent_id, { ...row, enabled: true });
				return new Response(null, { status: 201 });
			}
			const id = Number(searchParams.get("vip_agent_id")?.slice(3));
			const row = stored.get(id);
			if (init.method === "GET") return Response.json(id ? [row].filter(Boolean) : [...stored.values()]);
			if (init.method === "PATCH") {
				if (searchParams.get("ready") === "eq.false" && row.ready) return Response.json([]);
				Object.assign(row, body());
				return Response.json([row]);
			}
		}
		if (pathname === "/platform/api/v1/users") {
			expect(init.headers["api-access-token"]).toBe("synthetic-platform");
			const { email, password, name } = body();
			expect(email).toMatch(/^profile-[0-9a-f]{40}@vip\.supportos\.invalid$/);
			expect(password.length).toBeGreaterThan(30);
			if (!users.has(email)) users.set(email, { id: 100 + users.size, email, name });
			return Response.json(users.get(email));
		}
		const tokenAgent = /\/users\/(\d+)\/token$/.exec(pathname);
		if (tokenAgent) {
			const user = agents.get(Number(tokenAgent[1]));
			return Response.json({ user, access_token: `synthetic-profile-${user.id}` });
		}
		if (pathname.endsWith("/agents")) {
			if (init.method === "POST") {
				const { agent } = body();
				expect(agent).toMatchObject({ role: "agent", availability: "offline", auto_offline: true });
				const user = { ...users.get(agent.email), role: agent.role };
				agents.set(user.id, user);
				return Response.json(user);
			}
			return Response.json([...agents.values()]);
		}
		if (pathname.endsWith("/teams")) return Response.json([{ id: 7, name: "VIP" }, { id: 8, name: "Support" }]);
		if (pathname.endsWith("/7/team_members")) {
			if (init.method === "POST") for (const id of body().user_ids) members.add(id);
			return Response.json([...members].map((id) => ({ id })));
		}
		if (pathname.endsWith("/profile")) {
			const agent = agents.get(Number(init.headers["api-access-token"].split("-").at(-1)));
			if (init.method === "PUT") {
				if (failAppearance) {
					failAppearance = false;
					return Response.json({ error: "temporary failure" }, { status: 503 });
				}
				appearanceWrites++;
				agent.display_name = init.body instanceof FormData ? init.body.get("profile[display_name]") : body().profile.display_name;
				agent.avatar_url = init.body instanceof FormData ? "https://managed-vip.example.test/photo.png" : "";
			}
			return Response.json(agent);
		}
		throw new Error(`Unmocked path ${pathname}`);
	});
	vi.stubGlobal("fetch", fetch);
	return { fetch, stored, members, users, failNextAppearance: () => { failAppearance = true; }, appearanceWrites: () => appearanceWrites };
}

const managedInput = { teamId: 7, requestId: "28604470-f73a-419c-99c5-8788370a974a", displayName: "Алиса", avatar: "iVBORw0KGgo=" };

test("a VIP operator creates multiple profiles and retries without a duplicate or a stored credential", async () => {
	const state = managedBackend();
	expect(await call("vip-reply-profiles")).toEqual({
		status: 200, body: { profiles: [], teams: [{ id: 7, name: "VIP" }], canCreate: true },
	});
	state.failNextAppearance();
	expect((await call("vip-reply-profiles", managedInput)).status).toBe(502);
	expect(state.members.has(100)).toBe(false);
	expect((await call("vip-reply-profiles")).body.profiles).toEqual([]);
	const first = await call("vip-reply-profiles", managedInput);
	expect(first).toEqual({
		status: 200, body: { id: 100, teamId: 7, name: "Алиса", avatar: "https://managed-vip.example.test/photo.png", ready: true, teamOnly: true },
	});
	expect(await call("vip-reply-profiles", { ...managedInput, displayName: "Повтор запроса" })).toEqual(first);
	const second = await call("vip-reply-profiles", { ...managedInput, requestId: "4bc10ab9-036a-433d-a6fa-9a1d9a1cea00", displayName: "Марина" });
	expect(second).toMatchObject({ status: 200, body: { id: 101, name: "Марина" } });
	expect(state.appearanceWrites()).toBe(2);
	expect(state.users.size).toBe(2);
	expect([...state.members]).toEqual([12, 100, 101]);
	expect(state.stored.get(100)).toMatchObject({ ready: true, operator_user_id: actor.id });
	expect(state.stored.get(100)).not.toHaveProperty("sealed_token");
	expect((await call("vip-reply-profiles")).body.profiles.map(({ name }) => name)).toEqual(["Алиса", "Марина"]);
	expect(await call("message", { conversationId: 21, vipAgentId: 100, content: "Добрый день" }))
		.toEqual({ status: 200, body: { sender: { id: 100, name: "Алиса" } } });
	expect((await call("message", { conversationId: 22, vipAgentId: 100, content: "Добрый день" })).status).toBe(403);
});

test("a non-member cannot provision an agent even knowing a valid VIP team ID", async () => {
	const state = managedBackend(false);
	expect((await call("vip-reply-profiles", managedInput)).status).toBe(403);
	expect(state.users.size).toBe(0);
});

test("links and uses an encrypted token when Platform App is unavailable", async () => {
	vi.stubEnv("CHATWOOT_PLATFORM_APP_TOKEN", "");
	actor.access.roles = [{ id: "admin" }];
	const mock = backend({ saved: false });
	expect((await call("vip-profiles", { teamId: 7, operatorAgentId: 12, vipAgentId: 93 })).status).toBe(503);
	const token = "synthetic-vip-token";
	expect((await call("vip-profiles", { teamId: 7, operatorAgentId: 12, vipAgentId: 93, token })).status).toBe(200);
	expect(mock.writes).toHaveLength(1);
	const sealedToken = mock.writes[0].profile.sealed_token;
	expect(sealedToken).toMatch(/^[a-z0-9_-]{58,720}$/i);
	expect(sealedToken).not.toContain(token);
	actor.access.roles = [{ id: "support" }];
	const linked = backend({ sealedToken });
	expect((await call("vip-reply-profiles")).body).toEqual({
		profiles: [{ id: 93, name: "Алиса", teamId: 7 }],
		teams: [{ id: 7, name: "VIP" }],
		canCreate: false,
	});
	expect((await call("message", { conversationId: 21, content: "Здравствуйте", vipAgentId: 93 })).status).toBe(200);
	expect(linked.writes[0].auth).toBe(token);
});

test("locks one profile per operator and chat, and reuses it for a reply without a supplied id", async () => {
	const { writes } = backend();
	const selection = { conversationId: 21, profileId: alias.id };
	expect(await call("vip-chat-identity&id=21")).toEqual({ status: 200, body: { eligible: true, identity: null } });
	expect((await call("vip-chat-identity", selection)).status).toBe(200);
	expect((await call("vip-chat-identity", selection)).status).toBe(200);
	expect((await call("vip-chat-identity", { ...selection, profileId: null })).status).toBe(409);
	expect((await call("vip-chat-identity&id=21")).body.identity).toEqual({ profileId: alias.id });
	expect((await call("message", { conversationId: 21, content: "Здравствуйте" })).status).toBe(200);
	expect(writes[0].auth).toBe("synthetic-vip-token");
});

test("uses server credentials to update a free profile photo and rejects changes after selection", async () => {
	const input = { vipAgentId: alias.id, displayName: "Марина", avatar: "iVBORw0KGgo=" };
	const free = backend();
	expect(await call("vip-reply-profiles", input, "PUT")).toEqual({
		status: 200, body: { id: alias.id, name: "Марина", avatar: "https://vip-profiles.example.test/photo.png", ready: true },
	});
	expect(free.writes).toEqual([{ name: "Марина", uploaded: true }]);
	const used = backend({ locked: true });
	expect((await call("vip-reply-profiles", input, "PUT")).status).toBe(409);
	expect(used.writes).toEqual([]);
});
