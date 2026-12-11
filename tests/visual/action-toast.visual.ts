import { users } from "./data";
import { expect, test } from "./fixture";

test("invitation feedback floats without moving the security cards or adding a notification", async ({
	page,
}) => {
	const user = users[0];
	const warning =
		"Не удалось отправить приглашение. Проверьте подключение почтового ящика.";
	let attempt = 0;
	await page.route("**/api/accounts?action=invitation&*", (route) =>
		route.fulfill({ json: { pending: true, canResend: true, sentAt: null } }),
	);
	await page.route("**/api/accounts?action=users", async (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		expect(route.request().postDataJSON()).toMatchObject({
			action: "user.invite.resend",
			id: user.id,
		});
		attempt++;
		await route.fulfill({
			json: attempt === 1 ? { invited: true } : { invited: false, warning },
		});
	});
	await page.goto(`/people/${user.id}`);
	await page.getByRole("tab", { name: "Безопасность", exact: true }).click();
	const resend = page.getByRole("button", { name: "Повторить приглашение" });
	const cards = page.locator(
		".staff-profile-grid--security > .staff-profile-card",
	);
	await expect(resend).toBeVisible();
	await expect(cards).toHaveCount(2);
	await expect(page.locator("html")).toHaveJSProperty(
		"scrollWidth",
		await page.evaluate(() => document.documentElement.clientWidth),
	);
	const before = await cards.evaluateAll((els) =>
		els.map((el) => ({
			x: el.getBoundingClientRect().x + window.scrollX,
			y: el.getBoundingClientRect().y + window.scrollY,
			width: el.getBoundingClientRect().width,
		})),
	);
	const send = async () => {
		await resend.click();
		await page.getByRole("button", { name: "Отправить письмо" }).click();
	};
	await send();
	const toast = page
		.locator(".app-toast")
		.filter({ hasText: "Приглашение отправлено на почту." });
	await expect(toast).toBeInViewport();
	await expect(toast.locator('[data-tone="success"]')).toBeVisible();
	await expect(page.locator(".staff-profile-grid--security")).not.toContainText(
		"Приглашение отправлено на почту.",
	);
	expect(
		await cards.evaluateAll((els) =>
			els.map((el) => ({
				x: el.getBoundingClientRect().x + window.scrollX,
				y: el.getBoundingClientRect().y + window.scrollY,
				width: el.getBoundingClientRect().width,
			})),
		),
	).toEqual(before);
	await toast.getByRole("button", { name: "Закрыть уведомление" }).click();
	await expect(toast).toHaveCount(0);

	await send();
	const failed = page.locator(".app-toast").filter({ hasText: warning });
	await expect(failed.locator('[data-tone="error"]')).toBeVisible();
	await expect(toast).toHaveCount(0);

	const bell = page.getByRole("button", { name: /^Уведомления:/ });
	await expect(bell).toHaveAccessibleName("Уведомления: 0 непрочитанных");
	await bell.click();
	const center = page.getByRole("dialog", { name: "Уведомления" });
	await expect(center).toBeVisible();
	await expect(center).not.toContainText("Приглашение отправлено");
	await expect(center).not.toContainText(warning);
});
