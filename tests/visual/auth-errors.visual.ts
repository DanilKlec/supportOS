import { expect, test } from "./fixture";

test.describe("sign-in errors", () => {
	test.use({ visualAuth: "anonymous" });
	test("unconfirmed email explains the problem and resends the confirmation", async ({
		context,
		page,
	}) => {
		const cors = { "Access-Control-Allow-Origin": "http://127.0.0.1:4173" };
		const resent: unknown[] = [];
		await context.route(
			"https://supportos-visual.invalid/auth/v1/token?**",
			(route) =>
				route.fulfill({
					status: 400,
					headers: cors,
					json: {
						code: 400,
						error_code: "email_not_confirmed",
						msg: "Email not confirmed",
					},
				}),
		);
		await context.route(
			"https://supportos-visual.invalid/auth/v1/resend**",
			(route) => {
				resent.push(route.request().postDataJSON());
				return route.fulfill({ headers: cors, json: {} });
			},
		);
		await page.goto("/login");
		await page.getByLabel("Почта или логин").fill("new.agent@example.com");
		await page
			.getByLabel("Пароль", { exact: true })
			.fill("a-long-password-123");
		await page.getByLabel("Пароль", { exact: true }).press("Enter");
		const alert = page.getByRole("alert");
		await expect(alert).toContainText("Почта ещё не подтверждена");
		await expect(alert).not.toContainText("Email not confirmed");
		await alert
			.getByRole("button", { name: "Отправить письмо ещё раз" })
			.click();
		await expect(
			page.getByText("Письмо подтверждения отправлено ещё раз"),
		).toBeVisible();
		expect(resent).toEqual([
			expect.objectContaining({
				type: "signup",
				email: "new.agent@example.com",
			}),
		]);
	});
});
