import { afterEach, beforeEach, expect, test, vi } from "vitest";
import handler from "./index.js";

const { actor } = vi.hoisted(() => ({
	actor: {
		id: "00000000-0000-4000-8000-000000000001",
		email: "agent@example.test",
		access: { status: "active", permissions: ["work"], roles: [{ id: "support" }] },
	},
}));
vi.mock("../_auth.js", () => ({ requireUser: async () => actor }));
vi.mock("../_rbac.js", () => ({ loadAccess: async () => actor.access }));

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
		status: 200, body: { profiles: [{ id: alias.id, name: alias.available_name, teamId: 7 }] },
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
