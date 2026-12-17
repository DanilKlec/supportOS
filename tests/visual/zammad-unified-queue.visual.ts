import type { Route } from "@playwright/test";
import { expect, test } from "./fixture";
import { userId } from "./data";

const box = { id: "qa", address: "queue@example.test", provider: "gmail" };
const pending = {
	id: "100",
	number: "100",
	title: "Внутренний тест",
	state: "open",
	stateType: "open",
	priority: 2,
	group: "Service",
	owner: null,
	customer: { name: "QA", email: "" },
	channel: "phone",
	tags: [],
	createdAt: "2026-12-01T08:00:00Z",
	updatedAt: "2026-12-01T08:00:00Z",
	escalationAt: "2026-12-01T10:00:00Z",
	pendingUntil: null,
	articles: [],
	articleCount: 0,
};

test("takes the urgent mail in the selected team without reassigning an owned thread", async ({
	page,
}) => {
	const attempts: unknown[] = [];
	let assigned = false;
	let conflict = true;
	let zammadAssignments = 0;
	const states = [
		{ name: "Новая заявка", type: "new" },
		{ name: "open", type: "open" },
		{ name: "closed", type: "closed" },
	];
	await page.route("**/api/zammad?**", async (route) => {
		const action = new URL(route.request().url()).searchParams.get("action");
		if (action === "meta")
			return route.fulfill({
				json: {
					connected: true,
					baseUrl: "https://zammad.example.test",
					me: "QA",
					groups: ["Service"],
					groupLabels: { Service: "Support" },
					agents: ["QA"],
					groupAgents: { Service: ["QA"] },
					states,
				},
			});
		if (action === "list")
			return route.fulfill({ json: { tickets: [pending], lastSyncAt: null } });
		if (action === "update") zammadAssignments++;
		return route.fulfill({ json: {} });
	});
	await page.route("**/api/mail?**", async (route: Route) => {
		const action = new URL(route.request().url()).searchParams.get("action");
		if (action === "list")
			return route.fulfill({
				json: { configured: true, admin: true, mailboxes: [box] },
			});
		if (action === "cases")
			return route.fulfill({
				json: {
					cases: [
						{
							boxId: box.id,
							address: box.address,
							threadId: "urgent",
							number: 200,
							status: "new",
							subject: "Срочное тестовое письмо",
							snippet: "",
							player: { email: "qa-player@example.test", name: "QA" },
							tags: [],
							assigneeId: assigned ? userId : null,
							teamId: "support",
							receivedAt: "2026-12-01T08:20:00Z",
							lastInboundAt: "2026-12-01T08:20:00Z",
							firstReplyAt: null,
							lastReplyAt: null,
							closedAt: null,
							inbound: 1,
							replies: 0,
						},
					],
					next: null,
					counts: { new: 1, open: 0, pending: 0 },
					mailboxes: [box],
					people: { users: { [userId]: "QA" }, teams: { support: "Support" } },
					slaMinutes: 20,
					sync: { incomplete: true },
				},
			});
		if (action === "case-tag-list")
			return route.fulfill({ json: { tags: [], canManage: false } });
		if (action === "case-poll")
			return route.fulfill({
				json: { arrivals: [], at: new Date().toISOString() },
			});
		if (action === "thread-state") {
			attempts.push(route.request().postDataJSON());
			if (conflict) {
				conflict = false;
				return route.fulfill({
					status: 409,
					json: { error: "Письмо уже взял коллега." },
				});
			}
			assigned = true;
			return route.fulfill({
				json: {
					state: { status: "open", assignee: { id: userId, name: "QA" } },
				},
			});
		}
		if (action === "thread") return route.fulfill({ json: { messages: [] } });
		return route.fulfill({ json: {} });
	});
	await page.goto("/tickets");
	await expect(
		page.getByText("Очередь писем может быть неполной.", { exact: false }),
	).toBeVisible();
	await page.getByRole("combobox", { name: "Группа" }).selectOption("Service");
	await expect(page.getByText("Срочное тестовое письмо")).toBeVisible();
	const take = page.getByRole("button", { name: /Взять следующий/ });
	await take.click();
	await expect(page.getByText("Письмо уже взял коллега.")).toBeVisible();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await take.click();
	await expect(
		page.getByRole("dialog", { name: /Срочное тестовое письмо/ }),
	).toBeVisible();
	expect(attempts).toEqual([
		{ id: "urgent", assignee: "me", expected: null },
		{ id: "urgent", assignee: "me", expected: null },
	]);
	expect(zammadAssignments).toBe(0);
});
