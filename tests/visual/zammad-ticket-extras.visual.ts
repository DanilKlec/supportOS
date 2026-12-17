import { expect, test } from "./fixture";

// A live Zammad ticket: macros with a search box, history without Zammad's
// bookkeeping, and the tag that remembers a hand-over stays out of sight.
test.use({ seedAppearance: false });

const ticket = {
	id: "36034",
	number: "36034",
	title: "Документы на верификацию",
	state: "open",
	stateType: "open",
	priority: 2,
	group: "Sport",
	owner: null,
	customer: { name: "Иван Игрок", email: "player@example.com" },
	channel: "email",
	tags: ["спорт-чек", "из-kyc"],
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
			body: "Здравствуйте, помогите пожалуйста.",
			at: "2026-12-14T10:00:00Z",
		},
		{
			id: "2",
			from: "Анна Котова",
			sender: "agent",
			type: "note",
			internal: true,
			body: "У игрока есть спортивные ставки, нужна проверка Sport.",
			at: "2026-12-14T10:06:00Z",
		},
	],
};

const macros = [
	"Бездеп: на рассмотрение Shift",
	"Бездеп: на рассмотрение VIP",
	"Передать в KYC",
	"Передать в Risk",
	"Передать в Shift",
	"Передать в Support",
	"Передать в VIP",
	"Передать инфо партнёрам и закрыть",
].map((name, index) => ({ id: String(index + 1), name }));

const history = [
	{
		at: "2026-12-14T10:06:00Z",
		actor: "Анна Котова",
		via: { kind: "macro", name: "Спорт чек" },
		changes: [
			{ field: "tag", to: "спорт-чек" },
			{ field: "group", from: "KYC", to: "Sport" },
			{ field: "owner", from: "Анна Котова", to: "" },
		],
	},
	{
		at: "2026-12-14T10:01:00Z",
		actor: "Анна Котова",
		via: null,
		changes: [
			{ field: "state", from: "new", to: "open" },
			{ field: "owner", from: "", to: "Анна Котова" },
		],
	},
	{
		at: "2026-12-14T10:00:00Z",
		actor: "Иван Игрок",
		via: { kind: "filter", name: "KYC: письма на support+kyc@" },
		changes: [{ field: "created" }, { field: "group", from: "", to: "KYC" }],
	},
];

