import { expect, test } from "./fixture";

const record = {
	id: "visual-bonus-1",
	project: "QA",
	name: "Тестовая запись справочника",
	segment: "",
	bonus_type: "Тест",
	date_start: "2026-12-01",
	date_end: "2026-12-31",
	status: "active",
	fields: { notes: "Синтетическое условие" },
	created_at: "2026-12-11T00:00:00Z",
};

test("operator opens the separate Slack-backed catalog from the dashboard and filters it", async ({
	page,
}) => {
	const requests: URL[] = [];
	await page.route("**/api/bonus-catalog?*", (route) => {
		const url = new URL(route.request().url());
		requests.push(url);
		const items = url.searchParams.has("search") ? [] : [record];
		return route.fulfill({
			json: { items, total: items.length, projects: ["QA"], types: ["Тест"] },
		});
	});
	await page.goto("/");
	await expect(
		page.getByRole("link", { name: /Депозитные бонусы/ }),
	).toBeVisible();
	await page.getByRole("link", { name: /Справочник бонусов/ }).click();
	await expect(page).toHaveURL(/\/bonus-catalog\/?$/);
	await expect(
		page.getByRole("heading", { name: "Справочник бонусов" }),
	).toBeVisible();
	await page.getByText(record.name, { exact: true }).click();
	await expect(page.getByText("Синтетическое условие")).toBeVisible();
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);

	await page.getByRole("combobox", { name: "Проект" }).selectOption("QA");
	await page
		.getByRole("searchbox", { name: "Поиск бонусов" })
		.fill("нет совпадений");
	await page.getByRole("button", { name: "Найти бонусы" }).click();
	await expect(
		page.getByText("По этим фильтрам ничего не найдено"),
	).toBeVisible();
	expect(requests.at(-1)?.searchParams.get("project")).toBe("QA");
	expect(requests.at(-1)?.searchParams.get("search")).toBe("нет совпадений");
});
