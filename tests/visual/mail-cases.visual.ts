import type { TestInfo } from "@playwright/test";
import { expect, test } from "./fixture";

// Screenshots for a person to look at go to MAIL_CASES_SHOTS when it is set, otherwise next to the test results.
const shot = (info: TestInfo, name: string) =>
	process.env.MAIL_CASES_SHOTS
		? `${process.env.MAIL_CASES_SHOTS}/${info.project.name}-${name}`
		: info.outputPath(name);

test.use({ seedAppearance: false });

const mailbox = {
	id: "40000000-0000-4000-8000-000000000001",
	address: "support@example.invalid",
	provider: "gmail",
};
const vip = {
	id: "40000000-0000-4000-8000-000000000002",
	address: "vip@example.invalid",
	provider: "gmail",
};
const tags = [
	{ id: "70000000-0000-4000-8000-000000000001", name: "Вывод", color: 1 },
	{ id: "70000000-0000-4000-8000-000000000002", name: "KYC", color: 3 },
];
const at = (hours: number) =>
	new Date(Date.UTC(2026, 0, 15, hours)).toISOString();
const item = (number: number, subject: string, status: string, extra = {}) => ({
	boxId: mailbox.id,
	address: mailbox.address,
	threadId: `t${number}`,
	number,
	status,
	subject,
	snippet: "Здравствуйте, подскажите, пожалуйста…",
	player: { email: `player${number}@example.invalid`, name: `Игрок ${number}` },
	tags: [],
	assigneeId: null,
	receivedAt: at(8),
	lastInboundAt: at(8 + number / 10),
	firstReplyAt: null,
	lastReplyAt: null,
	closedAt: null,
	inbound: 1,
	replies: 0,
	...extra,
});
const cases = [
	item(12, "Не пришёл вывод на карту", "new", { tags: [tags[0].id] }),
	item(11, "Верификация аккаунта", "new", { tags: [tags[1].id], inbound: 2 }),
	item(10, "Бонус за депозит", "pending", { replies: 1 }),
	// A second letter from the same player joins the first card.
	item(9, "Вывод так и не пришёл", "new", {
		player: { email: "player12@example.invalid", name: "Игрок 12" },
	}),
];
const earlier = item(5, "Смена пароля", "closed", {
	player: { email: "player12@example.invalid", name: "Игрок 12" },
	closedAt: at(3),
});
const automation = {
	settings: { slaMinutes: 30, autocloseDays: 3, autoassign: true },
	rules: [
		{
			id: "90000000-0000-4000-8000-000000000001",
			name: "Вывод средств",
			position: 0,
			enabled: true,
			field: "any",
			text: "вывод",
			mailboxId: null,
			tagIds: [tags[0].id],
			teamId: null,
		},
		{
			id: "90000000-0000-4000-8000-000000000002",
			name: "Верификация",
			position: 1,
			enabled: true,
			field: "subject",
			text: "верификац",
			mailboxId: null,
			tagIds: [tags[1].id],
			teamId: "91000000-0000-4000-8000-000000000001",
		},
	],
	teams: [{ id: "91000000-0000-4000-8000-000000000001", name: "KYC" }],
	mailboxes: [mailbox],
	canManage: true,
};

const figures = {
	created: 30,
	closed: 26,
	replies: 54,
	notes: 12,
	touched: 31,
	firstResponses: 28,
	frtMedianMin: 35,
	resolutionMedianMin: 300,
	slaBreaches: 1,
	reopened: 2,
	openNow: 9,
};
const zammadTicket = {
	id: "36034",
	number: "36034",
	title: "Документы на верификацию",
	state: "open",
	stateType: "open",
	priority: 2,
	group: "Support",
	owner: null,
	customer: { name: "Иван Игрок", email: "player@example.com" },
	channel: "email",
	tags: [],
	createdAt: at(6),
	updatedAt: at(7),
	escalationAt: null,
	pendingUntil: null,
	articles: [],
};

