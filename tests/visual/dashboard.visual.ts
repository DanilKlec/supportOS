import { expect, test } from "./fixture";

test.use({ seedAppearance: false });

test("shows the shift and opens tools from the dashboard without preloading knowledge", async ({
	page,
	network,
	isMobile,
}, info) => {
	await page.goto("/");
	await expect(
		page.getByRole("heading", { name: "Главная", exact: true }),
	).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("data-palette", "glass");
	await expect(page.locator("html")).toHaveCSS("--color-accent", "#60a5fa");
	const summary = page.getByRole("region", { name: "Состояние смены" });
	await expect(summary.getByText("18", { exact: true })).toBeVisible();
	await expect(summary.getByText("6", { exact: true })).toBeVisible();
	await page.waitForLoadState("networkidle");
	expect(network.reads.has("/api/binds?action=workspace")).toBe(false);
	const dock = page.getByRole("navigation", { name: "Рабочие справочники" });
	await expect(dock.getByRole("link", { name: "Калькулятор" })).toBeVisible();
	await expect(
		page.getByRole("link", { name: /Калькулятор бонусов/ }),
	).toBeVisible();
	await expect(
		page.getByRole("link", { name: /Почты проектов/ }),
	).toBeVisible();
	if (!isMobile)
		await expect(
			page
				.getByRole("navigation", { name: "Пространства" })
				.getByRole("link", { name: "Главная" })
				.locator("svg"),
		).toBeVisible();
	await page.screenshot({ path: info.outputPath("dashboard.png") });
	await page.getByRole("link", { name: /База знаний/ }).click();
	await expect(page).toHaveURL(/\/binds\/?$/);
	await expect(
		page.getByRole("heading", { name: "Пространство биндов" }),
	).toBeVisible();
	await expect
		.poll(() => network.reads.has("/api/binds?action=workspace"))
		.toBe(true);
});

test.describe("operator dashboard", () => {
	test.use({ visualAuth: "support" });

	test("shows work and reference tools available to the operator", async ({
		page,
	}) => {
		await page.goto("/");
		await expect(
			page.getByRole("link", { name: "Открыть чаты" }),
		).toBeVisible();
		await expect(
			page.getByRole("link", { name: /Контроль качества/ }),
		).toHaveCount(0);
		await expect(
			page.getByRole("link", { name: /Администрирование/ }),
		).toHaveCount(0);
	});
});
