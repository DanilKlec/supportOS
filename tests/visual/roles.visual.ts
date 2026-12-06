import { expect, test } from "./fixture";

test("creates a role: picking permissions keeps the screen and saves them", async ({
	page,
}) => {
	const saved: unknown[] = [];
	await page.route("**/api/accounts?action=users", async (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		saved.push(route.request().postDataJSON());
		await route.fulfill({
			json: { ok: true },
			headers: { "Access-Control-Allow-Origin": "http://127.0.0.1:4173" },
		});
	});
	await page.goto("/admin#roles");
	await page.getByRole("button", { name: "Создать роль" }).click();
	const dialog = page.locator(".roles-form");
	await expect(
		dialog.getByRole("heading", { name: "Новая роль" }),
	).toBeVisible();
	await dialog.getByLabel("Код роли").fill("support_senior");
	await dialog.getByLabel("Название").first().fill("Старший саппорт");
	await dialog.getByLabel(/Уровень в иерархии/).fill("15");

	// Picking a permission must not throw the page away: a focused hidden
	// checkbox used to scroll the clipped layout until the screen was empty.
	const option = dialog.locator("label.access-permission", {
		hasText: "Управление пользователями",
	});
	await option.click();
	await expect(
		dialog.getByRole("checkbox", { name: "Управление пользователями" }),
	).toBeChecked();
	await expect(option).toBeInViewport();

	await dialog.getByRole("button", { name: "Сохранить роль" }).click();
	await page.getByRole("button", { name: "Подтвердить изменения" }).click();
	await expect.poll(() => saved.length).toBe(1);
	expect(saved[0]).toMatchObject({
		action: "role.save",
		confirmed: true,
		payload: {
			id: "support_senior",
			name: "Старший саппорт",
			level: 15,
			permissions: expect.arrayContaining(["work", "users.manage"]),
		},
	});
});

test("shows the role ladder and opens a lower role for editing", async ({
	page,
}) => {
	await page.goto("/admin#roles");
	const ladder = page.getByRole("navigation", { name: "Иерархия ролей" });
	await expect(ladder.locator("li strong")).toHaveText([
		"Администратор",
		"Контроль качества",
		"Поддержка",
	]);
	// Your own role stays read-only.
	await expect(page.locator(".roles-view")).toContainText(
		"Эту роль можно только просмотреть",
	);
	await ladder.getByRole("button", { name: /Поддержка/ }).click();
	const form = page.locator(".roles-form");
	await expect(form.getByLabel("Код роли")).toBeDisabled();
	await expect(form.getByLabel("Название").first()).toHaveValue("Поддержка");
	await expect(form.getByLabel(/Уровень в иерархии/)).toHaveValue("10");
	await expect(
		form.getByRole("checkbox", { name: "Чтение биндов" }),
	).toBeChecked();
});
