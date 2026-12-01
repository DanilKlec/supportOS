import { expect, test } from "./fixture";

test.use({ seedAppearance: false });

test("shows the shift and opens tools from the dashboard without preloading knowledge", async ({
	page,
	network,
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
	await expect(dock).toHaveCount(0);
	await expect(
		page.getByRole("link", { name: /Спортивные ставки/ }),
	).toHaveCount(0);
	await expect(
		page.getByRole("link", { name: /Калькулятор бонусов/ }),
	).toBeVisible();
	await expect(
		page.getByRole("link", { name: /Почты проектов/ }),
	).toBeVisible();
	const homeLogo = page.getByRole("link", { name: "SupportOS — на главную" });
	await expect(homeLogo).toBeVisible();
	const help = page.getByRole("navigation", { name: "Справка" });
	await expect(
		help.getByRole("link", { name: "Мануал по работе" }),
	).toBeInViewport();
	await expect(
		help.getByRole("link", { name: "Настройка 2FA" }),
	).toBeInViewport();
	await page.screenshot({ path: info.outputPath("dashboard.png") });
	await page.getByRole("link", { name: /База знаний/ }).click();
	await expect(page).toHaveURL(/\/binds\/?$/);
	await expect(dock.getByRole("link", { name: "Калькулятор" })).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Пространство биндов" }),
	).toBeVisible();
	await expect
		.poll(() => network.reads.has("/api/binds?action=workspace"))
		.toBe(true);
	await homeLogo.click();
	await expect(page).toHaveURL("/");
	await expect(
		page.getByRole("heading", { name: "Главная", exact: true }),
	).toBeVisible();
	await page.getByRole("link", { name: /Помощник ответа/ }).click();
	await expect(page).toHaveURL("/assistant#composer-answer");
	await expect(
		page.getByRole("heading", { name: "Помощник ответа", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Пространство биндов" }),
	).toHaveCount(0);
	await expect(
		page.getByRole("textbox", { name: "Сообщение клиента" }),
	).toBeVisible();
	await expect(
		page.getByRole("link", { name: "Мануал", exact: true }),
	).toHaveAttribute("href", "/manual");
	await homeLogo.click();
	await help.getByRole("link", { name: "Мануал по работе" }).click();
	await expect(page).toHaveURL("/manual");
	await expect(
		page.getByRole("heading", { name: "Мануал SupportOS" }),
	).toBeVisible();
	const setup = page.getByRole("region", { name: "Настройка 2FA" });
	await expect(setup.getByText(/Введите шестизначный код/)).toBeVisible();
	await expect(
		setup.getByRole("link", { name: "Отдельная инструкция по 2FA" }),
	).toHaveAttribute("href", "/2fa.html");
	await homeLogo.click();
	await help.getByRole("link", { name: "Настройка 2FA" }).click();
	await expect(page).toHaveURL("/2fa.html");
	await expect(
		page.getByRole("heading", { name: "Как настроить 2FA" }),
	).toBeVisible();
	await page.goto("/binds#composer-translate");
	await expect(page).toHaveURL("/assistant#composer-translate");
	await expect(
		page.getByRole("button", { name: "Перевод", exact: true }),
	).toHaveAttribute("aria-pressed", "true");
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

test.describe("2FA setup before sign-in", () => {
	test.use({ visualAuth: "anonymous" });

	test("opens the 2FA instructions independently from the sign-in page", async ({
		page,
	}) => {
		await page.goto("/login");
		const instructions = page.getByRole("link", { name: "Как настроить 2FA" });
		await expect(instructions).toBeVisible();
		const [guide] = await Promise.all([
			page.waitForEvent("popup"),
			instructions.click(),
		]);
		await expect(guide).toHaveURL("/2fa.html");
		await expect(
			guide.getByRole("heading", { name: "Как настроить 2FA" }),
		).toBeVisible();
		await expect(
			guide.getByRole("link", { name: "Google Play" }),
		).toBeVisible();
		await expect(guide.getByRole("link", { name: "App Store" })).toBeVisible();
	});
});
