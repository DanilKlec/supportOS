import { accessToken, fixedTime } from "./data";
import { expect, test } from "./fixture";

test.use({ visualAuth: "support" });

test("shows departments and workloads, sends with a VIP profile and hands off the chat", async ({
	page,
	context,
}, info) => {
	let transferred = false;
	let replied = false;
	const conversation = {
		id: 21,
		inbox_id: 2,
		team_id: 7,
		status: "open",
		created_at: Date.parse(fixedTime) / 1000,
		meta: {
			sender: { name: "Игрок 21" },
			assignee: { id: 12, name: "Оператор" },
		},
		access: {
			read: true,
			write: true,
			note: true,
			take: false,
			seeIp: false,
			transfer: true,
		},
	};
	await context.routeWebSocket(
		"wss://supportos-visual.invalid/realtime/v1/websocket?**",
		(socket) => socket.close(),
	);
	await context.route("**/api/chatwoot?**", (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (request.headers().authorization !== `Bearer ${accessToken}`)
			return route.fallback();
		switch (url.searchParams.get("action")) {
			case "health":
				return route.fulfill({ json: { configured: true } });
			case "agents":
				return route.fulfill({
					json: {
						agents: [],
						teams: [],
						inboxes: [{ id: 2, name: "Тестовый проект" }],
						presence: [],
					},
				});
			case "presence":
				return route.fulfill({ json: { current: { accepting: true } } });
			case "conversation-counts":
				return route.fulfill({
					json: { mineCount: Number(!transferred), queueCount: 0 },
				});
			case "conversations":
				return route.fulfill({
					json: {
						payload:
							!transferred && url.searchParams.get("scope") === "mine"
								? [conversation]
								: [],
						hasMore: false,
					},
				});
			case "conversation":
				return transferred
					? route.fulfill({ status: 403, json: { error: "Диалог передан" } })
					: route.fulfill({ json: conversation });
			case "messages":
				return route.fulfill({
					json: {
						payload: replied
							? [
									{
										id: 47,
										content: "Здравствуйте!",
										message_type: 1,
										sender: { name: "Алиса" },
									},
								]
							: [],
					},
				});
			case "vip-reply-profiles":
				return route.fulfill({
					json: { profiles: [{ id: 93, name: "Алиса", teamId: 7 }] },
				});
			case "message":
				expect(request.postDataJSON()).toMatchObject({
					conversationId: 21,
					content: "Здравствуйте!",
					vipAgentId: 93,
				});
				replied = true;
				return route.fulfill({ json: { id: 47 } });
			case "labels":
			case "custom-attributes":
				return route.fulfill({ json: { payload: [] } });
			case "coaching-notes":
				return route.fulfill({ json: { notes: [] } });
			case "transfer-targets":
				return route.fulfill({
					json: {
						assigneeId: 12,
						targets: [
							{
								id: 13,
								name: "Мария",
								departments: [{ id: 7, name: "VIP", vip: true }],
								online: true,
								accepting: true,
								activeChats: 1,
								limit: 4,
							},
							{
								id: 14,
								name: "Алексей",
								departments: [{ id: 8, name: "Support", vip: false }],
								online: false,
								accepting: false,
								activeChats: 0,
								limit: 4,
							},
						],
					},
				});
			case "transfer":
				expect(request.postDataJSON()).toEqual({
					conversationId: 21,
					assigneeId: 13,
					expectedAssigneeId: 12,
					teamId: 7,
				});
				transferred = true;
				return route.fulfill({ json: { id: 13 } });
			default:
				return route.fallback();
		}
	});
	await page.goto("/inbox");
	const list = page.getByRole("complementary", { name: "Список диалогов" });
	const chat = list.getByRole("button", { name: /Игрок 21/ });
	await chat.click();
	const sender = page.getByRole("combobox", { name: "Имя для ответа" });
	await expect(sender).toHaveValue("");
	await sender.selectOption("93");
	await page
		.getByRole("textbox", { name: "Ответ игроку" })
		.fill("Здравствуйте!");
	await page
		.getByRole("button", { name: "Отправить игроку", exact: true })
		.click();
	await expect.poll(() => replied).toBe(true);
	await page.getByRole("button", { name: "Передать чат", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Передать чат #21" });
	await expect(
		dialog.getByRole("button", { name: "Передать", exact: true }),
	).toBeDisabled();
	await expect(
		dialog.getByText("Онлайн · Приём включён · 1/4 чатов"),
	).toBeVisible();
	await expect(
		dialog.getByText("Support", { exact: true }).last(),
	).toBeVisible();
	await dialog.getByRole("combobox", { name: "Команда" }).selectOption("7");
	await dialog.getByRole("searchbox", { name: "Найти агента" }).fill("vip");
	await expect(dialog.getByRole("radio", { name: "Алексей" })).toHaveCount(0);
	await dialog.getByText("Мария", { exact: true }).click();
	await expect(dialog.getByRole("radio", { name: "Мария" })).toBeChecked();
	await page.screenshot({
		path: info.outputPath("chat-transfer.png"),
		animations: "disabled",
	});
	expect(transferred).toBe(false);
	await dialog.getByRole("button", { name: "Передать · Мария" }).click();
	await expect(page.getByText("Чат передан · Мария")).toBeVisible();
	await expect(chat).toHaveCount(0);
	await expect(page.getByRole("region", { name: "Чат #21" })).toHaveCount(0);
});

test.describe("chat administrator", () => {
	test.use({ visualAuth: "admin" });

	test("creates a VIP team and connects a separate profile with a token", async ({
		page,
		context,
	}) => {
		let vipCreated = false;
		let linked = false;
		const token = "test-token-for-vip-profile";
		await context.routeWebSocket(
			"wss://supportos-visual.invalid/realtime/v1/websocket?**",
			(socket) => socket.close(),
		);
		await context.route("**/api/chatwoot?**", (route) => {
			const request = route.request();
			const action = new URL(request.url()).searchParams.get("action");
			if (request.headers().authorization !== `Bearer ${accessToken}`)
				return route.fallback();
			switch (action) {
				case "health":
					return route.fulfill({
						json: { configured: true, capabilities: { manageProjects: true } },
					});
				case "agents":
					return route.fulfill({
						json: {
							agents: [
								{ id: 12, role: "agent", name: "Оператор" },
								{
									id: 93,
									role: "agent",
									name: "Профиль VIP",
									available_name: "Алиса",
								},
							],
							teams: [],
							inboxes: [],
							presence: [],
						},
					});
				case "presence":
					return route.fulfill({ json: { current: { accepting: true } } });
				case "conversation-counts":
					return route.fulfill({ json: { mineCount: 0, queueCount: 0 } });
				case "conversations":
				case "labels":
				case "custom-attributes":
					return route.fulfill({ json: { payload: [] } });
				case "chat-team":
					if (request.method() === "POST") {
						expect(request.postDataJSON().name).toBe("VIP");
						vipCreated = true;
						return route.fulfill({ json: { id: 7, name: "VIP" } });
					}
					return route.fulfill({
						json: {
							payload: [
								{ id: 8, name: "Support" },
								...(vipCreated ? [{ id: 7, name: "VIP" }] : []),
							],
						},
					});
				case "vip-profiles":
					if (request.method() === "POST") {
						expect(request.postDataJSON()).toEqual({
							teamId: 7,
							operatorAgentId: 12,
							vipAgentId: 93,
							token,
						});
						linked = true;
						return route.fulfill({ json: { ok: true } });
					}
					return route.fulfill({
						json: {
							platformConfigured: false,
							memberIds: [12, 93],
							profiles: linked
								? [{ operator_agent_id: 12, vip_agent_id: 93 }]
								: [],
						},
					});
				default:
					return route.fallback();
			}
		});
		await page.goto("/inbox");
		await page
			.getByRole("button", { name: "Настройки чатов", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Команды и теги", exact: true })
			.click();
		const dialog = page.getByRole("dialog", { name: "Команды и теги" });
		await dialog.getByRole("button", { name: "VIP", exact: true }).click();
		await dialog.getByRole("button", { name: "Создать", exact: true }).click();
		await dialog
			.getByRole("complementary")
			.getByRole("button", { name: "VIP", exact: true })
			.click();
		await dialog
			.getByRole("button", { name: "VIP-профили", exact: true })
			.click();
		await dialog.getByLabel("Сотрудник").selectOption("12");
		await dialog.getByLabel("Отдельный VIP-профиль").selectOption("93");
		const link = dialog.getByRole("button", { name: "Связать профили" });
		await expect(link).toBeDisabled();
		await dialog.getByLabel(/API-токен отдельного профиля/).fill(token);
		await link.click();
		await expect(dialog.getByText(/Оператор →/)).toBeVisible();
		await expect(dialog.getByLabel(/API-токен отдельного профиля/)).toHaveValue(
			"",
		);
	});
});
