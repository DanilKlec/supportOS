import { accessToken, userId } from "./data";
import { expect, test } from "./fixture";

test.use({ seedAppearance: false });

test("combines activity, plays a test sound and publishes a team announcement", async ({
	context,
	network,
	page,
}, info) => {
	const now = new Date().toISOString();
	await context.addInitScript(
		({ now, userId }) => {
			localStorage.setItem(
				`supportos:notifications:v1:${userId}`,
				JSON.stringify({
					items: [
						{
							key: "chat:42",
							source: "chat",
							title: "Вам назначен диалог",
							stamp: now,
							conversationId: 42,
						},
						{
							key: "mail:demo",
							source: "mail",
							title: "Новое входящее письмо",
							stamp: now,
							mailboxId: "demo",
						},
					],
					read: [],
					delivered: ["chat:42", "mail:demo"],
				}),
			);
			Object.defineProperty(window, "AudioContext", {
				value: class {
					state = "running";
					currentTime = 1;
					destination = {};
					async decodeAudioData(data: ArrayBuffer) {
						// The real sound file was served by the app.
						if (data.byteLength < 1000) throw new Error("not a sound file");
						return {};
					}
					createBufferSource() {
						return {
							connect() {},
							start() {
								document.documentElement.dataset.chimed = "yes";
							},
						};
					}
					createGain() {
						return {
							gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
							connect() {},
						};
					}
				},
			});
		},
		{ now, userId },
	);
	await context.route("**/api/notifications", async (route) => {
		const request = route.request();
		if (request.method() !== "POST") return route.fallback();
		const draft = request.postDataJSON();
		expect(request.headers().authorization).toBe(`Bearer ${accessToken}`);
		expect(draft).toEqual({
			id: expect.any(String),
			title: "График смены",
			message: "Проверьте расписание.",
		});
		await route.fulfill({
			status: 201,
			json: {
				notice: {
					...draft,
					own: true,
					author_name: "Тестовый администратор",
					created_at: now,
				},
			},
		});
	});
	await page.goto("/");
	const bell = page.getByRole("button", { name: /^Уведомления:/ });
	await expect(bell).toHaveAccessibleName("Уведомления: 2 непрочитанных");
	await bell.click();
	const panel = page.getByRole("dialog", { name: "Уведомления" });
	await expect(panel.getByText("Вам назначен диалог")).toBeVisible();
	await expect(panel.getByText("Новое входящее письмо")).toBeVisible();
	await page.screenshot({
		path: info.outputPath("notification-center.png"),
		animations: "disabled",
	});
	await panel.getByRole("button", { name: "Чаты", exact: true }).click();
	await expect(panel.getByText("Новое входящее письмо")).toHaveCount(0);
	await panel.getByRole("button", { name: "Отметить прочитанным" }).click();
	await expect(bell).toHaveAccessibleName("Уведомления: 1 непрочитанных");
	await panel.getByRole("button", { name: "Только непрочитанные" }).click();
	await expect(panel.getByText("Новых уведомлений нет")).toBeVisible();
	await panel.getByRole("button", { name: "Прочитать всё" }).click();
	await expect(bell).toHaveAccessibleName("Уведомления: 0 непрочитанных");
	await panel.getByRole("button", { name: "Настройки уведомлений" }).click();
	await panel
		.getByRole("button", { name: "Прослушать: Сообщение в чате" })
		.click();
	await expect(page.locator("html")).toHaveAttribute("data-chimed", "yes");
	await panel.getByRole("combobox", { name: "Тикеты" }).selectOption("glass");
	await expect
		.poll(() =>
			page.evaluate(() =>
				JSON.parse(
					localStorage.getItem("supportos:notification-sounds") ?? "{}",
				),
			),
		)
		.toMatchObject({ ticket: "glass" });
	await panel.getByRole("combobox", { name: "Почта" }).selectOption("none");
	await expect(
		panel.getByRole("button", { name: "Прослушать: Почта" }),
	).toBeDisabled();
	await panel.locator('input[type="file"]').setInputFiles({
		name: "ding.mp3",
		mimeType: "audio/mpeg",
		buffer: Buffer.alloc(2048, 1),
	});
	await expect(panel.getByText("Свой звук: ding.mp3")).toBeVisible();
	await expect(
		panel.getByRole("combobox", { name: "Назначен чат" }),
	).toHaveValue("custom");
	await page.screenshot({
		path: info.outputPath("custom-sound.png"),
		animations: "disabled",
	});
	await panel.getByRole("button", { name: "Удалить свой звук" }).click();
	await expect(panel.getByText("Свой звук: ding.mp3")).toHaveCount(0);
	await expect(
		panel.getByRole("combobox", { name: "Назначен чат" }),
	).toHaveValue("marimba");
	await panel.getByRole("checkbox", { name: "Звуковой сигнал" }).uncheck();
	await expect(
		panel.getByRole("button", { name: "Прослушать: Сообщение в чате" }),
	).toBeDisabled();
	await expect(
		panel.getByRole("combobox", { name: "Сообщение в чате" }),
	).toBeDisabled();
	await expect
		.poll(() =>
			page.evaluate(() => localStorage.getItem("supportos:chatwoot:sound")),
		)
		.toBe("off");
	await panel.getByRole("button", { name: "Настройки уведомлений" }).click();
	await panel.getByRole("button", { name: "Объявление", exact: true }).click();
	await panel.getByRole("textbox", { name: "Заголовок" }).fill("График смены");
	await panel
		.getByRole("textbox", { name: "Сообщение" })
		.fill("Проверьте расписание.");
	await panel.getByRole("button", { name: "Отправить команде" }).click();
	await expect(panel.getByText("Проверьте расписание.")).toBeVisible();
	await expect(panel.getByText("Тестовый администратор")).toBeVisible();
	expect(network.blocked).toEqual([]);
});

