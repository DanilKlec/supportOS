import { accessToken, fixedTime } from "./data";
import { expect, test } from "./fixture";

test.use({ visualAuth: "support" });

test("lets an operator search, confirm and hand off their chat", async ({
	page,
	context,
}) => {
	let transferred = false;
	const conversation = {
		id: 21,
		inbox_id: 2,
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
							{ id: 13, name: "Мария" },
							{ id: 14, name: "Алексей" },
						],
					},
				});
			case "transfer":
				expect(request.postDataJSON()).toEqual({
					conversationId: 21,
					assigneeId: 13,
					expectedAssigneeId: 12,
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
	await page.getByRole("button", { name: "Передать чат", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Передать чат" });
	await expect(
		dialog.getByRole("button", { name: "Передать", exact: true }),
	).toBeDisabled();
	await dialog.getByRole("searchbox", { name: "Найти агента" }).fill("мари");
	await expect(dialog.getByRole("radio", { name: "Алексей" })).toHaveCount(0);
	await dialog.getByRole("radio", { name: "Мария" }).check();
	expect(transferred).toBe(false);
	await dialog.getByRole("button", { name: "Передать · Мария" }).click();
	await expect(page.getByText("Чат передан · Мария")).toBeVisible();
	await expect(chat).toHaveCount(0);
	await expect(page.getByRole("region", { name: "Чат #21" })).toHaveCount(0);
});
