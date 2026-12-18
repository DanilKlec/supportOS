import type { BrowserContext, Page, TestInfo } from "@playwright/test";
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
const quickReply = {
	id: "92000000-0000-4000-8000-000000000001",
	name: "Вывод в обработке → ждём",
	position: 0,
	templateId: "80000000-0000-4000-8000-000000000001",
	tagIds: [tags[0].id],
	statusAfter: "pending",
};
const automation = {
	settings: {
		slaMinutes: 30,
		autocloseDays: 3,
		autoassign: true,
		workingHours: {
			days: [1, 2, 3, 4, 5, 6, 7],
			from: 8,
			to: 23,
			timeZone: "Europe/Bucharest",
		},
		csat: true,
	},
	quickReplies: [quickReply],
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
/** Made in SupportOS from a letter, with the player's messages attached. */
const zammadTicketFull = {
	...zammadTicket,
	priority: 3,
	owner: null,
	escalationAt: at(14),
	articles: [
		{
			id: "1",
			from: "Анна Котова",
			sender: "agent",
			type: "note",
			internal: true,
			at: at(6),
			body: [
				"Тип: Верификация",
				"Имя клиента: Иван Игрок",
				"Логин: player77",
				"Проект: Casino EU",
				"Язык: ru",
				"Создал в SupportOS: Анна Котова",
				"Идентификатор запроса SupportOS: 7c1d6a4e-0000-4000-8000-000000000001",
				"Тема письма: Документы на верификацию",
				"Источник в SupportOS: http://127.0.0.1:4173/mail?mailboxId=1&threadId=t7",
				"Обращение игрока:",
				"— Иван Игрок · 15.01.2026, 05:40 UTC (письмо):",
				"> Здравствуйте! Отправил паспорт и выписку ещё в понедельник,",
				"> а аккаунт до сих пор не подтверждён. Вывод заблокирован.",
				"— Иван Игрок · 15.01.2026, 05:52 UTC (письмо):",
				"> Прикладываю фото ещё раз, проверьте, пожалуйста.",
				"Подробности:",
				"Документы во вложении письма, нужна проверка KYC до вечера.",
			].join("\n"),
		},
		{
			id: "2",
			from: "Олег",
			sender: "agent",
			type: "note",
			internal: true,
			at: at(7),
			body: "@Анна Котова паспорт читается плохо, проверю выписку.",
			files: [
				{ id: 9, name: "passport.jpg", size: 120_000, type: "text/plain" },
			],
		},
	],
};
const zammadHistory = [
	{
		at: at(6.5),
		actor: "Олег",
		via: null,
		changes: [{ field: "group", from: "Support", to: "VIP" }],
	},
];

/** The APIs behind the tickets page with players' letters. */
async function mockApis(
	context: BrowserContext,
	page: Page,
	failSendOnce = false,
	longHistory = false,
) {
	const sent: unknown[] = [];
	const stateChanges: unknown[] = [];
	const resolved: { id: string; summary: string }[] = [];
	let tagged: unknown;
	let statsAgent: string | null = null;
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
					agents: ["Анна Котова", "Олег"],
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
		const current = () =>
			resolved.length
				? {
						...zammadTicketFull,
						state: "closed",
						stateType: "closed",
						articles: [
							...zammadTicketFull.articles,
							{
								id: "3",
								from: "Анна Котова",
								sender: "agent",
								type: "note",
								internal: true,
								at: at(11),
								body: `Итог для игрока:\n${resolved[0].summary}`,
							},
						],
					}
				: zammadTicketFull;
		if (action === "ticket")
			return route.fulfill({ json: { ticket: current() } });
		if (action === "history")
			return route.fulfill({ json: { history: zammadHistory } });
		if (action === "player")
			return route.fulfill({
				json: {
					tickets: [
						{
							id: "36034",
							number: "36034",
							title: "Документы на верификацию",
							state: "open",
						},
					],
				},
			});
		if (action === "notices")
			return route.fulfill({ json: { ready: true, cursor: 0, notices: [] } });
		if (action === "attachment")
			return route.fulfill({ body: "file", contentType: "text/plain" });
		if (action === "resolve") {
			resolved.push(route.request().postDataJSON());
			return route.fulfill({ json: { ticket: current() } });
		}
		if (action === "macros") return route.fulfill({ json: { macros: [] } });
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
						quickReplies: [quickReply],
						people: { users: {}, teams: {} },
						next: null,
						counts: { new: 2, open: 2, pending: 1 },
						mailboxes: [mailbox, vip],
					},
				});
			case "case-automation":
				return route.fulfill({ json: automation });
			case "case-drafting":
				return route.fulfill({
					json: { writers: [{ id: "u2", name: "Олег" }] },
				});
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
						sla: {
							minutes: 30,
							met: 36,
							breached: 5,
							teams: [
								{ id: "kyc", name: "KYC", met: 10, breached: 3 },
								{ id: "support", name: "Support", met: 26, breached: 2 },
							],
						},
						ratings: { good: 17, bad: 2 },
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
								slaBreached: 3,
								rated: { good: 11, bad: 1 },
							},
							{
								id: "b",
								name: "Олег",
								replies: 21,
								closed: 12,
								firstReplies: 14,
								slaBreached: 2,
								rated: { good: 6, bad: 1 },
							},
						],
					},
				});
			case "thread": {
				const message = {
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
				};
				return route.fulfill({
					json: {
						before: null,
						messages:
							longHistory && url.searchParams.get("id") === "t12"
								? Array.from({ length: 24 }, (_, i) => ({
										...message,
										id: `long-${i}`,
										text: `Длинная переписка: письмо ${i}.`,
										date: message.date + i * 60000,
									}))
								: [message],
					},
				});
			}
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
				if (failSendOnce && sent.length === 1)
					return route.fulfill({
						status: 503,
						json: { error: "Тестовый сбой отправки" },
					});
				return route.fulfill({ json: { id: "sent1", threadId: "t12" } });
			case "thread-state":
				stateChanges.push(route.request().postDataJSON());
				return route.fulfill({
					json: {
						state: { status: route.request().postDataJSON().status ?? "open" },
					},
				});
			default:
				return route.fallback();
		}
	});
	return {
		sent,
		stateChanges,
		resolved,
		tagged: () => tagged,
		statsAgent: () => statsAgent,
	};
}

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
	const api = await mockApis(context, page);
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

	// Several letters at once from the list.
	await page.getByRole("tab", { name: "Список" }).click();
	await page.getByRole("checkbox", { name: "Выбрать все письма" }).check();
	const bulk = page.getByRole("toolbar", {
		name: "Действия с выбранными письмами",
	});
	await expect(bulk).toContainText("Выбрано писем: 4");
	await page.waitForTimeout(200);
	await page.screenshot({ path: shot(info, "1b-spisok.png") });
	await bulk.getByRole("button", { name: "Снять выбор" }).click();
	await expect(bulk).toBeHidden();
	await page.getByRole("tab", { name: "Доска" }).click();

	await card.first().click();
	const zoom = page.getByRole("region", { name: /Письмо #12/ });
	await expect(zoom.getByText("Вывел 200 € три дня назад")).toBeVisible();
	await expect(
		zoom
			.getByRole("group", { name: "Подходящие шаблоны" })
			.or(zoom.getByLabel("Подходящие шаблоны"))
			.getByRole("button", { name: "Вывод в обработке" }),
	).toBeVisible();
	if (isMobile)
		await zoom.getByRole("button", { name: "Игрок и детали" }).click();
	await expect(zoom.getByText("Раньше писал")).toBeVisible();
	await expect(zoom.getByText("Сейчас отвечает: Олег")).toBeVisible();
	await expect(
		zoom
			.getByRole("group", { name: "Быстрые ответы" })
			.getByRole("button", { name: "Вывод в обработке → ждём" }),
	).toBeVisible();
	await expect(zoom.getByText("Смена пароля")).toBeVisible();
	await expect(
		zoom.getByRole("button", { name: "Сделать полным тикетом" }),
	).toBeVisible();
	await zoom.getByRole("button", { name: /Теги/ }).click();
	await page.getByRole("button", { name: "KYC", exact: true }).click();
	await expect
		.poll(() => api.tagged())
		.toEqual({
			threadId: "t12",
			tags: [tags[0].id, tags[1].id],
			expected: [tags[0].id],
		});
	await zoom.getByRole("button", { name: /Теги/ }).click();
	await page.waitForTimeout(300);
	await page.screenshot({ path: shot(info, "2-pismo.png") });

	await zoom.getByRole("button", { name: "Ответить игроку · Почта" }).click();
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
		.poll(() => api.statsAgent())
		.toBe("60000000-0000-4000-8000-000000000003");
	await page.screenshot({
		path: shot(info, "5-sotrudnik.png"),
		fullPage: !isMobile,
	});
	expect(api.sent).toEqual([]);
});

