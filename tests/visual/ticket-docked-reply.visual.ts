import type { BackofficePlayer } from "@/services/players.service";
import { expect, test } from "./fixture";

const player = {
	id: "10001",
	login: "demo-player",
	project: "Демо",
	currency: "EUR",
	registeredAt: null,
	lastLoginAt: null,
	vipLevel: "Gold",
	balance: { real: 45, bonus: 70 },
	deposits: { total: 1760, count: 30, lastAt: null, lastAmount: 100 },
	withdrawals: { total: 704, pending: 0, pendingCount: 0 },
	kyc: "verified",
	flags: [],
	bonuses: [
		{
			name: "Welcome 100%",
			amount: 100,
			wagered: 1300,
			wager: 3500,
			expiresAt: null,
		},
	],
	payments: [],
} satisfies BackofficePlayer;

const mock = {
	number: "100",
	title: "Тестовый тикет",
	state: "open",
	stateType: "open",
	priority: 2,
	group: "Support",
	owner: "QA",
	channel: "email",
	customer: { name: "Тестовый игрок", email: "demo-player@example.test" },
	tags: [],
	createdAt: "2026-01-15T08:00:00Z",
	updatedAt: "2026-01-15T10:00:00Z",
	pendingUntil: null,
	escalationAt: null,
};
const short = { ...mock, id: "100", articles: [], articleCount: 0 };
const articles = Array.from({ length: 32 }, (_, i) => ({
	id: String(i + 1),
	from: i % 2 ? "QA" : "Тестовый игрок",
	sender: i % 2 ? "agent" : "customer",
	type: i % 2 ? "note" : "email",
	internal: Boolean(i % 2),
	at: "2026-01-15T09:00:00Z",
	body: `Сообщение ${i + 1}. Тестовая переписка длинного тикета. Проверяем, что черновик не закрывается при чтении предыдущих сообщений.`,
}));
const long = {
	...mock,
	id: "101",
	number: "101",
	articles,
	articleCount: articles.length,
};

test("the ticket composer stays at the bottom on short and long tickets", async ({
	page,
	isMobile,
}, info) => {
	await page.route("**/api/players?**", (route) =>
		route.fulfill({
			json: {
				source: "demo",
				link: null,
				player,
			},
		}),
	);
	await page.route("**/api/zammad?**", (route) => {
		const url = new URL(route.request().url());
		const action = url.searchParams.get("action");
		if (action === "meta")
			return route.fulfill({
				json: {
					connected: true,
					baseUrl: "https://zammad.example.test",
					me: "QA",
					groups: ["Support"],
					groupAgents: { Support: ["QA"] },
					agents: ["QA"],
					states: [{ name: "open", type: "open" }],
				},
			});
		if (action === "list")
			return route.fulfill({
				json: { tickets: [short, { ...long, articles: [] }], lastSyncAt: null },
			});
		if (action === "ticket")
			return route.fulfill({
				json: { ticket: url.searchParams.get("id") === "101" ? long : short },
			});
		return route.fulfill({ json: { tickets: [], macros: [] } });
	});
	const footer = page.getByRole("button", {
		name: "Отправить команде",
		exact: true,
	});
	const editor = page.getByRole("textbox", {
		name: "Текст сообщения",
		exact: true,
	});
	const history = page.getByRole("region", {
		name: "История тикета",
		exact: true,
	});
	const checkFooter = async () => {
		await expect(footer).toBeInViewport({ ratio: 0.95 });
		await expect(editor).toBeInViewport({ ratio: 0.95 });
		const frame = await page.locator(".ticket-workspace-frame").boundingBox();
		const anchor = await footer.boundingBox();
		expect(frame).not.toBeNull();
		expect(anchor).not.toBeNull();
		if (!frame || !anchor) throw new Error("Ticket footer was not rendered");
		expect(
			frame.y + frame.height - (anchor.y + anchor.height),
		).toBeLessThanOrEqual(20);
		return Math.round(anchor.y);
	};
	await page.goto("/tickets/100");
	await expect(page.getByRole("heading", { name: /#100/ })).toBeVisible();
	const initial = await checkFooter();
	if (isMobile)
		await page.getByRole("button", { name: "Игрок и детали" }).click();
	const card = page.getByRole("region", { name: "Бэк-офис" });
	await expect(card.getByText(/EUR/).first()).toBeVisible();
	await expect(card.getByText(/RUB/)).toHaveCount(0);
	expect(await checkFooter()).toBe(initial);
	if (isMobile) {
		const viewport = page.viewportSize();
		if (viewport) {
			await page.setViewportSize({ width: viewport.width, height: 520 });
			await checkFooter();
			await page.setViewportSize(viewport);
		}
	}
	await page.screenshot({ path: info.outputPath("composer-pinned-short.png") });
	await page.goto("/tickets/101");
	await expect(history.getByText(/Сообщение 32/)).toBeAttached();
	await expect
		.poll(() => history.evaluate((el) => el.scrollHeight - el.clientHeight))
		.toBeGreaterThan(500);
	await expect
		.poll(() => history.evaluate((el) => el.scrollTop))
		.toBeGreaterThan(0);
	expect(await checkFooter()).toBe(initial);
	await editor.fill("Черновик остаётся внизу");
	await history.evaluate((el) => {
		el.scrollTop = 0;
	});
	expect(await checkFooter()).toBe(initial);
	await expect(editor).toHaveValue("Черновик остаётся внизу");
	await history.evaluate((el) => {
		el.scrollTop = el.scrollHeight;
	});
	expect(await checkFooter()).toBe(initial);
	await expect(history.getByText(/Сообщение 32/)).toBeInViewport();
	await page.screenshot({ path: info.outputPath("composer-pinned-long.png") });
});
