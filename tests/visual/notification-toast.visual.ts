import type { Page } from "@playwright/test";
import { userId } from "./data";
import { expect, test } from "./fixture";

const deliver = (page: Page, event: Record<string, unknown>) =>
	page.evaluate(
		(detail) =>
			window.dispatchEvent(
				new CustomEvent("supportos:notification-delivered", { detail }),
			),
		{ userId, events: [{ stamp: new Date().toISOString(), ...event }] },
	);

test.use({ seedAppearance: false });

test("a notification toast is compact and opens the letter it is about", async ({
	context,
	page,
}, info) => {
	const mailbox = { id: "support", address: "support@example.invalid", provider: "gmail" };
	const letter = {
		id: "letter",
		threadId: "letter-thread",
		date: Date.UTC(2026, 11, 7, 9),
		labels: ["INBOX", "UNREAD"],
		from: "Игрок <player@example.invalid>",
		to: mailbox.address,
		subject: "Не пришёл вывод",
		snippet: "Здравствуйте",
		count: 1,
		text: "Здравствуйте, вывод не пришёл.",
		html: "",
		attachments: [],
	};
	const threads: string[] = [];
	await context.route("**/api/mail?**", (route) => {
		const url = new URL(route.request().url());
		switch (url.searchParams.get("action")) {
			case "list":
				return route.fulfill({ json: { configured: true, admin: false, mailboxes: [mailbox] } });
			case "folder":
				return route.fulfill({ json: { rows: [], next: null } });
			case "thread":
				threads.push(url.searchParams.get("id") ?? "");
				return route.fulfill({ json: { id: letter.threadId, messages: [letter], before: null } });
			case "labels":
				return route.fulfill({ json: { labels: [] } });
			case "folder-counts":
				return route.fulfill({ json: { counts: {} } });
			case "changes":
				return route.fulfill({ json: { push: false, at: null } });
			case "stats":
				return route.fulfill({ json: { stats: [] } });
			case "settings":
				return route.fulfill({ json: { showImages: false } });
			default:
				return route.fallback();
		}
	});
	await page.goto("/");
	await expect(page.getByRole("button", { name: /^Уведомления:/ })).toBeVisible();

	await deliver(page, {
		key: "chat:42:1",
		source: "chat",
		conversationId: 42,
		title: "Новое сообщение в чате",
	});
	const chat = page.locator(".app-toast");
	await expect(chat).toContainText("Диалог #42");
	const box = await chat.boundingBox();
	expect(box?.height).toBeLessThanOrEqual(56);
	await page.screenshot({ path: info.outputPath("toast-chat.png"), animations: "disabled" });
	await chat.getByRole("button", { name: "Закрыть уведомление" }).click();
	await expect(chat).toHaveCount(0);

	await deliver(page, {
		key: "mail:support:1",
		source: "mail",
		mailboxId: mailbox.id,
		address: mailbox.address,
		threadId: letter.threadId,
		from: letter.from,
		subject: letter.subject,
		title: "Новое входящее письмо",
	});
	const mail = page.locator(".app-toast");
	await expect(mail).toContainText("Игрок · Не пришёл вывод");
	await page.screenshot({ path: info.outputPath("toast-mail.png"), animations: "disabled" });
	await mail.getByRole("button", { name: /Новое входящее письмо/ }).click();
	await expect(page).toHaveURL(/\/mail$/);
	await expect(mail).toHaveCount(0);
	await expect.poll(() => threads).toContain(letter.threadId);
	await expect(page.getByText("Здравствуйте, вывод не пришёл.")).toBeVisible();
	await page.screenshot({ path: info.outputPath("toast-mail-opened.png"), animations: "disabled" });
});