const english: Record<string, string> = {
	"Не пришёл вывод на карту": "Withdrawal to card not received",
	"Верификация аккаунта": "Account verification",
	"Бонус за депозит": "Deposit bonus",
	"Документы на верификацию": "Documents for verification",
	"Вывод так и не пришёл": "The withdrawal never arrived",
	"Здравствуйте! Вывел 200 € три дня назад, деньги так и не пришли. Логин player12.":
		"Hello! I withdrew €200 three days ago and the money never arrived. Login player12.",
};

test("a letter shows as the player wrote it and is translated on request", async ({
	context,
	page,
}, info) => {
	await context.addInitScript(() => {
		for (const [key, value] of Object.entries({
			"supportos-theme-mode": "dark",
			"supportos-palette:v2": "glass",
			"supportos-ui-locale": "en",
		}))
			localStorage.setItem(key, value);
	});
	await mockApis(context, page);
	const asked: string[] = [];
	// The translator (Lingva by default) answers from a small dictionary.
	await context.route("https://lingva.ml/api/v1/**", (route) => {
		const text = decodeURIComponent(
			new URL(route.request().url()).pathname.split("/").at(-1) ?? "",
		);
		asked.push(text);
		return route.fulfill({
			json: { translation: english[text] ?? `[en] ${text}` },
			headers: { "Access-Control-Allow-Origin": "*" },
		});
	});
	await page.goto("/tickets");
	const card = page.getByRole("button", {
		name: /Withdrawal to card not received/,
	});
	await expect(card.first()).toBeVisible();
	await expect(
		page.getByRole("button", { name: /Documents for verification/ }).first(),
	).toBeVisible();
	await page.waitForTimeout(300);
	await page.screenshot({ path: shot(info, "en-1-board.png") });

	await card.first().click();
	const zoom = page.getByRole("region", {
		name: /Withdrawal to card not received/,
	});
	// The letter opens as the player wrote it; nothing is translated yet.
	await expect(
		zoom.getByText("Вывел 200 € три дня назад", { exact: false }),
	).toBeVisible();
	await expect(
		zoom.getByRole("button", { name: "Original" }).first(),
	).toHaveAttribute("aria-pressed", "true");
	// Russian text offers English only.
	await expect(zoom.getByRole("button", { name: "To Russian" })).toHaveCount(0);
	await page.waitForTimeout(300);
	await page.screenshot({ path: shot(info, "en-2-letter.png") });
	await zoom.getByRole("button", { name: "To English" }).first().click();
	await expect(
		zoom.getByText("I withdrew €200 three days ago", { exact: false }),
	).toBeVisible();
	await expect(
		zoom.getByRole("button", { name: "To English" }).first(),
	).toHaveAttribute("aria-pressed", "true");
	await page.waitForTimeout(300);
	await page.screenshot({ path: shot(info, "en-3-translated.png") });
	await zoom.getByRole("button", { name: "Original" }).first().click();
	await expect(
		zoom.getByText("Вывел 200 € три дня назад", { exact: false }),
	).toBeVisible();
	expect(asked).toContain("Не пришёл вывод на карту");
});

