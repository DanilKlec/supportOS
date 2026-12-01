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
	const header = page.getByRole("banner");
	const homeLogo = header.getByRole("link", { name: "SupportOS — на главную" });
	await expect(homeLogo).toBeVisible();
	await expect(header.getByRole("link")).toHaveCount(1);
	const sections = page.getByRole("region", { name: "Команда и управление" });
	await expect(
		sections.getByRole("link", { name: /Контроль качества/ }),
	).toBeVisible();
	await expect(
		sections.getByRole("link", { name: /Администрирование/ }),
	).toBeVisible();
	const account = header.getByRole("button", { name: "Меню аккаунта" });
	if (!isMobile) {
		const searchBounds = await header
			.getByRole("textbox", { name: "Глобальный поиск" })
			.boundingBox();
		const notificationBounds = await header
			.getByRole("button", { name: /^Уведомления:/ })
			.boundingBox();
		if (!searchBounds || !notificationBounds)
			throw new Error("Header controls are missing");
		expect(searchBounds.x + searchBounds.width).toBeLessThan(
			notificationBounds.x,
		);
	}
	await expect(
		header.getByRole("button", { name: "Выйти из аккаунта" }),
	).toHaveCount(0);
	await account.click();
	await expect(
		header.getByRole("button", { name: "Выйти из аккаунта" }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(account).toBeFocused();
	await account.blur();
	const help = page.getByRole("region", { name: "Справка" });
	await expect(
		page.getByRole("banner").getByRole("link", { name: /Мануал/ }),
	).toHaveCount(0);
	await expect(
		page.getByRole("link", { name: /Помощник ответа|Подготовить ответ/ }),
	).toHaveCount(0);
	await expect(
		help.getByRole("link", { name: "Мануал по работе" }),
	).toBeInViewport();
	await expect(help.getByRole("link")).toHaveCount(1);
	await expect(page.locator('a[href="/2fa.html"]')).toHaveCount(0);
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
	if (isMobile) {
		await header.getByRole("button", { name: "Поиск", exact: true }).click();
		const searchDialog = page.getByRole("dialog", { name: "Поиск материалов" });
		await expect(
			searchDialog.getByRole("textbox", { name: "Глобальный поиск" }),
		).toBeFocused();
		expect((await searchDialog.boundingBox())?.height).toBe(
			page.viewportSize()?.height,
		);
		await searchDialog.getByRole("button", { name: "Закрыть поиск" }).click();
	}
	await page.getByRole("button", { name: "Открыть меню пространства" }).click();
	await expect(
		page.getByRole("dialog", { name: "Разделы и инструменты" }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await help.getByRole("link", { name: "Мануал по работе" }).click();
	await expect(page).toHaveURL("/manual");
	await expect(
		page.getByRole("heading", { name: "Мануал SupportOS" }),
	).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Помощник ответа" }),
	).toHaveCount(0);
	const setup = page.getByRole("region", { name: "Настройка 2FA" });
	await expect(setup.getByText(/Введите шестизначный код/)).toBeVisible();
	await expect(setup.getByRole("link", { name: "Google Play" })).toBeVisible();
	await expect(setup.getByRole("link", { name: "App Store" })).toBeVisible();
	await expect(page.locator('a[href="/2fa.html"]')).toHaveCount(0);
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
