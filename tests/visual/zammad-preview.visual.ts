import { expect, test } from "./fixture";

// Zammad integration preview in the main dark glass look.
test.use({ seedAppearance: false });
async function setup(context: import("@playwright/test").BrowserContext) {
	await context.addInitScript(() => {
		for (const [key, value] of Object.entries({
			"supportos-theme-mode": "dark",
			"supportos-palette:v2": "glass",
			"supportos-density": "comfortable",
			"supportos-radius": "balanced",
			"supportos-font-scale": "normal",
		}))
			localStorage.setItem(key, value);
	});
	await context.route("**/api/tickets?**", (route) =>
		route.fulfill({
			json: {
				types: [],
				statuses: {},
				priorities: {},
				myTeams: [],
				admin: true,
				waiting: 0,
				overdue: 0,
				macros: [],
				catalogStored: true,
				teams: [
					{ id: "finance", name: "Финансы" },
					{ id: "vip", name: "VIP-команда" },
					{ id: "kyc", name: "KYC" },
					{ id: "risk", name: "Risk" },
				],
			},
		}),
	);
}

test("zammad preview: board, list, ticket and new ticket", async ({
	context,
	page,
}, info) => {
	await setup(context);
	await page.route("**/api/zammad?**", (route) =>
		route.fulfill({ json: { connected: false } }),
	);
	const name = info.project.name;
	await page.goto("/zammad");
	const main = page.getByRole("main", { name: "Все открытые" });
	await expect(main.getByText("#31057")).toBeVisible();
	await expect(
		main.getByRole("region", { name: "До напоминания" }),
	).toBeVisible();
	await expect(
		main.getByRole("region", { name: "До автозакрытия" }),
	).toBeVisible();
	await page.screenshot({ path: info.outputPath(`01-board-${name}.png`) });
	await page.getByRole("tab", { name: "Список" }).click();
	await expect(page.locator(".zammad-table")).toBeVisible();
	await page.waitForTimeout(400);
	await page.screenshot({ path: info.outputPath(`02-list-${name}.png`) });
	await page.getByRole("button", { name: /Вывод на карту висит/ }).click();
	const zoom = page.getByRole("dialog", { name: /#31057/ });
	await expect(zoom.getByText("Игрок в SupportOS")).toBeVisible();
	await page.waitForTimeout(700);
	await page.screenshot({ path: info.outputPath(`03-ticket-${name}.png`) });
	// Tickets are an internal chat: no "internal note" labels or tabs.
	await expect(zoom.getByText(/внутренняя заметка/i)).toHaveCount(0);
	await expect(
		zoom.getByText("Внутреннее сообщение. Игрок его не увидит."),
	).toBeVisible();
	await expect(
		zoom.getByRole("button", { name: "Написать игроку", exact: true }),
	).toBeVisible();
	await zoom
		.getByLabel("Текст сообщения")
		.fill("Шлюз подтвердил возврат, деньги вернутся на баланс сегодня.");
	await zoom
		.getByRole("button", { name: "Отправить команде", exact: true })
		.click();
	await expect(
		zoom.getByText("Шлюз подтвердил возврат", { exact: false }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	if (name === "mobile") return;
	await page.getByRole("tab", { name: "Доска" }).click();
	await page.getByRole("button", { name: /Эскалированные/ }).click();
	await expect(
		page.getByRole("main", { name: "Эскалированные" }),
	).toBeVisible();
	await page.waitForTimeout(400);
	await page.screenshot({ path: info.outputPath(`04-escalated-${name}.png`) });
	await page.getByRole("button", { name: /Все открытые/ }).click();
	// Moving a card to another column changes the ticket's state.
	await page
		.getByRole("button", { name: /#31058/ })
		.dragTo(page.getByRole("region", { name: "Открыт" }));
	await expect(
		page.getByRole("region", { name: "Открыт" }).getByText("#31058"),
	).toBeVisible();
	await page.getByRole("button", { name: "Новый тикет" }).click();
	await page.waitForTimeout(700);
	await page.screenshot({ path: info.outputPath(`05-new-ticket-${name}.png`) });
});

test("zammad: admin settings", async ({ context, page }, info) => {
	await setup(context);
	await page.route("**/api/zammad?**", (route) => {
		const action = new URL(route.request().url()).searchParams.get("action");
		if (action !== "admin")
			return route.fulfill({ json: { connected: false } });
		return route.fulfill({
			json: {
				connected: true,
				baseUrl: "https://reftg.zammad.com",
				hasToken: true,
				hasSecret: true,
				syncEnabled: true,
				lastSyncAt: new Date(Date.now() - 3 * 60_000).toISOString(),
				lastError: null,
				webhookUrl: "https://support-os.vercel.app/api/zammad/webhook",
				groups: [
					{ id: 1, name: "Users", active: true, team_id: "tech" },
					{ id: 2, name: "Финансы", active: true, team_id: "finance" },
					{ id: 3, name: "VIP", active: true, team_id: "vip" },
					{ id: 4, name: "Архив", active: false, team_id: null },
				],
				teams: [
					{ id: "finance", name: "Финансы" },
					{ id: "vip", name: "VIP-команда" },
					{ id: "kyc", name: "KYC" },
					{ id: "tech", name: "Тех. отдел" },
				],
				agents: [
					{
						id: 3,
						name: "Мария Белова",
						email: "maria@corp.test",
						linked: true,
					},
					{
						id: 4,
						name: "Айдар Нуриев",
						email: "aidar@corp.test",
						linked: false,
					},
				],
				deliveries: [
					{
						id: "d3",
						trigger_name: "SupportOS",
						ticket_id: 31057,
						ok: true,
						note: "",
						received_at: new Date(Date.now() - 2 * 60_000).toISOString(),
					},
					{
						id: "d2",
						trigger_name: "SupportOS",
						ticket_id: 31058,
						ok: true,
						note: "",
						received_at: new Date(Date.now() - 9 * 60_000).toISOString(),
					},
					{
						id: "d1",
						trigger_name: "SupportOS",
						ticket_id: 31041,
						ok: false,
						note: "Zammad не отвечает. Проверьте адрес и попробуйте позже.",
						received_at: new Date(Date.now() - 40 * 60_000).toISOString(),
					},
				],
			},
		});
	});
	await page.goto("/admin#zammad");
	await expect(
		page.getByRole("combobox", { name: "Команда для группы Финансы" }),
	).toHaveValue("finance");
	await page.screenshot({
		path: info.outputPath(`06-settings-${info.project.name}.png`),
	});
	await page
		.getByRole("region", { name: "Вебхук" })
		.evaluate((node) => node.scrollIntoView({ block: "end" }));
	await page.screenshot({
		path: info.outputPath(`07-settings-webhook-${info.project.name}.png`),
	});
});

function figures(seed: number) {
	return {
		created: 40 + seed,
		closed: 36 + seed,
		replies: 120 + seed * 3,
		notes: 18 + seed,
		touched: 44 + seed,
		firstResponses: 38 + seed,
		frtMedianMin: 14 + seed,
		resolutionMedianMin: 260 + seed * 10,
		slaBreaches: 3 + (seed % 3),
		reopened: 2,
		openNow: 9 + seed,
	};
}

const statsFixture = (() => {
	const people = [
		["Анна Котова", "finance"],
		["Игорь Лебедев", "vip"],
		["Мария Соколова", "kyc"],
		["Олег Петров", "risk"],
		["Дмитрий Орлов", "finance"],
	];
	const end = Date.UTC(2026, 11, 7);
	return {
		connected: true,
		lastSyncAt: "2026-12-07T21:30:00Z",
		from: "2026-11-30T00:00:00Z",
		to: "2026-12-07T21:30:00Z",
		totals: { ...figures(60), unassignedOpen: 4 },
		before: figures(48),
		agents: people.map(([name], i) => ({
			id: i + 2,
			name,
			email: `agent${i}@example.test`,
			userId: null,
			...figures(10 - i * 2),
			before: figures(8 - i),
		})),
		teams: [
			["finance", "Финансы"],
			["vip", "VIP-команда"],
			["kyc", "KYC"],
			["risk", "Risk"],
		].map(([id, name], i) => ({
			id,
			name,
			...figures(20 - i * 4),
			before: figures(16 - i * 3),
		})),
		team: null,
		teamList: [
			{ id: "finance", name: "Финансы" },
			{ id: "kyc", name: "KYC" },
			{ id: "risk", name: "Risk" },
			{ id: "vip", name: "VIP-команда" },
		],
		daily: Array.from({ length: 7 }, (_, i) => ({
			date: new Date(end - (6 - i) * 86400000).toISOString().slice(0, 10),
			created: [14, 17, 12, 19, 22, 9, 11][i],
			closed: [12, 15, 14, 16, 20, 10, 9][i],
			replies: [40, 52, 38, 61, 70, 22, 30][i],
		})),
		heatmap: Array.from({ length: 7 }, (_, d) =>
			Array.from({ length: 24 }, (_, h) =>
				h < 8 || h > 21 ? (h + d) % 3 : 4 + ((h * 7 + d * 5) % 11),
			),
		),
	};
})();

test("zammad: team productivity", async ({ context, page }, info) => {
	await setup(context);
	await page.route("**/api/accounts?action=me", (route) =>
		route.fulfill({
			json: {
				access: {
					userId: "visual-user",
					status: "active",
					roles: [{ id: "admin", name: "Администратор" }],
					permissions: ["work", "tickets.use", "tickets.manage", "team.stats"],
				},
			},
		}),
	);
	await page.route("**/api/zammad?**", (route) =>
		route.fulfill({
			json:
				new URL(route.request().url()).searchParams.get("action") === "stats"
					? statsFixture
					: { connected: true },
		}),
	);
	await page.goto("/productivity");
	await expect(page.getByText("Анна Котова").first()).toBeVisible();
	await page.waitForTimeout(500);
	await page.screenshot({
		path: info.outputPath(`06-productivity-${info.project.name}.png`),
		fullPage: true,
	});
});

test("agents can add a tag, reuse it from the picker, find tickets by tag, and remove it", async ({
	context,
	page,
}) => {
	await setup(context);
	await page.route("**/api/zammad?**", (route) =>
		route.fulfill({ json: { connected: false } }),
	);
	await page.goto("/zammad");
	await page.getByRole("button", { name: /^#31057/ }).click();
	const first = page.getByRole("dialog", { name: /#31057/ });
	const edit = first.getByRole("region", { name: "Теги", exact: true });
	const name = "отдел расчётов";
	const trigger = edit.getByRole("button", { name: /^(Теги|Добавить тег)$/ });
	await trigger.click();
	await edit.getByRole("textbox", { name: "Найти тег" }).fill("Отдел расчётов");
	await edit
		.getByRole("button", { name: "Создать и добавить «Отдел расчётов»" })
		.click();
	await expect(
		edit.getByRole("button", { name: `Убрать тег ${name}` }),
	).toBeVisible();
	await edit.getByRole("textbox", { name: "Найти тег" }).press("Escape");
	await page.keyboard.press("Escape");
	await expect(first).toBeHidden();

	const filter = page.getByRole("combobox", { name: "Фильтр по тегу" });
	await filter.selectOption({ label: name });
	await expect(
		page.getByRole("main").getByRole("button", { name: /^#31057/ }),
	).toBeVisible();
	await expect(
		page.getByRole("main").getByRole("button", { name: /^#31058/ }),
	).toHaveCount(0);
	await filter.selectOption("");
	await page.getByRole("button", { name: /^#31058/ }).click();
	const second = page.getByRole("dialog", { name: /#31058/ });
	const tags = second.getByRole("region", { name: "Теги", exact: true });
	await tags.getByRole("button", { name: /^(Теги|Добавить тег)$/ }).click();
	await tags.getByRole("textbox", { name: "Найти тег" }).fill("РАСЧЁТОВ");
	await tags.getByRole("button", { name, exact: true }).click();
	const remove = tags.getByRole("button", { name: `Убрать тег ${name}` });
	await expect(remove).toBeVisible();
	await remove.click();
	await expect(remove).toHaveCount(0);
});
