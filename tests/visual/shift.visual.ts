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
	const me = {
		status: "online",
		note: "",
		since: minutesAgo(50),
		chats: true,
		mail: false,
	};
	let igorMail = true;
	await page.route("**/api/work?**", async (route) => {
		const request = route.request();
		const action = new URL(request.url()).searchParams.get("action");
		if (action === "status")
			return route.fulfill({
				json: {
					manager: true,
					me,
					people: [
						{
							id: "u1",
							name: "Анна Котова",
							...me,
							inChats: me.status === "online" && me.chats,
						},
						{
							id: "u2",
							name: "Игорь Лебедев",
							status: "online",
							note: "",
							since: minutesAgo(200),
							chats: false,
							mail: igorMail,
							inChats: false,
						},
						{
							id: "u3",
							name: "Мария Соколова",
							status: "training",
							note: "Новые правила KYC",
							since: minutesAgo(40),
							chats: true,
							mail: true,
							inChats: false,
						},
						{
							id: "u4",
							name: "Денис Орлов",
							status: "online",
							note: "",
							since: minutesAgo(90),
							chats: true,
							mail: false,
							inChats: true,
						},
						{
							id: "u5",
							name: "Олег Петров",
							status: "offline",
							note: "",
							since: minutesAgo(600),
							chats: true,
							mail: true,
							inChats: false,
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
		if (action === "status-set") {
			statuses.push(body);
			if (body.user === "u2") igorMail = body.mail;
			else Object.assign(me, body);
		}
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
	const team = page.getByRole("region", { name: "Команда сейчас" });
	await expect(team.getByRole("listitem")).toHaveCount(5);
	// Two take chats (Anna and Denis), one gets letters (Igor).
	await expect(team.getByRole("heading")).toContainText(
		"в чатах 2 · на почте 1",
	);
	await expect(page.getByLabel("Мой статус")).toHaveValue("online");
	const channels = page.getByRole("group", { name: "Что ко мне приходит" });
	await expect(channels.getByRole("button", { name: "Чаты" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(channels.getByRole("button", { name: "Почта" })).toHaveAttribute(
		"aria-pressed",
		"false",
	);
	await page.waitForTimeout(300);
	await page.screenshot({
		path: info.outputPath(`shift-${info.project.name}.png`),
		fullPage: true,
	});

	// The person turns their mail on; the shift lead takes Igor off mail.
	await channels.getByRole("button", { name: "Почта" }).click();
	await expect(channels.getByRole("button", { name: "Почта" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await team
		.getByRole("button", { name: "Выключить письма для Игорь Лебедев" })
		.click();
	await expect(team.getByRole("heading")).toContainText("на почте 1");
	await expect(
		team.getByRole("button", { name: "Включить письма для Игорь Лебедев" }),
	).toBeVisible();
	expect(statuses).toEqual([{ mail: true }, { user: "u2", mail: false }]);
	statuses.length = 0;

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
	expect(statuses).toEqual([{ status: "offline" }]);
	// Chats stop coming too.
	expect(presence).toEqual([{ accepting: false }]);
	await expect(page.locator(".work-away")).toContainText("Вы не на смене");

	// The next day one button puts the person back with the same channels.
	await page.getByRole("button", { name: "Начать смену" }).click();
	await expect(page.getByLabel("Мой статус")).toHaveValue("online");
	expect(statuses.at(-1)).toEqual({ status: "online" });
	await expect.poll(() => presence.at(-1)).toEqual({ accepting: true });
	await expect(channels.getByRole("button", { name: "Почта" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
});
