import { expect, test } from "./fixture";

// Zammad is connected but does not answer: its states are unknown, the
// SupportOS copy still has the tickets. The board must keep its columns.
const closed = {
	id: "61003",
	number: "61003",
	title: "Проверка документов",
	state: "closed",
	stateType: "closed",
	priority: 2,
	group: "Risk",
	owner: null,
	customer: { name: "Игрок", email: "player@example.com" },
	channel: "email",
	tags: [],
	createdAt: "2026-12-08T10:00:00Z",
	updatedAt: "2026-12-08T12:00:00Z",
	escalationAt: null,
	pendingUntil: null,
	articles: [],
	articleCount: 1,
};

test("zammad board stays when Zammad does not answer", async ({
	page,
}, info) => {
	await page.route("**/api/zammad?**", (route) => {
		const action = new URL(route.request().url()).searchParams.get("action");
		if (action === "meta")
			return route.fulfill({
				json: {
					connected: true,
					baseUrl: "https://zammad.example.com",
					lastSyncAt: null,
					lastError: "Zammad не отвечает.",
					me: null,
					groups: ["Risk"],
					groupLabels: {},
					agents: [],
					groupAgents: {},
					states: [],
				},
			});
		if (action === "list")
			return route.fulfill({ json: { tickets: [closed], lastSyncAt: null } });
		return route.fulfill({ json: {} });
	});
	await page.goto("/tickets");
	const open = page.getByRole("main", { name: "Все открытые" });
	await expect(open.locator(".zammad-column")).toHaveCount(5);
	await expect(open.getByText("Перетащите тикет сюда").first()).toBeVisible();
	await page.screenshot({ path: info.outputPath("empty.png") });
	await page.getByRole("button", { name: /Все тикеты/ }).click();
	const all = page.getByRole("main", { name: "Все тикеты" });
	await expect(
		all.getByRole("region", { name: "Закрыт" }).getByText("#61003"),
	).toBeVisible();
	await page.screenshot({ path: info.outputPath("all.png") });
});
