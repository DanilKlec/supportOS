import { afterEach, beforeEach, expect, test, vi } from "vitest";
import handler from "./index.js";
import { migratedPermissions } from "../../shared/role-access.test-helper.js";

const { requireUser } = vi.hoisted(() => ({ requireUser: vi.fn() }));
vi.mock("../_auth.js", () => ({ requireUser }));

const userId = "00000000-0000-4000-8000-000000000001";
const draft = {
	id: "00000000-0000-4000-8000-000000000002",
	title: "График смены",
	message: "Проверьте расписание.",
};
const stored = {
	...draft,
	author_id: userId,
	author_name: "Тестовый сотрудник",
	created_at: "2026-12-01T10:00:00Z",
};
const visible = {
	...draft,
	author_name: stored.author_name,
	created_at: stored.created_at,
	own: true,
};

function signIn(role) {
	requireUser.mockResolvedValue({
		id: userId,
		access: {
			status: "active",
			permissions: migratedPermissions(["work"], [role]),
			roles: [{ id: role }],
			display_name: stored.author_name,
		},
	});
}

async function request(method, body = draft, origin = "https://workspace.example") {
	const res = { setHeader: vi.fn(), end: vi.fn() };
	await handler({ method, body, headers: { origin, host: "workspace.example" } }, res);
	expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
	return { status: res.statusCode, body: JSON.parse(res.end.mock.calls[0][0]) };
}

beforeEach(() => {
	requireUser.mockReset();
	signIn("support");
	vi.stubEnv("SUPABASE_URL", "https://db.example");
	vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-key");
	vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

test("only authenticated workspace members can read the team feed", async () => {
	requireUser.mockRejectedValueOnce(Object.assign(new Error("Войдите"), { status: 401 }));
	expect((await request("GET")).status).toBe(401);
	expect(fetch).not.toHaveBeenCalled();
	fetch.mockResolvedValueOnce(Response.json([{ ...stored, author_id: null }]));
	expect(await request("GET")).toEqual({ status: 200, body: { notices: [{ ...visible, own: false }] } });
	expect(requireUser).toHaveBeenLastCalledWith(expect.anything(), { permission: "work" });
});

test("rejects publication by a support agent", async () => {
	expect((await request("POST")).status).toBe(403);
	expect(fetch).not.toHaveBeenCalled();
});

test.each(["qc", "admin", "creator"])("allows %s to publish as the signed-in author", async (role) => {
	signIn(role);
	fetch.mockResolvedValueOnce(Response.json([stored], { status: 201 }));
	expect(await request("POST", { ...draft, author_id: "spoof", title: "  График смены  " })).toEqual({
		status: 201,
		body: { notice: visible },
	});
	expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
		...draft, author_id: userId, author_name: stored.author_name,
	});
});

test("rejects untrusted origins and invalid announcements before reaching storage", async () => {
	signIn("admin");
	expect((await request("POST", draft, "https://other.example")).status).toBe(403);
	expect((await request("POST", { ...draft, message: " " })).status).toBe(400);
	expect((await request("POST", { ...draft, title: "x".repeat(121) })).status).toBe(400);
	expect(fetch).not.toHaveBeenCalled();
});

test("retries return the same notice and reject conflicting reuse of the id", async () => {
	signIn("admin");
	for (const title of [draft.title, "Другая тема"]) {
		fetch
			.mockResolvedValueOnce(Response.json({ code: "23505" }, { status: 409 }))
			.mockResolvedValueOnce(Response.json([stored]));
		const result = await request("POST", { ...draft, title });
		if (title === draft.title) expect(result).toEqual({ status: 200, body: { notice: visible } });
		else expect(result.status).toBe(409);
	}
});
