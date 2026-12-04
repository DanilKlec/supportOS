import { expect, test } from "./fixture";
import { roles, userId } from "./data";

// Each work section has its own permission, so a role can switch it off.
for (const [allowed, hidden] of [
	[["chats.use"], ["Рабочая почта", "Тикеты"]],
	[["mail.use"], ["Чаты", "Тикеты"]],
	[[], ["Чаты", "Рабочая почта", "Тикеты"]],
] as const) {
	test(`home shows only allowed work sections: ${allowed.join(",") || "none"}`, async ({
		page,
	}) => {
		await page.route("**/api/accounts?action=me", (route) =>
			route.fulfill({
				json: {
					access: {
						userId,
						status: "active",
						roles: [roles[0]],
						permissions: ["work", "binds.read", ...allowed],
					},
				},
			}),
		);
		await page.goto("/");
		await expect(page.getByText("Мануал по работе")).toBeVisible();
		const shown = { "chats.use": "Чаты", "mail.use": "Рабочая почта" };
		for (const permission of allowed)
			await expect(
				page
					.getByRole("link", { name: new RegExp(`^${shown[permission]}`) })
					.first(),
			).toBeVisible();
		for (const name of hidden)
			await expect(
				page.getByRole("link", { name: new RegExp(`^${name}`) }),
			).toHaveCount(0);
		const paths = {
			Чаты: "/inbox",
			"Рабочая почта": "/mail",
			Тикеты: "/tickets",
		};
		for (const name of hidden) {
			await page.goto(paths[name]);
			await expect(page).not.toHaveURL(new RegExp(`${paths[name]}$`));
		}
	});
}