test("players' letters are tickets: on the board, opened as a ticket, answered by mail, counted in the statistics", async ({
	context,
	isMobile,
	page,
}, info) => {
	await context.addInitScript(() => {
		for (const [key, value] of Object.entries({
			"supportos-theme-mode": "dark",
			"supportos-palette:v2": "glass",
		}))
			localStorage.setItem(key, value);
	});
	await page.route("**/api/accounts?action=me", (route) =>
		route.fulfill({
			json: {
				access: {
					userId: "visual-user",
					status: "active",
					roles: [{ id: "admin", name: "Администратор" }],
					permissions: [
						"work",
						"tickets.use",
						"tickets.manage",
						"team.stats",
						"mail.use",
					],
				},
			},
		}),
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
					groups: ["Support", "VIP"],
					groupLabels: {},
					agents: ["Анна Котова"],
					groupAgents: {},
					states: [
						{ name: "new", type: "new" },
						{ name: "open", type: "open" },
						{ name: "pending reminder", type: "pending reminder" },
						{ name: "closed", type: "closed" },
					],
				},
			});
		if (action === "list")
			return route.fulfill({
				json: { tickets: [zammadTicket], lastSyncAt: null },
			});
		if (action === "stats")
			return route.fulfill({
				json: {
					connected: true,
					lastSyncAt: null,
					from: at(0),
					to: at(23),
					totals: { ...figures, unassignedOpen: 3 },
					before: figures,
					agents: [],
					teams: [],
					team: null,
					teamList: [],
					agent: null,
					agentList: [
						{
							id: 3,
							name: "Анна Котова",
							userId: "60000000-0000-4000-8000-000000000003",
						},
					],
					daily: [],
					heatmap: Array.from({ length: 7 }, () => Array(24).fill(0)),
				},
			});
		return route.fulfill({ json: {} });
	});
	const sent: unknown[] = [];
	let tagged: unknown;
	let statsAgent: string | null = null;
	await context.route("**/api/mail?**", (route) => {
		const url = new URL(route.request().url());
		switch (url.searchParams.get("action")) {
			case "list":
				return route.fulfill({
					json: { configured: true, admin: false, mailboxes: [mailbox, vip] },
				});
			case "cases":
				if (url.searchParams.get("q"))
					return route.fulfill({
						json: { cases: [cases[0], cases[3], earlier], next: null },
					});
				return route.fulfill({
					json: {
						cases,
						slaMinutes: 30,
						people: { users: {}, teams: {} },
						next: null,
						counts: { new: 2, open: 2, pending: 1 },
						mailboxes: [mailbox, vip],
					},
				});
			case "case-automation":
				return route.fulfill({ json: automation });
			case "case-tag-list":
				return route.fulfill({ json: { tags, canManage: true } });
			case "case-poll":
				return route.fulfill({
					json: { arrivals: [], at: new Date().toISOString() },
				});
			case "case-tags":
				tagged = route.request().postDataJSON();
				return route.fulfill({ json: { tags: [tags[0].id, tags[1].id] } });
			case "case-stats":
				statsAgent = url.searchParams.get("agent");
				return route.fulfill({
					json: {
						from: at(0),
						to: at(23),
						totals: { received: 48, answered: 41, replies: 63, closed: 37 },
						firstResponse: { count: 41, median: 22, p90: 140, average: 41 },
						waiting: { new: 2, open: 3, pending: 6, oldestNew: at(7) },
						days: Array.from({ length: 8 }, (_, index) => ({
							day: `2026-01-${String(8 + index).padStart(2, "0")}`,
							received: 3 + ((index * 5) % 7),
							replies: 4 + ((index * 3) % 6),
							closed: 2 + (index % 4),
						})),
						tags: [
							{ ...tags[0], cases: 19, open: 4 },
							{ ...tags[1], cases: 8, open: 2 },
						],
						mailboxes: [
							{
								id: mailbox.id,
								address: mailbox.address,
								received: 40,
								answered: 35,
								firstResponse: 20,
							},
							{
								id: vip.id,
								address: vip.address,
								received: 8,
								answered: 6,
								firstResponse: 45,
							},
						],
						agents: [
							{
								id: "a",
								name: "Анна",
								replies: 30,
								closed: 18,
								firstReplies: 22,
							},
							{
								id: "b",
								name: "Олег",
								replies: 21,
								closed: 12,
								firstReplies: 14,
							},
						],
					},
				});
			case "thread":
				return route.fulfill({
					json: {
						before: null,
						messages: [
							{
								id: "m12",
								threadId: "t12",
								date: Date.parse(at(9)),
								labels: ["INBOX"],
								from: "Игрок 12 <player12@example.invalid>",
								to: mailbox.address,
								cc: "",
								bcc: "",
								subject: "Не пришёл вывод на карту",
								snippet: "",
								replyTo: null,
								messageId: "<m12@example.invalid>",
								text: "Здравствуйте! Вывел 200 € три дня назад, деньги так и не пришли. Логин player12.",
								html: "",
								attachments: [],
							},
						],
					},
				});
			case "settings":
				return route.fulfill({ json: { showImages: true } });
			case "player":
				return route.fulfill({ json: { contact: null } });
			case "templates":
				return route.fulfill({
					json: {
						templates: [
							{
								id: "80000000-0000-4000-8000-000000000001",
								title: "Вывод в обработке",
								subject: "",
								revision: 1,
							},
						],
						next: null,
					},
				});
			case "send":
				sent.push(route.request().postDataJSON());
				return route.fulfill({ json: { id: "sent1", threadId: "t12" } });
			default:
				return route.fallback();
		}
	});
	await page.goto("/tickets");
	const card = page.getByRole("button", { name: /Не пришёл вывод на карту/ });
	await expect(card.first()).toBeVisible();
	await expect(card.first()).toContainText("Новое письмо #12");
	await expect(card.first()).toContainText("+1");
	await expect(
		page.getByRole("button", { name: /Документы на верификацию/ }).first(),
	).toBeVisible();
	await expect(
		page
			.getByRole("navigation", { name: "Обзоры Zammad" })
			.getByRole("button", {
				name: /Письма игроков/,
			}),
	).toContainText("3");
	await page.getByRole("button", { name: "Автоматизация писем" }).click();
	const rules = page.getByRole("dialog", { name: "Автоматизация писем" });
	await expect(rules.getByText("Вывод средств")).toBeVisible();
	await page.waitForTimeout(300);
	await page.screenshot({ path: shot(info, "0-avtomatizaciya.png") });
	await page.keyboard.press("Escape");
	await expect(rules).toBeHidden();
	await page.waitForTimeout(300);
	await page.screenshot({ path: shot(info, "1-doska.png") });

	await card.first().click();
	const zoom = page.getByRole("dialog", { name: /Письмо #12/ });
	await expect(zoom.getByText("Вывел 200 € три дня назад")).toBeVisible();
	await expect(
		zoom
			.getByRole("group", { name: "Подходящие шаблоны" })
			.or(zoom.getByLabel("Подходящие шаблоны"))
			.getByRole("button", { name: "Вывод в обработке" }),
	).toBeVisible();
	await expect(zoom.getByText("Раньше писал")).toBeVisible();
	await expect(zoom.getByText("Смена пароля")).toBeVisible();
	await expect(
		zoom.getByRole("button", { name: "Сделать полным тикетом" }),
	).toBeVisible();
	await zoom.getByRole("button", { name: /Теги/ }).click();
	await page.getByRole("menuitemcheckbox", { name: "KYC" }).click();
	await expect
		.poll(() => tagged)
		.toEqual({ threadId: "t12", tags: [tags[0].id, tags[1].id] });
	await zoom.getByRole("button", { name: /Теги/ }).click();
	await page.waitForTimeout(300);
	await page.screenshot({ path: shot(info, "2-pismo.png") });

	await zoom.getByRole("button", { name: "Ответить игроку" }).click();
	await expect(
		page.getByRole("button", { name: "Шаблоны", exact: true }),
	).toBeVisible();
	await page.screenshot({ path: shot(info, "3-otvet.png") });
	await page.getByRole("button", { name: "Закрыть редактор" }).click();

	await page.goto("/productivity");
	const stats = page.getByRole("region", { name: "Тикеты из писем" });
	await expect(stats.getByText("Пришло писем")).toBeVisible();
	await expect(stats.getByText("22 мин")).toBeVisible();
	await page.screenshot({
		path: shot(info, "4-statistika.png"),
		fullPage: !isMobile,
	});

	// Every number for one person: tickets and letters alike.
	await page
		.getByRole("combobox", { name: "Сотрудник" })
		.selectOption({ label: "Анна Котова" });
	await expect(
		page.getByText("Статистика сотрудника: Анна Котова"),
	).toBeVisible();
	await expect(stats.getByText("Ответил первым")).toBeVisible();
	await expect
		.poll(() => statsAgent)
		.toBe("60000000-0000-4000-8000-000000000003");
	await page.screenshot({
		path: shot(info, "5-sotrudnik.png"),
		fullPage: !isMobile,
	});
	expect(sent).toEqual([]);
});
