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
	const dialog = page.getByRole("dialog", { name: "Новая роль" });
	await expect(dialog).toBeVisible();
	await dialog.getByLabel("Код роли").fill("support_senior");
	await dialog.getByLabel("Название роли").fill("Старший саппорт");

	// The page behind the dialog must not jump: a focused hidden checkbox used to
	// scroll the clipped layout container until the whole screen was empty.
	const scrollBefore = await page.evaluate(() =>
		[...document.querySelectorAll("*")]
			.filter((el) => !el.closest("[role=dialog]"))
			.map((el) => el.scrollTop)
			.join(),
	);
	await dialog
		.locator("label.access-permission", {
			hasText: "Управление пользователями",
		})
		.click();
	await expect(
		dialog.getByRole("checkbox", { name: "Управление пользователями" }),
	).toBeChecked();
	await expect(dialog).toBeVisible();
	expect(
		await page.evaluate(() =>
			[...document.querySelectorAll("*")]
				.filter((el) => !el.closest("[role=dialog]"))
				.map((el) => el.scrollTop)
				.join(),
		),
	).toBe(scrollBefore);

	await dialog.getByRole("button", { name: "Сохранить роль" }).click();
	await page.getByRole("button", { name: "Подтвердить изменения" }).click();
	await expect.poll(() => saved.length).toBe(1);
	expect(saved[0]).toMatchObject({
		action: "role.save",
		confirmed: true,
		payload: {
			id: "support_senior",
			name: "Старший саппорт",
			permissions: expect.arrayContaining(["work", "users.manage"]),
		},
	});
});

test("opens an existing role for editing", async ({ page }) => {
	await page.goto("/admin#roles");
	await page.getByRole("button", { name: "Поддержка" }).first().click();
	const dialog = page.getByRole("dialog", {
		name: "Настройка роли · Поддержка",
	});
	await expect(dialog).toBeVisible();
	await expect(dialog.getByLabel("Код роли")).toBeDisabled();
	await expect(dialog.getByLabel("Название роли")).toHaveValue("Поддержка");
	await expect(
		dialog.getByRole("checkbox", { name: "Чтение биндов" }),
	).toBeChecked();
});
