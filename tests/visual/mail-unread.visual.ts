import { expect, test } from "./fixture";

test.use({ seedAppearance: false });

test("«Непрочитанные» lists unread letters from the inbox and spam, and marks spam", async ({
	context,
	isMobile,
	page,
}, info) => {
	const mailbox = {
		id: "support",
		address: "support@example.invalid",
		provider: "gmail",
	};
	const row = (id: string, subject: string, labels: string[]) => ({
		id,
		threadId: id,
		date: Date.UTC(2026, 11, 7, 9),
		labels: ["UNREAD", ...labels],
		from: "Игрок <player@example.invalid>",
		to: mailbox.address,
		cc: "",
		bcc: "",
		subject,
		snippet: "Здравствуйте",
		count: 1,
		replyTo: null,
		messageId: null,
	});
	const folders: string[] = [];
	await context.route("**/api/mail?**", (route) => {
		const url = new URL(route.request().url());
		switch (url.searchParams.get("action")) {
			case "list":
				return route.fulfill({
					json: { configured: true, admin: false, mailboxes: [mailbox] },
				});
			case "folder": {
				const label = url.searchParams.get("label") ?? "INBOX";
				folders.push(label);
				const rows =
					label === "UNREAD"
						? [
								row("a", "Не пришёл вывод", ["INBOX"]),
								row("b", "Верификация аккаунта", ["SPAM"]),
							]
						: [row("a", "Не пришёл вывод", ["INBOX"])];
				return route.fulfill({ json: { rows, next: null } });
			}
			case "labels":
				return route.fulfill({ json: { labels: [] } });
			case "folder-counts": {
				const ids = (url.searchParams.get("ids") ?? "").split(",");
				return route.fulfill({
					json: {
						counts: Object.fromEntries(
							ids.map((id) => [
								id,
								id === "UNREAD" ? 2 : id === "INBOX" ? 1 : 0,
							]),
						),
					},
				});
			}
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
	await page.goto("/mail");
	const list = page.getByRole("region", { name: "Список писем" });
	await expect(list.getByText("Не пришёл вывод")).toBeVisible();
	if (isMobile)
		await page
			.getByRole("button", { name: /Входящие/ })
			.first()
			.click();
	await page
		.getByRole("button", { name: /^Непрочитанные/ })
		.first()
		.click();
	await expect.poll(() => folders).toContain("UNREAD");
	const spam = list.getByRole("button", { name: /Верификация аккаунта/ });
	await expect(spam.getByText("Из спама")).toBeVisible();
	await expect(
		list.getByRole("button", { name: /Не пришёл вывод/ }).getByText("Из спама"),
	).toHaveCount(0);
	await page.screenshot({
		path: info.outputPath("mail-unread.png"),
		animations: "disabled",
	});
});
