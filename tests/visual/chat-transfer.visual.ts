import { accessToken, fixedTime } from "./data";
import { expect, test } from "./fixture";

test.use({ visualAuth: "support" });

test("shows departments and workloads, sends with a VIP profile and hands off the chat", async ({
	page,
	context,
}, info) => {
	let transferred = false;
	let replied = false;
	let picked = false;
	let name = "";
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
										sender: { name },
									},
								]
							: [],
					},
				});
			case "vip-reply-profiles":
				if (request.method() === "PUT") {
					const changes = request.postDataJSON();
					expect(changes.vipAgentId).toBe(93);
					if (!name) expect(changes.avatar).toBe("iVBORw0KGgo=");
					name = changes.displayName;
					return route.fulfill({
						json: { id: 93, name, avatar: "", ready: true },
					});
				}
				return route.fulfill({
					json: {
						profiles: [
							{
								id: 93,
								name: name || "VIP",
								teamId: 7,
								ready: Boolean(name),
								locked: picked,
							},
							{ id: 94, name: "Виктор", teamId: 7, ready: true },
						],
					},
				});
			case "agent-profile":
				return route.fulfill({
					json: {
						name: "Оператор",
						displayName: "Оператор",
						avatarUrl: "",
						connection: "managed",
					},
				});
			case "vip-chat-identity":
				if (request.method() === "POST") {
					expect(request.postDataJSON()).toEqual({
						conversationId: 21,
						profileId: 93,
					});
					picked = true;
					return route.fulfill({ json: { identity: { profileId: 93 } } });
				}
				return route.fulfill({
					json: { eligible: true, identity: picked ? { profileId: 93 } : null },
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
	await page
		.getByRole("button", { name: "Профиль агента", exact: true })
		.click();
	await page.getByRole("button", { name: "VIP-профили", exact: true }).click();
	const profiles = page.getByRole("region", { name: "Профили для чатов" });
	await profiles.getByRole("button", { name: "Задать имя и фото" }).click();
	await profiles.getByLabel("Имя для клиентов").fill("Алиса");
	await profiles.getByLabel("Фото профиля").setInputFiles({
		name: "profile.png",
		mimeType: "image/png",
		buffer: Buffer.from("iVBORw0KGgo=", "base64"),
	});
	await profiles
		.getByRole("button", { name: "Сохранить", exact: true })
		.click();
	await expect(profiles.getByText("Алиса")).toBeVisible();
	await page.getByRole("button", { name: "Закрыть профиль" }).click();
	const list = page.getByRole("complementary", { name: "Список диалогов" });
	const chat = list.getByRole("button", { name: /Игрок 21/ });
	await chat.click();
	const chooser = page.getByRole("dialog", {
		name: "Выберите профиль для чата #21",
	});
	await expect(chooser.getByRole("radio", { name: "Виктор" })).toBeVisible();
	await chooser.getByText("Алиса", { exact: true }).click();
	await chooser
		.getByRole("textbox", { name: "VIP-имя для клиентов" })
		.fill("Марина");
	await chooser.getByRole("button", { name: "Войти в чат" }).click();
	await expect(chooser).toBeHidden();
	await page.reload();
	await chat.click();
	await expect(page.getByText("Марина", { exact: true })).toBeVisible();
	await expect(chooser).toBeHidden();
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

test("asks the receiving VIP to choose a profile as soon as a chat is assigned", async ({
	page,
	context,
}) => {
	const existing = {
		id: 20,
		inbox_id: 2,
		team_id: 8,
		status: "open",
		meta: { sender: { name: "Открытый чат" }, assignee: { id: 12 } },
		access: { read: true, write: true, note: true, take: false, seeIp: false },
	};
	const incoming = { ...existing, id: 21, team_id: 7, meta: {
		...existing.meta, sender: { name: "Переданный чат" },
	} };
	let transferred = false;
	let chosen: number | null = null;
	const createdProfiles: Array<{ id: number; teamId: number; name: string }> = [];
	await context.routeWebSocket(
		"wss://supportos-visual.invalid/realtime/v1/websocket?**",
		(socket) => socket.close(),
	);
	await context.route("**/api/chatwoot?**", (route) => {
		const request = route.request();
		const { searchParams } = new URL(request.url());
		if (request.headers().authorization !== `Bearer ${accessToken}`)
			return route.fallback();
		switch (searchParams.get("action")) {
			case "health":
				return route.fulfill({ json: { configured: true } });
			case "agents":
				return route.fulfill({ json: { agents: [], teams: [], inboxes: [], presence: [] } });
			case "presence":
				return route.fulfill({ json: { current: { accepting: false } } });
			case "conversation-counts":
				return route.fulfill({ json: { mineCount: transferred ? 2 : 1, queueCount: 0 } });
			case "conversations":
				return route.fulfill({ json: {
					payload: searchParams.get("scope") === "mine"
						? (transferred ? [incoming, existing] : [existing]) : [],
				} });
			case "conversation":
				return route.fulfill({ json: searchParams.get("id") === "21" ? incoming : existing });
			case "vip-reply-profiles":
				if (request.method() === "POST") {
					const payload = request.postDataJSON();
					expect(Object.keys(payload).sort()).toEqual(
						(createdProfiles.length ? ["displayName", "requestId", "teamId"] : ["avatar", "displayName", "requestId", "teamId"]),
					);
					expect(payload.teamId).toBe(7);
					const profile = { id: 93 + createdProfiles.length, teamId: 7, name: payload.displayName };
					createdProfiles.push(profile);
					return route.fulfill({ json: profile });
				}
				return route.fulfill({ json: { profiles: createdProfiles, teams: [{ id: 7, name: "VIP" }], canCreate: true } });
			case "agent-profile":
				return route.fulfill({ json: { name: "Оператор", displayName: "Оператор", avatarUrl: "", connection: "required" } });
			case "vip-chat-identity":
				if (request.method() === "POST") {
					expect(request.postDataJSON()).toEqual({ conversationId: 21, profileId: 93 });
					chosen = 93;
				}
				return route.fulfill({ json: { eligible: true, identity: chosen ? { profileId: chosen } : null } });
			case "messages":
			case "labels":
			case "custom-attributes":
				return route.fulfill({ json: { payload: [] } });
			case "coaching-notes":
				return route.fulfill({ json: { notes: [] } });
			default:
				return route.fallback();
		}
	});
	await page.goto("/inbox");
	await page.getByRole("button", { name: "Профиль агента", exact: true }).click();
	await page.getByRole("button", { name: "VIP-профили", exact: true }).click();
	const library = page.getByRole("region", { name: "Профили для чатов" });
	await expect(page.getByLabel("Личный API-токен Chatwoot")).toBeHidden();
	for (const name of ["Алиса", "Марина"]) {
		await library.getByRole("button", { name: "Создать профиль", exact: true }).click();
		await library.getByLabel("Имя для клиентов").fill(name);
		if (name === "Алиса") {
			await library.getByLabel("Фото профиля").setInputFiles({
				name: "profile.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgo=", "base64"),
			});
		}
		await library.getByRole("button", { name: "Создать", exact: true }).click();
		await expect(library.getByText(name, { exact: true })).toBeVisible();
	}
	expect(createdProfiles).toHaveLength(2);
	await page.getByRole("button", { name: "Закрыть профиль" }).click();
	await page.getByRole("button", { name: /Открытый чат/ }).click();
	const reply = page.getByRole("textbox", { name: "Ответ игроку" });
	await reply.fill("Незаконченный ответ");
	await expect(page.getByRole("dialog", { name: /Вам назначен чат/ })).toHaveCount(0);

	transferred = true;
	await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
	const chooser = page.getByRole("dialog", { name: "Вам назначен чат #21" });
	await expect(chooser).toBeVisible();
	await expect(chooser.getByRole("radio", { name: "Марина" })).toBeVisible();
	await expect(chooser.getByRole("button", { name: "Войти в чат" })).toBeDisabled();
	await chooser.getByText("Алиса", { exact: true }).click();
	await chooser.getByRole("button", { name: "Войти в чат" }).click();
	await expect(chooser).toBeHidden();
	await expect(page.getByText("Алиса", { exact: true })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Переданный чат" })).toBeVisible();
	const tabs = page.getByRole("navigation", { name: "Открытые чаты" });
	await expect(tabs.getByRole("button", { name: "Переданный чат #21" })).toHaveAttribute("aria-pressed", "true");
	await tabs.getByRole("button", { name: "Открытый чат #20" }).click();
	await expect(page.getByRole("region", { name: "Чат #20" }).getByRole("textbox", { name: "Ответ игроку" })).toHaveValue("Незаконченный ответ");
});

test.describe("chat administrator", () => {
	test.use({ visualAuth: "admin" });

	test("creates a VIP team and connects a free profile without an operator token", async ({
		page,
		context,
	}) => {
		let vipCreated = false;
		let linked = false;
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
						});
						linked = true;
						return route.fulfill({ json: { ok: true } });
					}
					return route.fulfill({
						json: {
							platformConfigured: true,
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
		await expect(link).toBeEnabled();
		await link.click();
		await expect(dialog.getByText(/Оператор →/)).toBeVisible();
		await expect(dialog.getByLabel(/API-токен/)).toHaveCount(0);
	});
});
