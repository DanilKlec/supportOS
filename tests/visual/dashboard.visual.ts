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
	await expect(page.locator("html")).toHaveCSS("--color-accent", "#c4c4cb");
	await expect(page.locator(".dashboard-hero")).toHaveCSS("background-image", /linear-gradient.*linear-gradient/);
	await expect(page.locator(".dashboard-card-description").first()).toHaveCSS("color", "rgb(204, 205, 213)");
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
	const account = header.getByRole("button", { name: /меню аккаунта/i });
	const viewport = page.viewportSize();
	const brandBounds = await homeLogo.boundingBox();
	const accountBounds = await account.boundingBox();
	if (!viewport || !brandBounds || !accountBounds)
		throw new Error("Header bounds are missing");
	expect(brandBounds.x).toBeLessThanOrEqual(42);
	expect(
		viewport.width - accountBounds.x - accountBounds.width,
	).toBeLessThanOrEqual(42);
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
		if (viewport.width >= 1440) {
			expect(
				Math.abs(searchBounds.x + searchBounds.width / 2 - viewport.width / 2),
			).toBeLessThan(2);
		}
	}
	await expect(
		header.getByRole("button", { name: "Выйти из аккаунта" }),
	).toHaveCount(0);
	await account.click();
	const profile = header.getByRole("navigation", {
		name: "Настройки аккаунта",
	});
	await expect(profile.getByRole("link", { name: "Профиль" })).toHaveAttribute(
		"href",
		/\/settings\/?$/,
	);
	await expect(
		profile.getByRole("link", { name: "Безопасность" }),
	).toHaveAttribute("href", /#security$/);
	await expect(
		profile.getByRole("link", { name: "Устройства" }),
	).toHaveAttribute("href", /#sessions$/);
	await expect(
		profile.getByRole("link", { name: "Импорт и экспорт" }),
	).toHaveAttribute("href", /#data$/);
	await page.screenshot({
		path: info.outputPath("account-menu.png"),
		animations: "disabled",
	});
	await expect(
		header.getByRole("button", { name: "Выйти из аккаунта" }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(account).toBeFocused();
	await account.blur();
	await account.click();
	await profile.getByRole("link", { name: "Оформление" }).click();
	await expect(page).toHaveURL(/\/settings\/?#appearance$/);
	await expect(
		page.getByRole("heading", { name: "Оформление", exact: true }),
	).toBeVisible();
	await homeLogo.click();
	await expect(page).toHaveURL("/");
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
	const tools = page.getByRole("button", {
		name: "Меню пространства",
		exact: true,
	});
	await tools.click();
	const workspace = page.getByRole("region", { name: "Разделы и инструменты" });
	await expect(workspace).toBeVisible();
	await expect(workspace.getByRole("link", { name: "Бинды" })).toBeVisible();
	const triggerBox = await tools.boundingBox();
	const workspaceBox = await workspace.boundingBox();
	if (!triggerBox || !workspaceBox)
		throw new Error("Workspace bounds are missing");
	expect(workspaceBox.y).toBeGreaterThanOrEqual(
		triggerBox.y + triggerBox.height,
	);
	expect(workspaceBox.x + workspaceBox.width).toBeLessThanOrEqual(
		viewport.width,
	);
	await workspace.getByRole("searchbox").fill("Калькулятор");
	await expect(workspace.getByRole("link", { name: "Бинды" })).toHaveCount(0);
	await expect(
		workspace.getByRole("link", { name: "Калькулятор бонусов" }),
	).toBeVisible();
	await workspace.getByRole("searchbox").clear();
	await page.screenshot({
		path: info.outputPath("workspace-menu.png"),
		animations: "disabled",
	});
	await page.keyboard.press("Escape");
	await expect(workspace).toBeHidden();
	await expect(tools).toBeFocused();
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

	test("opens notification preferences and workspace controls from the account", async ({
		page,
	}) => {
		await page.goto("/");
		const account = page.getByRole("button", { name: /меню аккаунта/i });
		const header = page.getByRole("banner");
		await account.click();
		await header.getByRole("button", { name: "Настройки уведомлений" }).click();
		const notifications = page.getByRole("dialog", { name: "Уведомления" });
		await expect(
			notifications.getByRole("checkbox", { name: "Звуковой сигнал" }),
		).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(notifications).toBeHidden();
		await expect(account).toBeFocused();
		await account.click();
		await header.getByRole("button", { name: "Рабочий вид" }).click();
		await expect(
			page.getByRole("dialog", { name: "Рабочий вид" }),
		).toBeVisible();
		await page.keyboard.press("Escape");
		await account.click();
		await header.getByRole("button", { name: "Горячие клавиши" }).click();
		await expect(
			page.getByRole("dialog", { name: "Горячие клавиши" }),
		).toBeVisible();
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