test("zammad ticket: macros search and clean history", async ({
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
	const applied: string[] = [];
	await page.route("**/api/zammad?**", async (route) => {
		const url = new URL(route.request().url());
		const action = url.searchParams.get("action");
		if (action === "meta")
			return route.fulfill({
				json: {
					connected: true,
					baseUrl: "https://zammad.example.com",
					lastSyncAt: null,
					lastError: null,
					me: "Анна Котова",
					groups: ["Support", "KYC", "Sport", "Shift", "VIP"],
					groupLabels: {},
					agents: ["Анна Котова"],
					groupAgents: {},
					states: [
						{ name: "new", type: "new" },
						{ name: "open", type: "open" },
						{ name: "closed", type: "closed" },
					],
				},
			});
		if (action === "list")
			return route.fulfill({
				json: { tickets: [{ ...ticket, articles: [] }], lastSyncAt: null },
			});
		if (action === "ticket") return route.fulfill({ json: { ticket } });
		if (action === "macros") return route.fulfill({ json: { macros } });
		if (action === "history") return route.fulfill({ json: { history } });
		if (action === "macro") {
			applied.push(route.request().postDataJSON().macro);
			return route.fulfill({ json: { ticket: { ...ticket, group: "Shift" } } });
		}
		return route.fulfill({ json: {} });
	});
	const name = info.project.name;
	await page.goto("/tickets");
	await page
		.getByRole("button", { name: /Документы на верификацию/ })
		.first()
		.click();
	const zoom = page.getByRole("region", { name: /#36034/ });
	if (name === "mobile")
		await zoom.getByRole("button", { name: "Игрок и детали" }).click();
	const picker = zoom.getByRole("region", { name: "Макросы" });
	await picker.getByRole("button", { name: /Все макросы/ }).click();
	await expect(picker.getByText("Передать в Risk")).toBeVisible();
	// The hand-over tag is bookkeeping, the agent does not see it.
	await expect(zoom.getByRole("button", { name: "спорт-чек" })).toBeVisible();
	await expect(zoom.getByText("из-kyc")).toHaveCount(0);
	await picker.getByRole("searchbox", { name: "Найти макрос" }).fill("бездеп");
	await expect(picker.getByRole("button")).toHaveCount(2);
	await page.waitForTimeout(300);
	await page.screenshot({ path: info.outputPath(`01-macros-${name}.png`) });
	await picker
		.getByRole("button", { name: "Бездеп: на рассмотрение Shift" })
		.click();
	await expect.poll(() => applied).toEqual(["1"]);
	// Changes sit in the conversation, between the messages.
	await zoom
		.locator(".zammad-thread-changes details")
		.filter({ hasText: "макрос «Спорт чек»" })
		.locator("summary")
		.click();
	const change = zoom.getByText("макрос «Спорт чек»", { exact: false });
	await expect(change).toBeVisible();
	await expect(change).toContainText("Команда: KYC → Sport");
	await expect(change).toContainText("Ответственный: Анна Котова → не задано");
	await page.waitForTimeout(300);
	await page.screenshot({ path: info.outputPath(`02-history-${name}.png`) });
});

test("zammad new ticket: the team's macros as quick requests", async ({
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
	const created: Record<string, unknown>[] = [];
	const asked: string[] = [];
	const perGroup: Record<string, string[]> = {
		Support: [
			"Бездеп: на рассмотрение Shift",
			"Бездеп: на рассмотрение VIP",
			"Передать в Risk",
		],
		KYC: ["Спорт чек", "Передать в Support"],
	};
	await page.route("**/api/zammad?**", async (route) => {
		const url = new URL(route.request().url());
		const action = url.searchParams.get("action");
		if (action === "meta")
			return route.fulfill({
				json: {
					connected: true,
					baseUrl: "https://zammad.example.com",
					lastSyncAt: null,
					lastError: null,
					me: "Анна Котова",
					groups: ["Support", "KYC"],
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
			return route.fulfill({ json: { tickets: [], lastSyncAt: null } });
		if (action === "macros") {
			const group = url.searchParams.get("group") ?? "";
			asked.push(group);
			return route.fulfill({
				json: {
					macros: (perGroup[group] ?? []).map((name, index) => ({
						id: `${group}-${index}`,
						name,
						group: name.split(" ").at(-1),
					})),
				},
			});
		}
		if (action === "create") {
			created.push(route.request().postDataJSON());
			return route.fulfill({
				json: {
					ticket: { ...ticket, id: "40001", number: "40001", group: "Shift" },
				},
			});
		}
		return route.fulfill({ json: {} });
	});
	const name = info.project.name;
	await page.goto("/tickets");
	await page.getByRole("button", { name: "Новый тикет" }).click();
	const form = page.getByRole("dialog", { name: "Новый тикет в Zammad" });
	await expect(
		form.getByRole("button", { name: "Бездеп: на рассмотрение Shift" }),
	).toBeVisible();
	// Another team has its own list.
	await form.getByLabel("Группа").selectOption("KYC");
	await expect(form.getByRole("button", { name: "Спорт чек" })).toBeVisible();
	await expect(form.getByRole("button", { name: /Бездеп/ })).toHaveCount(0);
	await form.getByLabel("Группа").selectOption("Support");
	await form
		.getByRole("button", { name: "Бездеп: на рассмотрение Shift" })
		.click();
	await expect(form.getByLabel("Тема")).toHaveValue(
		"Бездеп: на рассмотрение Shift",
	);
	await expect(
		form.getByText("Тикет сразу уйдёт команде Shift."),
	).toBeVisible();
	await form.getByLabel("Email").fill("player@example.com");
	await form.getByLabel("Сообщение").fill("Игрок просит бездеп, ID 123.");
	await page.waitForTimeout(300);
	await page.screenshot({ path: info.outputPath(`03-new-ticket-${name}.png`) });
	await form.getByRole("button", { name: "Создать тикет" }).click();
	await expect.poll(() => created.length).toBe(1);
	expect(created[0]).toMatchObject({
		group: "Support",
		title: "Бездеп: на рассмотрение Shift",
		macro: "Support-0",
	});
	expect(asked).toContain("KYC");
});
