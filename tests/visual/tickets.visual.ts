import { userId } from "./data";
import { expect, test } from "./fixture";

const meta = {
	types: [{ id: "account_closure", name: "Закрытие аккаунта", team: "vip", priority: "high", fields: [{ id: "reason", label: "Причина", kind: "select", required: true, options: ["Не устраивает сервис", "Другое"] }] }],
	statuses: { new: "Новый", in_progress: "В работе", need_info: "Нужна информация", resolved: "Решён", rejected: "Отклонён", closed: "Закрыт" },
	priorities: { normal: "Обычный", high: "Высокий", urgent: "Срочный" },
	teams: [{ id: "vip", name: "VIP-команда" }, { id: "finance", name: "Финансы" }], myTeams: ["vip"], admin: true, waiting: 2,
};
const ticket = (n: number, extra = {}) => ({
	id: `t-${n}`, number: n, type: "account_closure", teamId: "vip", status: "new", priority: "high",
	title: n === 12 ? "Игрок просит закрыть аккаунт навсегда и удалить все персональные данные из системы" : `Запрос ${n}`, details: "Игрок написал в чат дважды, просит подтвердить закрытие по почте.",
	fields: { reason: "Не устраивает сервис" }, player: { login: "ivan77", email: "player@example.test", project: "Тестовый проект" },
	sourceKind: "mail", source: { mailboxId: "b", threadId: "x", subject: "Закройте аккаунт", address: "vip@example.test" }, resolution: "",
	author: { id: "a", name: "Агент Мария" }, assignee: null, createdAt: "2026-12-04T10:00:00Z", updatedAt: "2026-12-04T10:00:00Z", resolvedAt: null, ...extra,
});

for (const state of ["data", "error"] as const) {
	test(`tickets: team queue, ticket and team members (${state})`, async ({ context, page }, info) => {
		await context.route("**/api/tickets?**", (route) => {
			const url = new URL(route.request().url());
			if (state === "error") return route.fulfill({ status: 502, json: { error: "Сервис тикетов временно недоступен." } });
			switch (url.searchParams.get("action")) {
				case "meta": return route.fulfill({ json: meta });
				case "list": return route.fulfill({ json: { tickets: [ticket(12), ticket(13, { status: "in_progress", priority: "normal", assignee: { id: userId, name: "visual" } }), ticket(14, { status: "need_info" })] } });
				case "get": return route.fulfill({ json: { ticket: ticket(12), canWork: true, events: [
					{ id: 1, kind: "created", body: "", data: {}, createdAt: "2026-12-04T10:00:00Z", actor: { id: "a", name: "Агент Мария" } },
					{ id: 2, kind: "comment", body: "Проверьте, пожалуйста, нет ли активных бонусов.", data: {}, createdAt: "2026-12-04T10:05:00Z", actor: { id: "a", name: "Агент Мария" } },
					{ id: 3, kind: "status", body: "", data: { from: "new", to: "in_progress" }, createdAt: "2026-12-04T10:06:00Z", actor: null },
				] } });
				case "team": return route.fulfill({ json: { members: [{ id: userId, name: "visual" }, { id: "m2", name: "Айдар" }] } });
				case "feed": return route.fulfill({ json: { cursor: 0, events: [] } });
				default: return route.fulfill({ json: {} });
			}
		});
		await page.goto("/tickets");
		const list = page.getByRole("region", { name: "Список тикетов" });
		if (state === "error") {
			// A failed load says so and offers a retry, never an endless "Загружаем…".
			await expect(list.getByRole("alert")).toHaveText("Сервис тикетов временно недоступен.");
			await expect(list.getByRole("button", { name: "Повторить" })).toBeVisible();
			await expect(list.getByText("Загружаем…")).toHaveCount(0);
			await page.screenshot({ path: info.outputPath("tickets-error.png") });
			return;
		}
		await expect(page.getByRole("tab", { name: "Очередь команды" })).toHaveAttribute("aria-selected", "true");
		await list.getByRole("button", { name: /T-12/ }).click();
		const detail = page.getByRole("article", { name: "Тикет T-12" });
		await expect(detail.getByRole("button", { name: "Взять в работу" })).toBeVisible();
		await expect(detail.getByText("Проверьте, пожалуйста, нет ли активных бонусов.")).toBeVisible();
		await expect(detail.getByRole("button", { name: /Письмо «Закройте аккаунт»/ })).toBeVisible();
		if (info.project.name === "mobile") {
			// On a phone the open ticket replaces the list and leads back to it.
			await expect(list).toBeHidden();
			await page.screenshot({ path: info.outputPath("ticket-mobile.png") });
			await detail.getByRole("button", { name: "К списку" }).click();
			await expect(list).toBeVisible();
		} else {
			await expect(list).toBeVisible();
			await page.screenshot({ path: info.outputPath("ticket-desktop.png") });
		}
		await page.getByText("Состав команд").click();
		await expect(page.locator(".ticket-admin").getByText("Айдар")).toBeVisible();
	});
}

test("ticket notifications have their own filter and open the ticket", async ({ context, page }, info) => {
	const now = new Date().toISOString();
	await context.addInitScript(({ now, userId }) => {
		localStorage.setItem(`supportos:notifications:v1:${userId}`, JSON.stringify({
			items: [
				{ key: "ticket:1", source: "ticket", title: "Вам назначен тикет T-12", detail: "Игрок просит закрыть аккаунт навсегда и удалить все персональные данные", stamp: now, ticketId: "t-12" },
				{ key: "ticket:2", source: "ticket", title: "Агент Мария ответил(а) в тикете T-13", detail: "Запрос 13", stamp: now, ticketId: "t-13" },
				{ key: "mail:demo", source: "mail", title: "Новое входящее письмо", stamp: now, mailboxId: "demo", address: "vip@example.test" },
			], read: [], delivered: ["ticket:1", "ticket:2", "mail:demo"],
		}));
	}, { now, userId });
	await page.goto("/");
	await page.getByRole("button", { name: /Уведомления/ }).first().click();
	await page.getByRole("button", { name: "Тикеты", exact: true }).click();
	await expect(page.getByText("Вам назначен тикет T-12")).toBeVisible();
	await expect(page.getByText("Новое входящее письмо")).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("ticket-notifications.png") });
	await page.getByRole("button", { name: "Открыть тикет" }).first().click();
	await expect(page).toHaveURL(/tickets/);
});
