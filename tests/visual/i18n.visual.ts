import { authUser } from "./data";
import { expect, test } from "./fixture";

test("an agent switches the interface to English and back", async ({
	page,
}) => {
	const saved: unknown[] = [];
	await page.route("https://supportos-visual.invalid/auth/v1/user", (route) => {
		if (route.request().method() !== "PUT") return route.fallback();
		const body = route.request().postDataJSON();
		saved.push(body.data);
		return route.fulfill({
			json: { ...authUser, user_metadata: body.data },
			headers: {
				"Access-Control-Allow-Origin": "http://127.0.0.1:4173",
			},
		});
	});
	await page.goto("/settings#appearance");
	const select = page.getByLabel("Язык интерфейса");
	await expect(select).toHaveValue("ru");
	await select.selectOption("en");
	await expect(page.locator("html")).toHaveAttribute("lang", "en");
	const english = page.getByLabel("Interface language");
	await expect(english).toHaveValue("en");
	await expect(page.getByText("Accent color", { exact: true })).toBeVisible();

	await page.goto("/");
	await expect(
		page.getByRole("heading", { name: "Home", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("region", { name: "Shift status" }),
	).toBeVisible();
	if (process.env.I18N_SHOTS)
		await page.screenshot({ path: `${process.env.I18N_SHOTS}/home-en.png` });

	await page.goto("/settings#appearance");
	await expect(page.getByLabel("Interface language")).toBeVisible();
	if (process.env.I18N_SHOTS)
		await page.screenshot({
			path: `${process.env.I18N_SHOTS}/settings-en.png`,
		});
	await page.getByLabel("Interface language").selectOption("ru");
	await expect(page.locator("html")).toHaveAttribute("lang", "ru");
	await expect(page.getByLabel("Язык интерфейса")).toHaveValue("ru");
	// The choice is saved to the agent's account, not only this browser.
	expect(saved).toEqual([{ ui_locale: "en" }, { ui_locale: "ru" }]);
});
