import { expect, test } from "./fixture";

test("a failed access change shows the error in the corner, not in the notification center", async ({
	page,
}, info) => {
	await page.route("**/api/accounts?action=users", async (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		await route.fulfill({
			status: 403,
			json: { error: "Нет права изменять эти доступы" },
			headers: { "Access-Control-Allow-Origin": "http://127.0.0.1:4173" },
		});
	});
	await page.goto("/admin#roles");
	await page.getByRole("button", { name: "Создать роль" }).click();
	const dialog = page.locator(".roles-form");
	await dialog.getByLabel("Код роли").fill("support_senior");
	await dialog.getByLabel("Название").first().fill("Старший саппорт");
	await dialog.getByLabel(/Уровень в иерархии/).fill("15");
	await dialog.getByRole("button", { name: "Сохранить роль" }).click();
	await page.getByRole("button", { name: "Подтвердить изменения" }).click();

	const toast = page.locator('.app-toast[data-variant="error"]');
	await expect(toast).toContainText("Нет права изменять эти доступы");
	await expect(toast).toBeInViewport();
	const box = await toast.boundingBox();
	expect(box?.height).toBeLessThanOrEqual(56);
	await page.screenshot({
		path: info.outputPath("error-toast.png"),
		animations: "disabled",
	});

	// Errors never become notifications.
	const bell = page.getByRole("button", { name: /^Уведомления:/ });
	await expect(bell).toHaveAccessibleName("Уведомления: 0 непрочитанных");
	await bell.click();
	const panel = page.getByRole("dialog", { name: "Уведомления" });
	await expect(panel).toBeVisible();
	await expect(panel).not.toContainText("Нет права изменять эти доступы");
	await page.keyboard.press("Escape");

	await toast.getByRole("button", { name: "Закрыть уведомление" }).click();
	await expect(toast).toHaveCount(0);
});
