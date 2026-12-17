import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "./fixture";
import { fixedTime } from "./data";

const item = (id: number, body: string, minutes: number) => ({
	id: String(id),
	from: "Игрок QA",
	sender: "customer",
	type: "email",
	internal: false,
	body,
	at: new Date(Date.parse(fixedTime) + minutes * 60_000).toISOString(),
});
test("the full ticket groups changes and offers new replies without moving the reader", async ({
	page,
	isMobile,
}, info) => {
	await page.clock.install({ time: new Date(fixedTime) });
	let articles = Array.from({ length: 23 }, (_, i) =>
		item(
			i + 1,
			`Старое сообщение ${i + 1}. История проверяется без автоматического перехода во время чтения.`,
			i - 40,
		),
	);
	const ticket = {
		id: "100",
		number: "100",
		title: "Проверка истории",
		state: "open",
		stateType: "open",
		group: "Support",
		priority: 2,
		owner: "QA",
		channel: "email",
		tags: [],
		customer: { name: "Игрок QA", email: "" },
		createdAt: articles[0].at,
		updatedAt: articles.at(-1)?.at,
		escalationAt: null,
		pendingUntil: null,
	};
	const other = {
		...ticket,
		id: "101",
		number: "101",
		title: "Соседний тикет",
	};
	const changes = [0, 1, 2].map((i) => ({
		at: new Date(
			Date.parse(fixedTime) - (35.8 - i * 0.1) * 60_000,
		).toISOString(),
		actor: "Агент QA",
		via: null,
		changes: [
			{ field: "owner", from: "Не назначен", to: `Ответственный ${i + 1}` },
		],
	}));
	await page.route("**/api/zammad?**", (route) => {
		const action = new URL(route.request().url()).searchParams.get("action");
		if (action === "meta")
			return route.fulfill({
				json: {
					connected: true,
					baseUrl: "https://zammad.example.test",
					me: "QA",
					groups: ["Support"],
					agents: ["QA"],
					states: [{ name: "open", type: "open" }],
				},
			});
		if (action === "list")
			return route.fulfill({
				json: {
					tickets: [
						{ ...ticket, articles: [], articleCount: articles.length },
						{ ...other, articles: [], articleCount: 0 },
					],
					lastSyncAt: null,
				},
			});
		if (action === "ticket")
			return route.fulfill({
				json: {
					ticket:
						new URL(route.request().url()).searchParams.get("id") === "101"
							? { ...other, articles: [], articleCount: 0 }
							: { ...ticket, articles, articleCount: articles.length },
				},
			});
		if (action === "history")
			return route.fulfill({ json: { history: changes } });
		if (action === "macros")
			return route.fulfill({
				json: {
					macros: Array.from({ length: 6 }, (_, i) => ({
						id: String(i + 1),
						name: `Макрос ${i + 1}`,
					})),
				},
			});
		return route.fulfill({ json: { tickets: [] } });
	});
	await page.goto("/tickets/100");
	const history = page.getByRole("region", {
		name: "История тикета",
		exact: true,
	});
	const changesGroup = history
		.locator("details")
		.filter({ hasText: "Служебные изменения: 3" });
	await expect(changesGroup).toBeAttached();
	await expect(
		changesGroup.getByText("Ответственный: Не назначен → Ответственный 1"),
	).toBeHidden();
	await changesGroup.locator("summary").click();
	await expect(
		changesGroup.getByText("Ответственный: Не назначен → Ответственный 1"),
	).toBeVisible();
	await changesGroup.locator("summary").click();
	if (isMobile)
		await page.getByRole("button", { name: "Игрок и детали" }).click();
	const player = page.getByRole("region", { name: "Игрок", exact: true });
	const macros = page.getByRole("region", { name: "Макросы" });
	await expect(player).toBeAttached();
	await expect(
		macros.getByRole("button", { name: "Макрос 3", exact: true }),
	).toBeAttached();
	await expect(
		macros.getByRole("button", { name: "Макрос 4", exact: true }),
	).toHaveCount(0);
	expect(
		await player.evaluate((node) => {
			const macrosPanel = node.parentElement?.querySelector(
				'[aria-label="Макросы"]',
			);
			return Boolean(
				(macrosPanel?.compareDocumentPosition(node) ?? 0) &
					Node.DOCUMENT_POSITION_PRECEDING,
			);
		}),
	).toBe(true);
	await macros.getByRole("searchbox", { name: "Найти макрос" }).fill("6");
	await expect(
		macros.getByRole("button", { name: "Макрос 6", exact: true }),
	).toBeAttached();
	if (isMobile)
		await page.getByRole("button", { name: "Игрок и детали" }).click();
	const message = page.getByRole("textbox", { name: "Текст сообщения" });
	await message.fill("Черновик остаётся");
	await history.evaluate((el) => {
		el.scrollTop = 0;
	});
	await expect.poll(() => history.evaluate((el) => el.scrollTop)).toBe(0);
	articles = [...articles, item(24, "Новое письмо игрока", 1)];
	await page.clock.runFor(23_000);
	await expect(history.getByText("Новое письмо игрока")).toBeAttached();
	await expect.poll(() => history.evaluate((el) => el.scrollTop)).toBe(0);
	const jump = page.getByRole("button", { name: "К новым сообщениям (1)" });
	await expect(jump).toBeInViewport();
	await expect(message).toHaveValue("Черновик остаётся");
	await page.screenshot({ path: info.outputPath("ticket-new-message.png") });
	await jump.click();
	await expect(history.getByText("Новое письмо игрока")).toBeInViewport();
	await expect(jump).toHaveCount(0);
	await expect(message).toHaveValue("Черновик остаётся");
	const offset = await history.evaluate((el) => {
		el.scrollTop = Math.round(el.scrollHeight * 0.35);
		return el.scrollTop;
	});
	await page.clock.runFor(350);
	await page.getByRole("button", { name: "Назад к очереди" }).click();
	await page
		.getByRole("button", { name: /Соседний тикет/ })
		.first()
		.click();
	await expect(
		page.getByRole("heading", { name: /Соседний тикет/ }),
	).toBeVisible();
	articles = [...articles, item(25, "Письмо в фоне", 2)];
	await page.clock.runFor(35_000);
	const firstTab = page
		.getByRole("navigation", { name: "В работе" })
		.getByRole("button", { name: /Проверка истории.*Есть новые сообщения/ });
	await expect(firstTab).toBeVisible();
	await firstTab.click();
	await expect
		.poll(async () =>
			Math.abs((await history.evaluate((el) => el.scrollTop)) - offset),
		)
		.toBeLessThan(20);
	await expect(firstTab).toHaveCount(0);
	const report = await new AxeBuilder({ page })
		.include(".ticket-workspace")
		.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
		.analyze();
	expect(
		report.violations
			.filter(({ impact }) => impact === "serious" || impact === "critical")
			.map(({ id, nodes }) => ({
				id,
				nodes: nodes.map(({ target }) => target),
			})),
	).toEqual([]);
});
