import AxeBuilder from "@axe-core/playwright";
import type { Route } from "@playwright/test";
import { expect, test } from "./fixture";
import { userId } from "./data";

const box = { id: "qa", address: "queue@example.test", provider: "gmail" };
const pending = {
	id: "100",
	number: "100",
	title: "Внутренний тест",
	state: "open",
	stateType: "open",
	priority: 2,
	group: "Service",
	owner: null,
	customer: { name: "QA", email: "" },
	channel: "phone",
	tags: [],
	createdAt: "2026-01-15T11:30:00Z",
	updatedAt: "2026-01-15T11:30:00Z",
	escalationAt: "2026-01-15T12:40:00Z",
	pendingUntil: null,
	articles: [],
	articleCount: 0,
};

test("takes the urgent mail in the selected team without reassigning an owned thread", async ({
	page,
}, info) => {
	const attempts: unknown[] = [];
	const thisTicket = { ...pending, owner: "QA" };
	const available = {
		...pending,
		id: "101",
		number: "101",
		articleCount: 1,
		title: "Проверка превью",
	};
	let previews = 0;
	let assigned = false;
	let conflict = true;
	let zammadAssignments = 0;
	let zammadAssigned = false;
	const states = [
		{ name: "Новая заявка", type: "new" },
		{ name: "open", type: "open" },
		{ name: "closed", type: "closed" },
	];
	await page.route("**/api/content?dataset=emails&scope=shared", (route) =>
		route.fulfill({
			json: {
				id: "qa-publication",
				version: 1,
				data: [
					{
						id: "mail-project",
						projectName: "Aurora QA",
						emails: [{ id: "support", type: "Support", email: box.address }],
					},
				],
			},
		}),
	);
	await page.route("**/api/zammad?**", async (route) => {
		const action = new URL(route.request().url()).searchParams.get("action");
		if (action === "meta")
			return route.fulfill({
				json: {
					connected: true,
					baseUrl: "https://zammad.example.test",
					me: "QA",
					groups: ["Service"],
					groupLabels: { Service: "Support" },
					agents: ["QA"],
					groupAgents: { Service: ["QA"] },
					states,
				},
			});
		if (action === "list")
			return route.fulfill({
				json: {
					tickets: [
						zammadAssigned ? thisTicket : pending,
						...(!zammadAssigned ? [available] : []),
					],
					lastSyncAt: null,
				},
			});
		if (action === "ticket") {
			const id = new URL(route.request().url()).searchParams.get("id");
			if (id === "101") {
				previews++;
				return route.fulfill({
					json: {
						ticket: {
							...available,
							player: { project: "Orbit QA" },
							articles: [
								{
									id: "n101",
									from: "Игрок QA",
									sender: "customer",
									type: "email",
									internal: false,
									body: "Не вижу подтверждение в кабинете.",
									at: pending.createdAt,
								},
							],
						},
					},
				});
			}
			return route.fulfill({ json: { ticket: thisTicket } });
		}
		if (action === "queue-next")
			return route.fulfill({ json: { ticket: available } });
		if (action === "take") {
			zammadAssignments++;
			zammadAssigned = true;
			return route.fulfill({ json: { ticket: thisTicket } });
		}
		return route.fulfill({ json: {} });
	});
	await page.route("**/api/mail?**", async (route: Route) => {
		const action = new URL(route.request().url()).searchParams.get("action");
		if (action === "list")
			return route.fulfill({
				json: { configured: true, admin: true, mailboxes: [box] },
			});
		if (action === "cases" || action === "case-queue-next")
			return route.fulfill({
				json: {
					cases: [
						{
							boxId: box.id,
							address: box.address,
							threadId: "urgent",
							number: 200,
							status: "new",
							subject: "Срочное тестовое письмо",
							snippet: "Игрок ждёт подтверждения операции.",
							player: { email: "qa-player@example.test", name: "QA" },
							tags: [],
							assigneeId: assigned ? userId : null,
							teamId: "support",
							receivedAt: "2026-01-15T11:55:00Z",
							lastInboundAt: "2026-01-15T11:55:00Z",
							firstReplyAt: null,
							lastReplyAt: null,
							closedAt: null,
							inbound: 1,
							replies: 0,
						},
					],
					next: null,
					counts: { new: 1, open: 0, pending: 0 },
					mailboxes: [box],
					people: { users: { [userId]: "QA" }, teams: { support: "Support" } },
					slaMinutes: 20,
					sync: { incomplete: true },
				},
			});
		if (action === "case-tag-list")
			return route.fulfill({ json: { tags: [], canManage: false } });
		if (action === "case-poll")
			return route.fulfill({
				json: { arrivals: [], at: new Date().toISOString() },
			});
		if (action === "thread-state") {
			attempts.push(route.request().postDataJSON());
			if (conflict) {
				conflict = false;
				return route.fulfill({
					status: 409,
					json: { error: "Письмо уже взял коллега." },
				});
			}
			assigned = true;
			return route.fulfill({
				json: {
					state: { status: "open", assignee: { id: userId, name: "QA" } },
				},
			});
		}
		if (action === "thread") return route.fulfill({ json: { messages: [] } });
		return route.fulfill({ json: {} });
	});
	await page.goto("/tickets");
	await expect(
		page.getByText("Очередь писем может быть неполной.", { exact: false }),
	).toBeVisible();
	await page.getByRole("combobox", { name: "Группа" }).selectOption("Service");
	await expect(page.getByText("Срочное тестовое письмо")).toBeVisible();
	const take = page.getByRole("button", { name: /Взять следующий/ });
	await page
		.getByRole("main", { name: "Все открытые" })
		.getByRole("button", { name: /Внутренний тест/ })
		.first()
		.click();
	await page.getByRole("button", { name: /^Очередь/ }).click();
	const queue = page.getByRole("region", { name: "Доступные обращения" });
	await expect(queue.getByRole("button", { name: "Взять #200" })).toBeVisible();
	await expect(
		queue.getByText("Игрок ждёт подтверждения операции."),
	).toBeVisible();
	await expect(
		queue.getByText(/Ответить за|Просрочено на/).first(),
	).toBeVisible();
	expect(previews).toBe(0);
	await queue.getByRole("button", { name: "Последнее сообщение" }).click();
	await expect(
		queue.getByText("Не вижу подтверждение в кабинете."),
	).toBeVisible();
	await expect(queue.getByText("Проект: Orbit QA")).toBeVisible();
	expect(previews).toBe(1);
	await expect(page).toHaveURL(/tickets\/100$/);
	await page.screenshot({ path: info.outputPath("ticket-queue-preview.png") });
	await queue.getByRole("button", { name: "Свернуть превью" }).click();
	const fits = await queue.evaluate((panel) => {
		const { left, right } = panel.getBoundingClientRect();
		return left >= -1 && right <= window.innerWidth + 1;
	});
	expect(fits).toBe(true);
	const audit = await new AxeBuilder({ page })
		.include(".ticket-workspace")
		.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
		.analyze();
	expect(
		audit.violations
			.filter(
				(issue) => issue.impact === "serious" || issue.impact === "critical",
			)
			.map((issue) => ({
				id: issue.id,
				targets: issue.nodes.map((node) => node.target),
			})),
	).toEqual([]);

	await page.screenshot({ path: info.outputPath("ticket-queue.png") });
	await queue.getByRole("button", { name: "Взять #200" }).click();
	await expect(page.getByText("Письмо уже взял коллега.")).toBeVisible();
	await expect(page).toHaveURL(/\/tickets\/100$/);
	await expect(queue).toBeVisible();
	await take.click();
	await expect(
		page.getByRole("region", { name: /Срочное тестовое письмо/ }),
	).toBeVisible();
	expect(attempts).toEqual([
		{ id: "urgent", assignee: "me", expected: null },
		{ id: "urgent", assignee: "me", expected: null },
	]);
	expect(zammadAssignments).toBe(0);
	await page.getByRole("button", { name: /^Очередь/ }).click();
	await queue.getByRole("button", { name: "Взять #100" }).click();
	await expect(page).toHaveURL(/tickets\/100$/);
	expect(zammadAssignments).toBe(1);
	await page
		.locator(".zammad-work-open")
		.filter({ hasText: /Срочное тестовое письмо/ })
		.click();
	await expect(page).toHaveURL(/tickets\/mail/);
	await page.getByRole("button", { name: "Назад к очереди" }).click();
	await expect(page.getByRole("combobox", { name: "Группа" })).toHaveValue(
		"Service",
	);
	await page
		.getByRole("main", { name: "Все открытые" })
		.getByRole("button", { name: /Внутренний тест/ })
		.first()
		.click();
	await expect(page).toHaveURL(/tickets\/100$/);
	const editor = page.getByRole("textbox", { name: "Текст сообщения" });
	await editor.fill("Тестовый несохранённый ответ");
	await page
		.locator(".zammad-work-open")
		.filter({ hasText: /Срочное тестовое письмо/ })
		.click();
	await expect(page).toHaveURL(/tickets\/mail/);
	await page
		.locator(".zammad-work-open")
		.filter({ hasText: /Внутренний тест/ })
		.click();
	await expect(editor).toHaveValue("Тестовый несохранённый ответ");
	await page.screenshot({ path: info.outputPath("ticket-workspace.png") });
	await page.reload();
	await expect(page.getByRole("heading", { name: /#100/ })).toBeVisible();
	await expect(editor).toHaveValue("");
	await page.getByRole("button", { name: /^Очередь/ }).click();
	await expect(queue).toBeVisible();
	await expect(
		queue.getByText("Нет свободных обращений в этой очереди."),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(queue).toBeHidden();
	await expect(page).toHaveURL(/tickets\/100$/);
});
