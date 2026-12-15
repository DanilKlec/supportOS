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
	new Date(Date.UTC(2026, 11, 15, hours)).toISOString();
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
];

test("a letter is a case on the Tickets page: read it, tag it, answer from our mailbox", async ({
	context,
	isMobile,
	page,
}, info) => {
	const sent: unknown[] = [];
	let tagged: unknown;
	await context.route("**/api/mail?**", (route) => {
		const url = new URL(route.request().url());
		switch (url.searchParams.get("action")) {
			case "list":
				return route.fulfill({
					json: { configured: true, admin: false, mailboxes: [mailbox, vip] },
				});
			case "cases":
				return route.fulfill({
					json: {
						cases,
						next: null,
						counts: { new: 2, open: 2, pending: 1 },
						mailboxes: [mailbox, vip],
					},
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
				return route.fulfill({
					json: {
						from: at(0),
						to: at(23),
						totals: { received: 48, answered: 41, replies: 63, closed: 37 },
						firstResponse: { count: 41, median: 22, p90: 140, average: 41 },
						waiting: { new: 2, open: 3, pending: 6, oldestNew: at(7) },
						days: Array.from({ length: 8 }, (_, index) => ({
							day: `2026-12-${String(8 + index).padStart(2, "0")}`,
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
	const list = page.getByRole("region", { name: "Обращения из писем" });
	await expect(list.getByText("Не пришёл вывод на карту")).toBeVisible();
	await expect(list.getByRole("tab", { name: /Новые/ })).toContainText("2");
	await page.screenshot({
		path: shot(info, "1-ochered.png"),
	});

	await list.getByText("Не пришёл вывод на карту").click();
	const thread = page.getByRole("region", { name: "Переписка" });
	await expect(thread.getByText("Вывел 200 € три дня назад")).toBeVisible();
	await expect(thread.getByRole("button", { name: "Тикет" })).toBeVisible();
	await thread.getByRole("button", { name: /Теги/ }).click();
	await page.getByRole("menuitemcheckbox", { name: "KYC" }).click();
	await expect
		.poll(() => tagged)
		.toEqual({ threadId: "t12", tags: [tags[0].id, tags[1].id] });
	await page.keyboard.press("Escape");
	await page.screenshot({
		path: shot(info, "2-obrashchenie.png"),
	});

	await thread.getByRole("button", { name: "Ответить", exact: true }).click();
	await expect(
		page.getByRole("button", { name: "Шаблоны", exact: true }),
	).toBeVisible();
	await page.screenshot({
		path: shot(info, "3-otvet.png"),
	});

	await page.getByRole("button", { name: "Закрыть редактор" }).click();
	if (isMobile) await page.goto("/tickets");
	await page.getByRole("tab", { name: "Аналитика писем" }).click();
	await expect(page.getByText("Пришло обращений")).toBeVisible();
	await expect(page.getByText("22 мин")).toBeVisible();
	await page.screenshot({
		path: shot(info, "4-analitika.png"),
		fullPage: true,
	});
	expect(sent).toEqual([]);
});
