import { fixedTime } from "./data";
import { expect, test } from "./fixture";

// End of shift: a note and the open items for the next shift; the team's statuses.
test.use({ seedAppearance: false });

const minutesAgo = (minutes: number) =>
	new Date(Date.parse(fixedTime) - minutes * 60_000).toISOString();

test("shift: hand-over from the previous shift, team statuses and ending the shift", async ({
	page,
}, info) => {
	const saved: unknown[] = [];
	const statuses: unknown[] = [];
	const released: unknown[] = [];
	const presence: unknown[] = [];
	await page.route("**/api/chatwoot?**", async (route) => {
		const request = route.request();
		const action = new URL(request.url()).searchParams.get("action");
		if (action === "conversations")
			return route.fulfill({ json: { payload: [] } });
		if (action === "presence" && request.method() === "POST") {
			presence.push(request.postDataJSON());
			return route.fulfill({
				json: { current: null, team: [], onlineCount: 0 },
			});
		}
		return route.fallback();
	});
	await page.route("**/api/work?**", async (route) => {
		const request = route.request();
		const action = new URL(request.url()).searchParams.get("action");
		if (action === "status")
			return route.fulfill({
				json: {
					me: { status: "break", note: "", since: minutesAgo(12) },
					people: [
						{
							id: "u1",
							name: "Анна Котова",
							status: "break",
							note: "",
							since: minutesAgo(12),
						},
						{
							id: "u2",
							name: "Игорь Лебедев",
							status: "online",
							note: "",
							since: minutesAgo(200),
						},
						{
							id: "u3",
							name: "Мария Соколова",
							status: "training",
							note: "Новые правила KYC",
							since: minutesAgo(40),
						},
						{
							id: "u4",
							name: "Денис Орлов",
							status: null,
							note: "",
							since: null,
						},
					],
				},
			});
		if (action === "handovers")
			return route.fulfill({
				json: {
					handovers: [
						{
							id: "8d0b6b8e-4c7a-4f37-9e0e-2f3c3a1b5d10",
							author: { id: "u2", name: "Игорь Лебедев" },
							mine: false,
							note: "Игроку из тикета 36050 обещали ответ по выводу до 15:00. Риск ещё смотрит документы.",
							items: [
								{
									kind: "ticket",
									key: "ticket:36050",
									title: "Вывод на карту",
									who: "Игрок 36050",
									ours: true,
									released: true,
								},
								{
									kind: "chat",
									key: "chat:777",
									title: "Не заходит в аккаунт",
									who: "Светлана",
									ours: false,
									released: false,
								},
							],
							read: false,
							readCount: 0,
							createdAt: minutesAgo(30),
						},
					],
				},
			});
		const body = request.postDataJSON();
		if (action === "handover-save") saved.push(body);
		if (action === "status-set") statuses.push(body);
		return route.fulfill({ json: { ok: true } });
	});
	await page.route("**/api/zammad?**", async (route) => {
		const request = route.request();
		const action = new URL(request.url()).searchParams.get("action");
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
							customer: { name: "Игрок 36041", email: "p36041@example.com" },
							channel: "email",
							tags: [],
							createdAt: minutesAgo(95),
							updatedAt: minutesAgo(95),
							escalationAt: null,
							pendingUntil: null,
							articles: [],
						},
					],
				},
			});
		if (request.method() === "POST") {
			released.push(request.postDataJSON());
			return route.fulfill({ json: { ok: true } });
		}
		return route.fulfill({ json: {} });
	});
	await page.goto("/work");
	const banner = page.getByRole("region", { name: "Передача смены" });
	await expect(banner.getByText("Игорь Лебедев передаёт смену")).toBeVisible();
	await expect(banner.getByRole("listitem")).toHaveCount(2);
	await expect(page.getByRole("status")).toContainText("Вы не на линии");
	const team = page.getByRole("region", { name: "Команда сейчас" });
	await expect(team.getByRole("listitem")).toHaveCount(4);
	// On the line first, then break, training and off shift.
	await expect(team.getByRole("listitem").first()).toContainText(
		"Игорь Лебедев",
	);
	await expect(page.getByLabel("Мой статус")).toHaveValue("break");
	await page.waitForTimeout(300);
	await page.screenshot({
		path: info.outputPath(`shift-${info.project.name}.png`),
		fullPage: true,
	});

	await page.getByRole("button", { name: "Сдать смену" }).click();
	const dialog = page.getByRole("dialog", { name: "Сдать смену" });
	await dialog
		.getByLabel("Заметка для следующей смены")
		.fill("Верификация 36041: ждём селфи с документом.");
	await expect(
		dialog.getByRole("checkbox", { name: /Игрок 36041/ }),
	).toBeChecked();
	await page.waitForTimeout(200);
	await page.screenshot({
		path: info.outputPath(`shift-handover-${info.project.name}.png`),
	});
	await dialog.getByRole("button", { name: "Сдать смену" }).click();
	await expect(dialog).toBeHidden();
	expect(released).toEqual([{ id: "36041", owner: null }]);
	expect(saved).toEqual([
		{
			note: "Верификация 36041: ждём селфи с документом.",
			items: [
				{
					kind: "ticket",
					key: "ticket:36041",
					title: "Верификация документов",
					who: "Игрок 36041",
					ours: true,
					released: true,
				},
			],
		},
	]);
	expect(statuses).toEqual([{ status: "offline", note: "" }]);
	// Chats stop coming too.
	expect(presence).toEqual([{ accepting: false }]);
});
