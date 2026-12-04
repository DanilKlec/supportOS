import { expect, test } from "./fixture";

// The bonus page loads live currency rates from public APIs.
test.beforeEach(async ({ page }) => {
	await page.route(
		/^https:\/\/(api\.frankfurter\.dev|open\.er-api\.com)\//,
		(route) =>
			route.fulfill({
				json: { base: "USD", result: "success", rates: { USD: 1 } },
			}),
	);
});

// Bonuses and the calculator share /bonuses and differ only by hash: exactly
// one of them may be marked as the current page.
for (const [path, current] of [
	["/bonuses", "Бонусы"],
	["/bonuses#calculator", "Калькулятор"],
] as const) {
	test(`dock marks only ${current} on ${path}`, async ({
		page,
		network: _network,
	}) => {
		await page.goto(path);
		const dock = page.getByRole("navigation", { name: "Рабочие справочники" });
		await expect(dock.getByRole("link", { name: current })).toHaveAttribute(
			"aria-current",
			"page",
		);
		await expect(dock.locator('[aria-current="page"]')).toHaveCount(1);
	});
}

for (const [path, current] of [
	["/bonuses#content", "Бонусы"],
	["/bonuses#content-calculator", "Калькулятор"],
] as const) {
	test(`content navigation marks only ${current} on ${path}`, async ({
		page,
		network: _network,
		isMobile,
	}) => {
		test.skip(isMobile, "The content sidebar is desktop only");
		await page.goto(path);
		const nav = page.getByRole("navigation", { name: "Контент" }).first();
		await expect(nav.getByRole("link", { name: current })).toHaveAttribute(
			"aria-current",
			"page",
		);
		await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
	});
}