test.describe("support agent", () => {
	test.use({ visualAuth: "support" });

	test("delivers live chat, mail and team updates into the same feed", async ({
		context,
		page,
		network,
	}) => {
		let fresh = false;
		const reads = { chat: 0, mail: 0, team: 0 };
		await page.clock.install();
		await page.addInitScript(() => {
			const root = () => document.documentElement;
			window.addEventListener("supportos:notification-delivered", (event) => {
				const sources = (
					event as CustomEvent<{ events: { source: string }[] }>
				).detail.events.map(({ source }) => source);
				root().dataset.deliveries = [root().dataset.deliveries, ...sources]
					.filter(Boolean)
					.join(",");
			});
		});
		await context.routeWebSocket(
			"wss://supportos-visual.invalid/realtime/v1/websocket?**",
			(socket) => socket.close(),
		);
		await context.route("**/api/chatwoot?**", async (route) => {
			const action = new URL(route.request().url()).searchParams.get("action");
			if (action === "health")
				return route.fulfill({ json: { configured: true } });
			if (action !== "conversations") return route.fallback();
			reads.chat++;
			return route.fulfill({
				json: {
					payload: fresh ? [{ id: 21, status: "open" }] : [],
					hasMore: false,
				},
			});
		});
		await context.route("**/api/mail?**", async (route) => {
			const action = new URL(route.request().url()).searchParams.get("action");
			if (action === "list")
				return route.fulfill({
					json: {
						configured: true,
						admin: false,
						mailboxes: [
							{
								id: "test-mailbox",
								address: "test@example.invalid",
								provider: "gmail",
							},
						],
					},
				});
			if (action !== "stats") return route.fallback();
			reads.mail++;
			return route.fulfill({
				json: {
					stats: [
						{
							id: "test-mailbox",
							unread: fresh ? 1 : 0,
							recentDate: fresh ? 2 : 1,
						},
					],
				},
			});
		});
		await context.route("**/api/notifications", async (route) => {
			reads.team++;
			return route.fulfill({
				json: {
					notices: fresh
						? [
								{
									id: "00000000-0000-4000-8000-000000000100",
									title: "График смены",
									message: "Проверьте расписание.",
									author_name: "Тестовый администратор",
									created_at: new Date().toISOString(),
									own: false,
								},
							]
						: [],
				},
			});
		});
		await page.goto("/");
		const bell = page.getByRole("button", { name: /^Уведомления:/ });
		await expect(bell).toHaveAccessibleName("Уведомления: 0 непрочитанных");
		await page.clock.fastForward(4_000);
		await expect
			.poll(() => Math.min(reads.chat, reads.mail, reads.team))
			.toBeGreaterThan(0);
		fresh = true;
		await page.clock.runFor(90_000);
		await expect(bell).toHaveAccessibleName("Уведомления: 3 непрочитанных");
		const deliveries = await page
			.locator("html")
			.getAttribute("data-deliveries");
		expect(deliveries?.split(",").sort()).toEqual(["chat", "mail", "team"]);
		await bell.click();
		const panel = page.getByRole("dialog", { name: "Уведомления" });
		await expect(panel.getByText("Вам назначен диалог")).toBeVisible();
		await expect(panel.getByText("Новое входящее письмо")).toBeVisible();
		await expect(panel.getByText("test@example.invalid")).toBeVisible();
		await expect(panel.getByText("График смены")).toBeVisible();
		expect(network.blocked).toEqual([]);
	});

	test("reads announcements without access to the composer", async ({
		context,
		page,
		network,
	}) => {
		await context.route("**/api/notifications", async (route) => {
			expect(route.request().method()).toBe("GET");
			await route.fulfill({
				json: {
					notices: [
						{
							id: "00000000-0000-4000-8000-000000000100",
							title: "График смены",
							message: "Проверьте расписание.",
							author_name: "Тестовый администратор",
							created_at: new Date().toISOString(),
							own: false,
						},
					],
				},
			});
		});
		await page.goto("/");
		await page.getByRole("button", { name: /^Уведомления:/ }).click();
		const panel = page.getByRole("dialog", { name: "Уведомления" });
		await panel.getByRole("button", { name: "Команда", exact: true }).click();
		await expect(
			panel.getByRole("heading", { name: "График смены" }),
		).toBeVisible();
		await expect(panel.getByText("Проверьте расписание.")).toBeVisible();
		await expect(
			panel.getByRole("button", { name: "Объявление", exact: true }),
		).toHaveCount(0);
		expect(network.blocked).toEqual([]);
	});
});
