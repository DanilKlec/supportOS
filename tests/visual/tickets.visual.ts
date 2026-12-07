import { ticketMacros } from "../../shared/ticket-macros.js";
import { fixedTime, userId } from "./data";
import { expect, test } from "./fixture";

const meta = {
	types: [{ id: "account_closure", name: "Закрытие аккаунта", team: "vip", priority: "high", fields: [{ id: "reason", label: "Причина", kind: "select", required: true, options: ["Не устраивает сервис", "Другое"] }] }],
	statuses: { new: "Новый", in_progress: "В работе", need_info: "Нужна информация", resolved: "Решён", rejected: "Отклонён", closed: "Закрыт" },
	priorities: { normal: "Обычный", high: "Высокий", urgent: "Срочный" },
	teams: [{ id: "vip", name: "VIP-команда" }, { id: "finance", name: "Финансы" }], myTeams: ["vip"], admin: true, waiting: 2, overdue: 1,
	macros: ticketMacros, catalogStored: true,
};
const minutesAgo = (minutes: number) => new Date(Date.parse(fixedTime) - minutes * 60_000).toISOString();
const ticket = (n: number, extra = {}) => ({
	id: `t-${n}`, number: n, type: "account_closure", teamId: "vip", status: "new", priority: "high",
	title: n === 12 ? "Игрок просит закрыть аккаунт навсегда и удалить все персональные данные из системы" : `Запрос ${n}`, details: "Игрок написал в чат дважды, просит подтвердить закрытие по почте.",
	fields: { reason: "Не устраивает сервис" }, player: { login: "ivan77", email: "player@example.test", project: "Тестовый проект" },
	sourceKind: "mail", source: { mailboxId: "b", threadId: "x", subject: "Закройте аккаунт", address: "vip@example.test" }, resolution: "",
	author: { id: "a", name: "Агент Мария" }, assignee: null, createdAt: "2026-12-04T10:00:00Z", updatedAt: "2026-12-04T10:00:00Z", resolvedAt: null,
	// T-12 is past its reaction deadline; the others are still inside the SLA.
	firstResponseAt: null, responseDueAt: minutesAgo(20), resolveDueAt: minutesAgo(-400), slaPausedAt: null, ...extra,
});

