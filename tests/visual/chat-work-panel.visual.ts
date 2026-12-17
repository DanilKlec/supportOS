import { accessToken, fixedTime } from "./data";
import { expect, test } from "./fixture";

// "My work" beside the live chats: letters, tickets, status and shift without leaving the chats.
const minutesAgo = (minutes: number) =>
	new Date(Date.parse(fixedTime) - minutes * 60_000).toISOString();

test("my work opens beside the chats and stays there", async ({
	context,
	page,
}, info) => {
	const now = Math.floor(Date.parse(fixedTime) / 1000);
	const chats = [31, 32].map((id) => ({
		id,
		inbox_id: 2,
		status: "open",
		waiting_since: id === 31 ? now - 300 : 0,
		labels: [],
		access: { read: true, write: true, note: true, take: false, seeIp: false },
		meta: { sender: { name: `Игрок ${id}` } },
		last_non_activity_message: {
			id,
			message_type: 0,
			created_at: now - 300,
			content: "Где мой вывод?",
		},
	}));
	await context.route("**/api/chatwoot?**", (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (request.headers().authorization !== `Bearer ${accessToken}`)
			return route.fallback();
		switch (url.searchParams.get("action")) {
			case "health":
				return route.fulfill({ json: { configured: true } });
			case "labels":
				return route.fulfill({ json: { payload: [] } });
			case "agents":
				return route.fulfill({
					json: {
						agents: [],
						teams: [],
						inboxes: [{ id: 2, name: "Тестовый проект", tagScope: "b2b" }],
						presence: [],
					},
				});
			case "presence":
				return route.fulfill({ json: { current: { accepting: true } } });
			case "team-status":
				return route.fulfill({ json: { online: 4, accepting: 3, bots: 1 } });
			case "conversation-counts":
				return route.fulfill({
					json: { mineCount: chats.length, queueCount: 0, activeCount: 0 },
				});
			case "conversations":
				return route.fulfill({
					json: {
						payload: url.searchParams.get("scope") === "mine" ? chats : [],
						hasMore: false,
					},
				});
			default:
				return route.fallback();
		}
	});
	await page.route("**/api/zammad?**", (route) => {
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
						{
							id: "36041",
							number: "36041",
							title: "Верификация документов",
							state: "open",
							stateType: "open",
							priority: 2,
							group: "Support",
							owner: "Анна Котова",
							customer: { name: "Игрок 36041", email: "p@example.com" },
							channel: "email",
							tags: [],
							createdAt: minutesAgo(95),
							updatedAt: minutesAgo(95),
							escalationAt: null,
							pendingUntil: null,
							articles: [],
						},
						{
							id: "36042",
							number: "36042",
							title: "Бонус не начислился",
							state: "new",
							stateType: "new",
							priority: 2,
							group: "Support",
							owner: null,
							customer: { name: "Игрок 36042", email: "q@example.com" },
							channel: "email",
							tags: [],
							createdAt: minutesAgo(40),
							updatedAt: minutesAgo(40),
							escalationAt: null,
							pendingUntil: null,
							articles: [],
						},
					],
				},
			});
		return route.fulfill({ json: {} });
	});
	await page.route("**/api/work?**", (route) => {
		const action = new URL(route.request().url()).searchParams.get("action");
		if (action === "status")
			return route.fulfill({
				json: {
					me: { status: "online", note: "", since: minutesAgo(60) },
					people: [],
				},
			});
		return route.fulfill({ json: { handovers: [] } });
	});
	await page.goto("/inbox");
	const list = page.getByRole("complementary", { name: "Список диалогов" });
	await expect(list.getByText("Игрок 31")).toBeVisible();
	const toggle = page.getByRole("button", { name: "Моя работа", exact: true });
	// The counter shows letters and tickets waiting for us even while the panel is closed.
	await expect(toggle).toContainText("1");
	await toggle.click();
	const panel = page.getByRole("complementary", { name: "Моя работа" });
	await expect(panel.getByText("Верификация документов")).toBeVisible();
	await expect(
		panel.getByRole("button", { name: /Взять следующий · 1/ }),
	).toBeEnabled();
	await expect(panel.getByLabel("Мой статус")).toHaveValue("online");
	// The chats stay on screen, and the panel does not list them a second time.
	await expect(list.getByText("Игрок 31")).toBeVisible();
	await expect(panel.getByText("Игрок 31")).toHaveCount(0);
	await page.waitForTimeout(300);
	await page.screenshot({
		path: info.outputPath(`chat-work-${info.project.name}.png`),
	});
	// The panel stays open after a reload.
	await page.reload();
	await expect(
		page.getByRole("complementary", { name: "Моя работа" }),
	).toBeVisible();
});
