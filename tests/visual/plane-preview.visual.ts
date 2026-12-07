import { fixedTime, userId } from "./data";
import { expect, test } from "./fixture";

// Plane integration preview: a ticket's task, creating one, and the settings.
const meta = {
	types: [{ id: "withdrawal", name: "Проблема с выводом", team: "finance", priority: "high", fields: [] }],
	statuses: { new: "Новый", in_progress: "В работе", need_info: "Нужна информация", resolved: "Решён", rejected: "Отклонён", closed: "Закрыт" },
	priorities: { normal: "Обычный", high: "Высокий", urgent: "Срочный" },
	teams: [{ id: "finance", name: "Финансы" }, { id: "vip", name: "VIP-команда" }, { id: "kyc", name: "KYC" }, { id: "risk", name: "Risk" }],
	myTeams: ["finance"], admin: true, waiting: 1, overdue: 0, macros: [], catalogStored: true,
};
const at = (minutes: number) => new Date(Date.parse(fixedTime) - minutes * 60_000).toISOString();
const ticket = (n: number, extra = {}) => ({
	id: `t-${n}`, number: n, type: "withdrawal", teamId: "finance", status: "in_progress", priority: "high",
	title: n === 12 ? "Вывод на карту зависает на шаге подтверждения" : "Не приходит код 2FA при входе",
	details: "Игрок трижды пытался вывести 15 000 ₽, деньги списались с баланса, но платёж висит в статусе «Обработка».",
	fields: {}, player: { login: "ivan77", email: "player@example.test", project: "Тестовый проект" },
	sourceKind: "chat", source: {}, resolution: "", author: { id: "a", name: "Агент Мария" },
	assignee: { id: userId, name: "visual" }, createdAt: at(26 * 60), updatedAt: at(30), resolvedAt: null,
	firstResponseAt: at(25 * 60), responseDueAt: at(25 * 60 - 30), resolveDueAt: at(-600), slaPausedAt: null, ...extra,
});

for (const project of ["desktop", "mobile"] as const) {
	test(`plane preview: ticket task (${project})`, async ({ context, page }, info) => {
		test.skip(info.project.name !== project);
		await context.route("**/api/tickets?**", (route) => {
			const url = new URL(route.request().url());
			const id = url.searchParams.get("id") ?? "t-12";
			switch (url.searchParams.get("action")) {
				case "meta": return route.fulfill({ json: meta });
				case "list": return route.fulfill({ json: { tickets: [ticket(12), ticket(13, { status: "new", assignee: null })] } });
				case "get": return route.fulfill({ json: { ticket: ticket(Number(id.slice(2))), canWork: true, canDelete: false, attachments: [], events: [
					{ id: 1, kind: "created", body: "", data: {}, createdAt: at(26 * 60), actor: { id: "a", name: "Агент Мария" } },
				] } });
				case "team": return route.fulfill({ json: { members: [{ id: userId, name: "visual" }] } });
				case "feed": return route.fulfill({ json: { cursor: 0, events: [] } });
				default: return route.fulfill({ json: {} });
			}
		});
		await page.goto("/tickets");
		const list = page.getByRole("region", { name: "Список тикетов" });
		await expect(list.locator(".plane-row-badge")).toHaveText(/TECH-112|PAY-112/);
		if (project === "desktop") await page.screenshot({ path: info.outputPath("01-queue.png") });
		await list.getByRole("button", { name: /T-12/ }).click();
		const panel = page.getByRole("region", { name: "Задача в Plane" });
		await panel.scrollIntoViewIfNeeded();
		await expect(panel.getByText("In Review")).toBeVisible();
		await page.screenshot({ path: info.outputPath(`02-ticket-linked-${project}.png`) });
		await panel.getByRole("button", { name: "Имитировать ответ из Plane" }).click();
		await expect(panel.getByText("Разработчики закрыли задачу", { exact: false })).toBeVisible();
		await panel.scrollIntoViewIfNeeded();
		await page.screenshot({ path: info.outputPath(`03-ticket-done-${project}.png`) });
		if (project === "mobile") return;

		await list.getByRole("button", { name: /T-13/ }).click();
		const empty = page.getByRole("region", { name: "Задача в Plane" });
		await empty.scrollIntoViewIfNeeded();
		await page.screenshot({ path: info.outputPath("04-ticket-empty.png") });
		await empty.getByRole("button", { name: "Создать задачу" }).click();
		const dialog = page.getByRole("dialog", { name: "Новая задача в Plane" });
		await expect(dialog.getByLabel("Название")).toHaveValue(/\[T-13\]/);
		await page.screenshot({ path: info.outputPath("05-create-dialog.png") });
		await dialog.getByRole("button", { name: "Создать задачу" }).click();
		await expect(dialog).toHaveCount(0);
		await expect(empty.getByText("Todo")).toBeVisible();
		await empty.scrollIntoViewIfNeeded();
		await page.screenshot({ path: info.outputPath("06-ticket-created.png") });
	});
}

test("plane preview: admin settings", async ({ context, page }, info) => {
	await context.route("**/api/tickets?**", (route) => route.fulfill({ json: meta }));
	await page.goto("/admin#plane");
	await expect(page.getByRole("heading", { name: "Plane — задачи для разработчиков" })).toBeVisible();
	await expect(page.getByRole("combobox", { name: "Проект Plane для команды Финансы" })).toHaveValue("pay");
	await page.screenshot({ path: info.outputPath(`07-settings-${info.project.name}.png`) });
	await page.getByRole("region", { name: "Статусы" }).scrollIntoViewIfNeeded();
	await page.screenshot({ path: info.outputPath(`08-settings-statuses-${info.project.name}.png`) });
	await page.getByRole("region", { name: "Вебхук" }).evaluate((node) => node.scrollIntoView({ block: "end" }));
	await page.screenshot({ path: info.outputPath(`09-settings-webhook-${info.project.name}.png`) });
});