for (const state of ["data", "error"] as const) {
	test(`tickets: team queue, ticket and team members (${state})`, async ({ context, page }, info) => {
		await context.route("**/api/tickets?**", (route) => {
			const url = new URL(route.request().url());
			if (state === "error") return route.fulfill({ status: 502, json: { error: "Сервис тикетов временно недоступен." } });
			switch (url.searchParams.get("action")) {
				case "meta": return route.fulfill({ json: meta });
				case "list": if (url.searchParams.get("q")) return route.fulfill({ json: { tickets: url.searchParams.get("q") === "T-13" ? [ticket(13)] : [] } });
					return route.fulfill({ json: { tickets: [ticket(12), ticket(13, { status: "in_progress", priority: "normal", assignee: { id: userId, name: "visual" }, firstResponseAt: minutesAgo(30), resolveDueAt: minutesAgo(-40) }), ticket(14, { status: "need_info", firstResponseAt: minutesAgo(30), slaPausedAt: minutesAgo(10) })] } });
				case "get": return route.fulfill({ json: { ticket: ticket(12), canWork: true, canDelete: true, attachments: [
					{ id: "f1", name: "скрин-баланса.png", mime: "image/png", size: 182_000, createdAt: "2026-12-04T10:04:00Z", uploadedBy: { id: "a", name: "Агент Мария" } },
					{ id: "f2", name: "выписка.pdf", mime: "application/pdf", size: 1_400_000, createdAt: "2026-12-04T10:05:00Z", uploadedBy: { id: "a", name: "Агент Мария" } },
				], events: [
					{ id: 1, kind: "created", body: "", data: {}, createdAt: "2026-12-04T10:00:00Z", actor: { id: "a", name: "Агент Мария" } },
					{ id: 2, kind: "comment", body: "Проверьте, пожалуйста, нет ли активных бонусов.", data: {}, createdAt: "2026-12-04T10:05:00Z", actor: { id: "a", name: "Агент Мария" } },
					{ id: 3, kind: "status", body: "", data: { from: "new", to: "in_progress" }, createdAt: "2026-12-04T10:06:00Z", actor: null },
				] } });
				case "team": return route.fulfill({ json: { members: [{ id: userId, name: "visual" }, { id: "m2", name: "Айдар" }] } });
				case "feed": return route.fulfill({ json: { cursor: 0, events: [] } });
				case "mail": return route.fulfill({ json: { messages: [
					{ id: "m1", date: Date.parse("2026-12-04T09:50:00Z"), from: "Иван <player@example.test>", to: "vip@example.test", cc: "", subject: "Закройте аккаунт", sent: false, clipped: false,
						text: "Здравствуйте!\nПрошу закрыть мой аккаунт ivan77, баланс выведен.\nСпасибо.", attachments: [{ id: "a1", name: "паспорт.jpg", type: "image/jpeg", size: 240_000 }] },
					{ id: "m2", date: Date.parse("2026-12-04T10:20:00Z"), from: "VIP Support <vip@example.test>", to: "player@example.test", cc: "", subject: "Re: Закройте аккаунт", sent: true, clipped: false,
						text: "Иван, передали запрос VIP-менеджеру.", attachments: [] },
				] } });
				case "report": {
					const row = { created: 42, open: 9, overdue: 2, resolved: 31, resolvedOnTime: 87, reactionOnTime: 93, medianReactionMinutes: 18 };
					return route.fulfill({ json: { days: 30, total: { ...row, created: 60 }, teams: [{ id: "vip", name: "VIP-команда", ...row }, { id: "finance", name: "Финансы", ...row, overdue: 0, medianReactionMinutes: 75 }] } });
				}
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
		await expect(page.getByText("Просрочено: 1")).toBeVisible();
		// The overdue ticket leads the queue, the paused one waits at the end.
		await expect(list.locator(".ticket-row").first()).toContainText("T-12");
		await expect(list.locator(".ticket-row").last()).toContainText("SLA на паузе");
		await list.getByRole("button", { name: /T-12/ }).click();
		const detail = page.getByRole("article", { name: "Тикет T-12" });
		await expect(detail.getByRole("button", { name: "Взять в работу" })).toBeVisible();
		await expect(detail.getByText("Проверьте, пожалуйста, нет ли активных бонусов.")).toBeVisible();
		await expect(detail.getByRole("button", { name: /Письмо «Закройте аккаунт»/ })).toBeVisible();
		await expect(detail.getByText(/Реакция просрочена на/)).toBeVisible();
		await expect(detail.getByRole("button", { name: /выписка\.pdf/ })).toBeVisible();
		await expect(detail.getByRole("button", { name: "Прикрепить файл" })).toBeVisible();
		// Admins delete a ticket only after a confirmation that says it cannot be undone.
		await detail.getByRole("button", { name: "Удалить тикет" }).click();
		const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
		await expect(confirm.getByText("Удалить тикет T-12?")).toBeVisible();
		await expect(confirm.getByText(/без возможности восстановления/)).toBeVisible();
		await page.screenshot({ path: info.outputPath(`ticket-delete-confirm-${info.project.name}.png`) });
		await confirm.getByRole("button", { name: "Отмена" }).click();
		await expect(detail).toBeVisible();
		// Teams without mailbox access read the letter right in the ticket.
		await detail.getByText("Письмо, из которого создан тикет").click();
		await expect(detail.getByText(/Прошу закрыть мой аккаунт ivan77/)).toBeVisible();
		await expect(detail.getByRole("button", { name: /паспорт\.jpg/ })).toBeVisible();
		await detail.locator(".ticket-letter").screenshot({ path: info.outputPath(`ticket-letter-${info.project.name}.png`) });
		// Team actions: a macro fills the comment and announces the status it will set.
		await detail.getByLabel("Макрос").selectOption({ label: "Нужно уточнение" });
		await expect(detail.getByText("После отправки статус станет «Нужна информация»")).toBeVisible();
		await expect(detail.getByRole("button", { name: "Это дубликат" })).toBeVisible();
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
		await page.getByLabel("Поиск по тикетам").fill("T-13");
		await expect(list.locator(".ticket-row")).toHaveCount(1);
		await page.getByLabel("Поиск по тикетам").fill("нет такого");
		await expect(list.getByText("Ничего не нашлось по запросу «нет такого»")).toBeVisible();
		await page.getByRole("tab", { name: "Отчёт" }).click();
		const report = page.getByRole("region", { name: "Отчёт по командам" });
		await expect(report.getByRole("row", { name: /VIP-команда/ })).toContainText("93%");
		await expect(report.getByRole("row", { name: /Всего/ })).toContainText("60");
		await page.screenshot({ path: info.outputPath(`ticket-report-${info.project.name}.png`) });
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

test("ticket directory: types with their team, list fields and macros", async ({ context, page }, info) => {
	const types = [
		...meta.types,
		{ id: "verification", name: "Верификация", team: "kyc", priority: "normal", fields: [{ id: "documents", label: "Документы получены", kind: "select", required: false, options: ["Да", "Нет", "Частично"] }] },
		{ id: "old", name: "Старый тип", team: "finance", priority: "normal", fields: [], archived: true },
	];
	const teams = [...meta.teams, { id: "kyc", name: "KYC" }];
	await context.route("**/api/tickets?**", (route) => route.fulfill({ json: { ...meta, types, teams } }));
	await page.goto("/admin#ticket-catalog");
	const list = page.getByRole("list", { name: "Типы тикетов" });
	await list.getByText("Закрытие аккаунта").click();
	const closure = list.locator("details").first();
	await expect(closure.getByRole("combobox", { name: "Команда, которая получает тикет" })).toHaveValue("vip");
	await expect(closure.getByRole("textbox", { name: "Варианты списка Причина" })).toHaveValue("Не устраивает сервис\nДругое");
	await expect(list.getByText("в архиве")).toBeVisible();
	await expect(page.getByRole("list", { name: "Макросы" }).getByText("Запросить документы")).toBeVisible();
	await page.screenshot({ path: info.outputPath(`ticket-catalog-${info.project.name}.png`), fullPage: true });
});
