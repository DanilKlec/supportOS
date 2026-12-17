import { expect, test } from "./fixture";

const seed = {
	id: "1042",
	number: "1042",
	title: "Уточнение по выплате",
	state: "open",
	stateType: "open",
	group: "Support",
	priority: 2,
	owner: null as string | null,
	channel: "email",
	customer: { name: "Тестовый игрок", email: "qa-player@example.test" },
	tags: [],
	createdAt: "2026-01-15T11:30:00Z",
	updatedAt: "2026-01-15T11:30:00Z",
	escalationAt: "2026-01-15T12:20:00Z",
	pendingUntil: null,
	articles: [],
	articleCount: 0,
};
test("the next action, deadlines and clipboard are clear on desktop and phone", async ({
	page,
	isMobile,
}, info) => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: {
				writeText: async (value: string) =>
					sessionStorage.setItem("copied-for-test", value),
			},
		});
	});
	let ticket = seed;
	let taken = 0;
	await page.route("**/api/zammad?**", async (route) => {
		const u = new URL(route.request().url());
		const a = u.searchParams.get("action");
		if (a === "meta")
			return route.fulfill({
				json: {
					connected: true,
					baseUrl: "https://zammad.example.test",
					me: "QA",
					groups: ["Support"],
					agents: ["QA"],
					groupAgents: { Support: ["QA"] },
					states: [
						{ name: "open", type: "open" },
						{ name: "pending reminder", type: "pending reminder" },
					],
				},
			});
		if (a === "list")
			return route.fulfill({ json: { tickets: [ticket], lastSyncAt: null } });
		if (a === "ticket") return route.fulfill({ json: { ticket } });
		if (a === "take") {
			taken++;
			expect(route.request().postDataJSON()).toEqual({ id: ticket.id });
			ticket = { ...ticket, owner: "QA" };
			return route.fulfill({ json: { ticket } });
		}
		return route.fulfill({ json: { tickets: [], macros: [], history: [] } });
	});
	await page.goto("/tickets/1042");
	const heading = page.getByRole("heading", {
		name: /#1042.*Уточнение по выплате/,
	});
	await heading.getByRole("button", { name: "#1042", exact: true }).click();
	await expect
		.poll(() => page.evaluate(() => sessionStorage.getItem("copied-for-test")))
		.toMatch(/\/tickets\/1042$/);
	await page.getByRole("button", { name: "Скопировать сводку" }).click();
	await expect
		.poll(() => page.evaluate(() => sessionStorage.getItem("copied-for-test")))
		.toContain("Тикет #1042 · Уточнение по выплате");
	await expect
		.poll(() => page.evaluate(() => sessionStorage.getItem("copied-for-test")))
		.not.toContain(seed.customer.email);
	const status = page.getByRole("group", { name: "Следующий шаг" });
	await expect(status).toContainText("Срок по тикету:");
	await expect(status).toContainText("12:20");
	const toolbar = page.getByRole("toolbar", { name: "Действия с тикетом" });
	const take = toolbar.getByRole("button", { name: "Взять себе" });
	await expect(take).toHaveAttribute("data-primary", "true");
	await take.click();
	await expect.poll(() => taken).toBe(1);
	const primary = toolbar.getByRole("button", {
		name: "Ответить игроку · Почта",
	});
	await expect(primary).toHaveAttribute("data-primary", "true");
	const resolve = toolbar.getByRole("button", { name: "Решено", exact: true });
	if (isMobile) {
		await expect(resolve).toBeHidden();
		await toolbar.getByRole("button", { name: "Ещё", exact: true }).click();
		await expect(resolve).toBeVisible();
		await resolve.focus();
		await page.keyboard.press("Escape");
		await expect(resolve).toBeHidden();
	} else await expect(resolve).toBeVisible();
	await expect(
		page.getByRole("textbox", { name: "Текст сообщения" }),
	).toBeInViewport();
	await page.screenshot({ path: info.outputPath("ticket-action-ready.png") });
});