test("a ticket shows the player's own messages, and a new ticket lets the agent pick them", async ({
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
	const api = await mockApis(context, page);
	await page.route("**/api/tickets?**", (route) => {
		const action = new URL(route.request().url()).searchParams.get("action");
		if (action === "meta")
			return route.fulfill({
				json: {
					types: [],
					macros: [],
					catalogStored: true,
					myTeams: [],
					admin: false,
					waiting: 0,
					overdue: 0,
					teams: [{ id: "kyc", name: "KYC" }],
				},
			});
		if (action === "team") return route.fulfill({ json: { members: [] } });
		return route.fulfill({ json: {} });
	});
	await page.goto("/tickets");
	await page
		.getByRole("button", { name: /Документы на верификацию/ })
		.first()
		.click();
	const zoom = page.getByRole("region", { name: /#36034/ });
	const request = zoom.getByRole("article", { name: "Запрос" });
	await expect(
		request.getByText("Отправил паспорт и выписку", { exact: false }),
	).toBeVisible();
	await expect(request.getByText("player77")).toBeVisible();
	// The request id is bookkeeping and stays hidden.
	await expect(zoom.getByText("7c1d6a4e", { exact: false })).toHaveCount(0);
	// The ticket's fields are edited in the summary, not repeated beside it.
	await expect(
		zoom.getByLabel("Коротко о тикете").getByLabel("Приоритет"),
	).toHaveValue("3");
	await expect(zoom.getByText("сегодня, 05:40")).toBeVisible();
	// Changes sit between the messages, the player's other tickets beside them.
	await zoom.locator(".zammad-thread-changes summary").first().click();
	await expect(zoom.getByText("Команда: Support → VIP")).toBeVisible();
	await expect(zoom.getByRole("button", { name: "Взять себе" })).toBeVisible();
	await expect(
		zoom.getByRole("button", { name: /passport\.jpg/ }),
	).toBeVisible();
	await page.waitForTimeout(300);
	await page.screenshot({ path: shot(info, "6-tiket.png") });

	// @ offers colleagues.
	await zoom.getByLabel("Текст сообщения").fill("@Ол");
	await expect(zoom.getByRole("button", { name: "@Олег" })).toBeVisible();
	await zoom.getByRole("button", { name: "@Олег" }).click();
	await expect(zoom.getByLabel("Текст сообщения")).toHaveValue("@Олег ");
	await zoom.getByLabel("Текст сообщения").fill("");

	// Solved: the result for the player, and on to the next one.
	if (info.project.name === "mobile")
		await zoom.getByRole("button", { name: "Ещё", exact: true }).click();
	await zoom.getByRole("button", { name: "Решено" }).click();
	await zoom
		.getByPlaceholder("Что сделали и что сказать игроку")
		.fill("Документы проверены, аккаунт подтверждён. Вывод разблокирован.");
	await page.waitForTimeout(200);
	await page.screenshot({ path: shot(info, "6b-resheno.png") });
	await zoom.getByRole("button", { name: "Закрыть тикет" }).click();
	await expect.poll(() => api.resolved.length).toBe(1);
	await expect(zoom).toBeHidden();
	// A ticket solved just now stays in sight in the board's last column.
	await expect(
		page
			.getByRole("region", { name: "Закрыт" })
			.getByText("Документы на верификацию"),
	).toBeVisible();
	await page
		.getByRole("navigation", { name: "Обзоры Zammad" })
		.getByRole("button", { name: /Все тикеты/ })
		.click();
	await page
		.getByRole("button", { name: /Документы на верификацию/ })
		.first()
		.click();
	await expect(page.getByRole("region", { name: "Тикет решён" })).toContainText(
		"Вывод разблокирован",
	);
	await page.waitForTimeout(300);
	await page.screenshot({ path: shot(info, "6c-itog.png") });
	await page.getByRole("button", { name: "Назад к очереди" }).click();

	await page
		.getByRole("button", { name: /Не пришёл вывод на карту/ })
		.first()
		.click();
	const letter = page.getByRole("region", { name: /Письмо #12/ });
	await expect(letter.getByText("Вывел 200 € три дня назад")).toBeVisible();
	if (info.project.name === "mobile")
		await letter.getByRole("button", { name: "Игрок и детали" }).click();
	await letter.getByRole("button", { name: "Сделать полным тикетом" }).click();
	const picker = page.getByRole("group", { name: /Сообщения игрока в тикете/ });
	await expect(picker.getByRole("checkbox")).toBeChecked();
	await expect(picker).toContainText("Вывел 200 € три дня назад");
	// The type follows the player's words, the player's open ticket is offered first.
	await expect(page.getByText("Подобран по тексту игрока")).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Добавить в #36034" }),
	).toBeVisible();
	await page.waitForTimeout(300);
	await page.screenshot({ path: shot(info, "7-novyj-tiket.png") });
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");
	// Opened tickets and letters stay in work as tabs.
	await expect(
		page
			.getByRole("navigation", { name: "В работе" })
			.locator(".zammad-work-open"),
	).toHaveCount(2);
	await page.waitForTimeout(300);
	await page.screenshot({ path: shot(info, "8-v-rabote.png") });
});

test("mail reply is restored between work tabs and a failed send does not move or change status", async ({
	context,
	page,
}) => {
	const api = await mockApis(context, page, true);
	await page.goto("/tickets");
	await page
		.getByRole("button", { name: /Документы на верификацию/ })
		.first()
		.click();
	await page.getByRole("button", { name: "Назад к очереди" }).click();
	await page
		.getByRole("main", { name: "Все открытые" })
		.getByRole("button", { name: /Не пришёл вывод на карту/ })
		.first()
		.click();
	await page.getByRole("button", { name: "Ответить игроку · Почта" }).click();
	const body = page.getByRole("textbox", { name: "Сообщение", exact: true });
	await body.fill("Тест: проверяем перевод.");
	await page
		.locator(".zammad-work-open")
		.filter({ hasText: /Документы на верификацию/ })
		.click();
	await page
		.locator(".zammad-work-open")
		.filter({ hasText: /Не пришёл вывод на карту/ })
		.click();
	await expect(body).toHaveValue("Тест: проверяем перевод.");
	await page
		.getByRole("combobox", { name: "После ответа" })
		.selectOption("send-wait");
	const send = page.getByRole("button", {
		name: "Отправить и ждать игрока",
		exact: true,
	});
	await send.click();
	await expect(
		page.getByText("Тестовый сбой отправки", { exact: true }).first(),
	).toBeVisible();
	await expect(page).toHaveURL(/tickets\/mail/);
	await expect(body).toHaveValue("Тест: проверяем перевод.");
	expect(api.stateChanges).toHaveLength(0);
	await send.click();
	await expect
		.poll(() => api.stateChanges)
		.toMatchObject([{ id: "t12", status: "pending" }]);
	await expect(body).toHaveCount(0);
});

test("send and close updates the ticket only after the player email succeeds", async ({
	context,
	page,
}) => {
	const api = await mockApis(context, page, true);
	await page.goto("/tickets");
	await page
		.getByRole("button", { name: /Не пришёл вывод на карту/ })
		.first()
		.click();
	await page.getByRole("button", { name: "Ответить игроку · Почта" }).click();
	const editor = page.getByRole("textbox", { name: "Сообщение", exact: true });
	await editor.fill("Вопрос решён. Проверьте, пожалуйста.");
	await page
		.getByRole("combobox", { name: "После ответа" })
		.selectOption("send-close");
	const close = page.getByRole("button", {
		name: "Отправить и закрыть",
		exact: true,
	});
	await close.click();
	await expect(
		page.getByText("Тестовый сбой отправки", { exact: true }).first(),
	).toBeVisible();
	expect(api.stateChanges).toEqual([]);
	await expect(editor).toHaveValue("Вопрос решён. Проверьте, пожалуйста.");
	await close.click();
	await expect
		.poll(() => api.stateChanges)
		.toEqual([{ id: "t12", status: "closed" }]);
	await expect(editor).toHaveCount(0);
	await expect(
		page.getByRole("group", { name: "Следующий шаг" }),
	).toContainText("Письмо закрыто");
});

test("mail history returns to the same reading position after switching work tabs", async ({
	context,
	page,
}) => {
	await mockApis(context, page, false, true);
	await page.goto("/tickets");
	await page
		.getByRole("button", { name: /Документы на верификацию/ })
		.first()
		.click();
	await page.getByRole("button", { name: "Назад к очереди" }).click();
	await page
		.getByRole("button", { name: /Не пришёл вывод на карту/ })
		.first()
		.click();
	const scroller = page.locator(".mail-ticket-zoom .ticket-workspace-scroll");
	await expect(
		scroller.getByText("Длинная переписка: письмо 23.", { exact: true }),
	).toBeAttached();
	const offset = await scroller.evaluate((el) => {
		el.scrollTop = 970;
		return el.scrollTop;
	});
	expect(offset).toBeGreaterThan(300);
	await page.waitForTimeout(100);
	await page
		.locator(".zammad-work-open")
		.filter({ hasText: /Документы на верификацию/ })
		.click();
	await expect(
		page.getByRole("heading", { name: /Документы на верификацию/ }),
	).toBeVisible();
	await page
		.locator(".zammad-work-open")
		.filter({ hasText: /Не пришёл вывод на карту/ })
		.click();
	await expect
		.poll(async () =>
			Math.abs((await scroller.evaluate((el) => el.scrollTop)) - offset),
		)
		.toBeLessThan(20);
});

test("a lead can create and apply a mail tag, then find the ticket by that tag", async ({
	context,
	page,
	isMobile,
}) => {
	await mockApis(context, page);
	const name = "Проверка вывода EUR";
	const tag = { id: "88000000-0000-4000-8000-000000000001", name, color: 1 };
	let created = false;
	let applied = false;
	await context.route("**/api/mail?**", async (route) => {
		const params = new URL(route.request().url()).searchParams;
		const action = params.get("action");
		if (action === "case-tag-list")
			return route.fulfill({
				json: { tags: created ? [tag] : [], canManage: true },
			});
		if (action === "case-tag-save") {
			expect(route.request().postDataJSON()).toMatchObject({ name });
			created = true;
			return route.fulfill({ json: tag });
		}
		if (action === "case-tags") {
			const { tags: incoming } = route.request().postDataJSON();
			applied = incoming.includes(tag.id);
			return route.fulfill({ json: { tags: incoming } });
		}
		if (action === "cases" && params.has("tag")) {
			expect(params.get("tag")).toBe(tag.id);
			return route.fulfill({
				json: {
					cases: applied ? [{ ...cases[0], tags: [tag.id] }] : [],
					next: null,
				},
			});
		}
		return route.fallback();
	});
	await page.goto("/tickets");
	await page
		.getByRole("button", { name: /Не пришёл вывод на карту/ })
		.first()
		.click();
	if (isMobile)
		await page.getByRole("button", { name: "Игрок и детали" }).click();
	const section = page.locator(".mail-ticket-tags");
	await section
		.getByRole("button", { name: "Добавить тег", exact: true })
		.click();
	await section.getByRole("textbox", { name: "Найти тег" }).fill(name);
	await section
		.getByRole("button", { name: `Создать и добавить «${name}»` })
		.click();
	await expect(
		section.getByRole("button", { name: `Убрать тег ${name}` }),
	).toBeVisible();
	await expect.poll(() => applied).toBe(true);
	await page.goto("/tickets");
	await page
		.getByRole("combobox", { name: "Фильтр по тегу" })
		.selectOption({ label: name });
	await expect(
		page.getByRole("button", { name: /Не пришёл вывод на карту/ }).first(),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: /Документы на верификацию/ }),
	).toHaveCount(0);
});
