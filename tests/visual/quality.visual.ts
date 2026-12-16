import { fixedTime } from "./data";
import { expect, test } from "./fixture";

// AI quality review on the team statistics: scores per person and conversations to check.
test.use({ seedAppearance: false });

const hoursAgo = (hours: number) =>
	new Date(Date.parse(fixedTime) - hours * 3_600_000).toISOString();

const criteria = [
	{
		id: "greeting",
		label: "Приветствие и обращение к игроку",
		critical: false,
	},
	{ id: "answer", label: "Ответ по существу вопроса", critical: false },
	{
		id: "solution",
		label: "Решение или понятный следующий шаг",
		critical: false,
	},
	{ id: "tone", label: "Вежливый, спокойный тон", critical: true },
	{ id: "language", label: "Грамотно и на языке игрока", critical: false },
	{
		id: "promises",
		label: "Без обещаний, которые не зависят от поддержки",
		critical: true,
	},
	{
		id: "privacy",
		label: "Без лишних личных данных (пароли, номера карт)",
		critical: true,
	},
];
const pass = Object.fromEntries(
	criteria.map(({ id }) => [id, { verdict: "pass", note: "" }]),
);

test("quality: AI review of closed letters and chats", async ({
	page,
}, info) => {
	const verdicts: unknown[] = [];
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
			json: {
				connected: false,
				totals: { created: 0 },
				agents: [],
				teams: [],
				teamList: [],
				daily: [],
				heatmap: [],
			},
		}),
	);
	await page.route("**/api/quality?**", async (route) => {
		const request = route.request();
		if (request.method() === "POST") {
			verdicts.push(request.postDataJSON());
			return route.fulfill({ json: { ok: true } });
		}
		return route.fulfill({
			json: {
				ai: true,
				manager: true,
				flagBelow: 70,
				criteria,
				agents: [
					{
						id: "a2",
						name: "Игорь Лебедев",
						count: 14,
						average: 68,
						flagged: 3,
						fails: { promises: 2, solution: 1 },
					},
					{
						id: "a1",
						name: "Анна Котова",
						count: 22,
						average: 91,
						flagged: 1,
						fails: { greeting: 3 },
					},
					{
						id: "a3",
						name: "Мария Соколова",
						count: 9,
						average: 97,
						flagged: 0,
						fails: {},
					},
				],
				reviews: [
					{
						key: "chat:9001",
						source: "chat",
						agent: { id: "a2", name: "Игорь Лебедев" },
						title: "Когда придёт вывод?",
						player: "Светлана",
						closedAt: hoursAgo(3),
						score: 62,
						flagged: true,
						criteria: {
							...pass,
							promises: {
								verdict: "fail",
								note: "«Деньги точно придут сегодня до вечера» — срок зависит от платёжки.",
							},
							solution: {
								verdict: "fail",
								note: "Не сказал, что делать, если вывод не придёт.",
							},
						},
						summary:
							"Игрок спрашивал про задержку вывода. Сотрудник пообещал срок, не проверив статус платежа.",
						topic: "Задержка вывода",
						verdict: null,
						verdictNote: "",
					},
					{
						key: "mail:b1:t77",
						source: "mail",
						agent: { id: "a1", name: "Анна Котова" },
						title: "Документы для верификации",
						player: "nik@example.com",
						closedAt: hoursAgo(20),
						score: 80,
						flagged: true,
						criteria: {
							...pass,
							privacy: {
								verdict: "fail",
								note: "Попросила прислать фото карты целиком, без закрытых цифр.",
							},
						},
						summary: "Верификация: сотрудник объяснил, какие документы нужны.",
						topic: "Верификация документов",
						verdict: null,
						verdictNote: "",
					},
				],
			},
		});
	});
	await page.goto("/productivity");
	const section = page.getByRole("region", { name: "Качество ответов (ИИ)" });
	await expect(section.getByText("Задержка вывода")).toBeVisible();
	await expect(section.getByRole("row")).toHaveCount(4);
	await expect(section.getByText(/Деньги точно придут/)).toBeVisible();
	await page.waitForTimeout(300);
	await section.screenshot({
		path: info.outputPath(`quality-${info.project.name}.png`),
	});
	await section.getByRole("button", { name: "Не согласен" }).first().click();
	await expect
		.poll(() => verdicts)
		.toEqual([{ key: "chat:9001", verdict: "disagree", note: "" }]);
});
