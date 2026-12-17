import { expect, test } from "./fixture";

// The back office beside a ticket: balance, deposits, a withdrawal waiting,
// the bonus wager and KYC, without leaving SupportOS.
test.use({ seedAppearance: false });

const ticket = {
	id: "36040",
	number: "36040",
	title: "Где мой вывод?",
	state: "open",
	stateType: "open",
	priority: 2,
	group: "Support",
	owner: "Анна Котова",
	customer: { name: "Иван Игрок", email: "player@example.com" },
	channel: "email",
	tags: [],
	createdAt: "2026-12-14T10:00:00Z",
	updatedAt: "2026-12-14T10:06:00Z",
	escalationAt: null,
	pendingUntil: null,
	articles: [
		{
			id: "1",
			from: "Иван Игрок",
			sender: "customer",
			type: "email",
			internal: false,
			body: "Здравствуйте, вывод висит третий день.",
			at: "2026-12-14T10:00:00Z",
		},
	],
};

const player = {
	id: "104233",
	login: "ivan_play",
	project: "Betflare",
	currency: "EUR",
	registeredAt: "2025-03-01T10:00:00Z",
	lastLoginAt: "2026-12-14T08:00:00Z",
	vipLevel: "Gold",
	balance: { real: 125.5, bonus: 40 },
	deposits: {
		total: 2340,
		count: 18,
		lastAt: "2026-12-12T10:00:00Z",
		lastAmount: 100,
	},
	withdrawals: { total: 900, pending: 350, pendingCount: 1 },
	kyc: "pending",
	flags: [],
	bonuses: [
		{
			name: "Welcome 100%",
			amount: 100,
			wagered: 2100,
			wager: 3500,
			expiresAt: "2026-12-20T10:00:00Z",
		},
	],
	payments: [
		{
			kind: "withdrawal",
			amount: 350,
			status: "В обработке",
			method: "Visa",
			at: "2026-12-14T07:00:00Z",
		},
		{
			kind: "deposit",
			amount: 100,
			status: "Успешно",
			method: "Visa",
			at: "2026-12-12T10:00:00Z",
		},
	],
};

test("back office card beside a ticket", async ({ context, page }, info) => {
	await context.addInitScript(() => {
		for (const [key, value] of Object.entries({
			"supportos-theme-mode": "dark",
			"supportos-palette:v2": "glass",
		}))
			localStorage.setItem(key, value);
	});
	await page.route("**/api/players?**", (route) =>
		route.fulfill({ json: { source: "demo", player, link: null } }),
	);
	await page.route("**/api/zammad?**", async (route) => {
		const action = new URL(route.request().url()).searchParams.get("action");
		if (action === "meta")
			return route.fulfill({
				json: {
					connected: true,
					baseUrl: "https://zammad.example.com",
					lastSyncAt: null,
					lastError: null,
					me: "Анна Котова",
					groups: ["Support"],
					groupLabels: {},
					agents: ["Анна Котова"],
					groupAgents: {},
					states: [
						{ name: "new", type: "new" },
						{ name: "open", type: "open" },
					],
				},
			});
		if (action === "list")
			return route.fulfill({
				json: { tickets: [{ ...ticket, articles: [] }], lastSyncAt: null },
			});
		if (action === "ticket") return route.fulfill({ json: { ticket } });
		if (action === "player") return route.fulfill({ json: { tickets: [] } });
		return route.fulfill({ json: {} });
	});
	await page.goto("/tickets");
	await page
		.getByRole("button", { name: /Где мой вывод/ })
		.first()
		.click();
	if (info.project.name === "mobile")
		await page.getByRole("button", { name: "Игрок и детали" }).click();
	const card = page.getByRole("region", { name: "Бэк-офис" });
	await expect(card).toBeVisible();
	await expect(card.getByText("KYC: На проверке")).toBeVisible();
	await expect(card.getByText("Демо")).toBeVisible();
	await card.getByRole("button", { name: "Последние платежи" }).click();
	await expect(card.getByText("В обработке", { exact: false })).toBeVisible();
	await card.scrollIntoViewIfNeeded();
	await page.waitForTimeout(300);
	await page.screenshot({
		path: info.outputPath(`backoffice-${info.project.name}.png`),
	});
});
