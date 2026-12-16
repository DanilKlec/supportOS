import { fixedTime } from "./data";
import { expect, test } from "./fixture";

// One queue for the shift: chats, letters and tickets together, the most urgent first.
test.use({ seedAppearance: false });

const minutesAgo = (minutes: number) =>
	new Date(Date.parse(fixedTime) - minutes * 60_000).toISOString();

test("my work: one queue across chats, letters and tickets", async ({
	context,
	page,
}, info) => {
	await context.addInitScript(() => {
		for (const [key, value] of Object.entries({
			"supportos-theme-mode": "dark",
			"supportos-palette:v2": "glass",
		}))
			localStorage.setItem(key, value);
	});
	const now = Math.floor(Date.parse(fixedTime) / 1000);
	await page.route("**/api/chatwoot?**", async (route) => {
		const action = new URL(route.request().url()).searchParams.get("action");
		if (action === "conversations")
			return route.fulfill({
				json: {
					payload: [
						{
							id: 501,
							status: "open",
							meta: { sender: { name: "Ольга В." } },
							last_non_activity_message: {
								id: 1,
								content: "Не пришёл депозит, прошло уже полчаса",
								message_type: 0,
								created_at: now - 22 * 60,
							},
						},
						{
							id: 502,
							status: "open",
							meta: { sender: { name: "Марк Т." } },
							last_non_activity_message: {
								id: 2,
								content: "Проверьте, пожалуйста, ещё раз",
								message_type: 1,
								created_at: now - 4 * 60,
							},
						},
					],
				},
			});
		return route.fallback();
	});
	const ticket = (
		id: string,
		title: string,
		owner: string | null,
		minutes: number,
		extra = {},
	) => ({
		id,
		number: id,
		title,
		state: "open",
		stateType: "open",
		priority: 2,
		group: "Support",
		owner,
		customer: { name: "Игрок " + id, email: `p${id}@example.com` },
		channel: "email",
		tags: [],
		createdAt: minutesAgo(minutes),
		updatedAt: minutesAgo(minutes),
		escalationAt: null,
		pendingUntil: null,
		articles: [],
		...extra,
	});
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
					states: [],
				},
			});
		if (action === "list")
			return route.fulfill({
				json: {
					lastSyncAt: null,
					tickets: [
						ticket("36041", "Верификация документов", "Анна Котова", 95, {
							escalationAt: minutesAgo(5),
						}),
						ticket("36042", "Бонус не начислился", null, 40),
						ticket("36043", "Ждём скрин от игрока", "Анна Котова", 300, {
							stateType: "pending reminder",
						}),
					],
				},
			});
		return route.fulfill({ json: {} });
	});
	await page.route("**/api/mail?**", async (route) => {
		const action = new URL(route.request().url()).searchParams.get("action");
		if (action === "cases")
			return route.fulfill({
				json: {
					cases: [
						{
							boxId: "b1",
							address: "support@betflare.io",
							threadId: "t1",
							number: 18,
							status: "new",
							subject: "Как вывести выигрыш?",
							snippet: "",
							player: { email: "nik@example.com", name: "Никита" },
							tags: [],
							assigneeId: null,
							receivedAt: minutesAgo(65),
							lastInboundAt: minutesAgo(65),
							firstReplyAt: null,
							lastReplyAt: null,
							closedAt: null,
							inbound: 1,
							replies: 0,
						},
					],
					next: null,
					counts: { new: 1, open: 0, pending: 0 },
					mailboxes: [],
					slaMinutes: 60,
				},
			});
		return route.fallback();
	});
	await page.goto("/work");
	const mine = page.getByRole("region", { name: "Мои" });
	await expect(mine.getByText("Ольга В.")).toBeVisible();
	await expect(mine.getByRole("listitem")).toHaveCount(4);
	// The ticket past its deadline comes first; the ones waiting for the player last.
	await expect(mine.getByRole("listitem").first()).toContainText(
		"Верификация документов",
	);
	await expect(mine.getByRole("listitem").nth(1)).toContainText("Ольга В.");
	await expect(mine.getByRole("listitem").last()).toContainText("Марк Т.");
	const free = page.getByRole("region", { name: "Свободные в очереди" });
	await expect(free.getByRole("listitem")).toHaveCount(2);
	await expect(
		page.getByRole("button", { name: /Взять следующий · 2/ }),
	).toBeEnabled();
	await page.waitForTimeout(300);
	await page.screenshot({
		path: info.outputPath(`work-${info.project.name}.png`),
		fullPage: true,
	});
});
