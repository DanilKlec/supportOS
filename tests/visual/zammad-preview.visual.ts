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
	const name = info.project.name;
	await page.goto("/zammad");
	const main = page.getByRole("main", { name: "Все открытые" });
	await expect(main.getByText("#31057")).toBeVisible();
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
	await zoom.getByRole("tab", { name: /Внутренняя заметка/ }).click();
	await zoom
		.getByLabel("Текст сообщения")
		.fill("Шлюз подтвердил возврат, деньги вернутся на баланс сегодня.");
	await zoom.getByRole("button", { name: "Сохранить заметку" }).click();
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

test("zammad preview: admin settings", async ({ context, page }, info) => {
	await setup(context);
	await page.goto("/admin#zammad");
	await expect(
		page.getByRole("combobox", { name: "Группа Zammad для команды Финансы" }),
	).toHaveValue("Финансы");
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
