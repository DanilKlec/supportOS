import { expect, test } from "./fixture";

const person = (id: string, name: string, extra = {}) => ({
	id,
	display_name: name,
	email: `${id}@example.test`,
	manual: true,
	byRole: false,
	...extra,
});
const directory = {
	teams: [
		{
			id: "vip", name: "VIP-команда", description: "Закрытие аккаунтов и запросы VIP-игроков.",
			role_id: "vip_manager", role: { id: "vip_manager", name: "VIP-менеджер" }, chatwoot_team_id: 5,
			members: [person("aidar", "Айдар"), person("maria", "Мария", { manual: false, byRole: true }), person("oleg", "Олег")],
			mailboxes: ["box-1", "box-2"], noChatAccount: ["oleg@example.test"],
		},
		{
			id: "finance", name: "Финансы", description: "", role_id: null, role: null, chatwoot_team_id: 6,
			members: [person("irina", "Ирина")], mailboxes: [], noChatAccount: [],
		},
		{
			id: "tnight", name: "Ночная смена", description: "", role_id: null, role: null, chatwoot_team_id: 9,
			members: [], mailboxes: ["box-1"], noChatAccount: [],
		},
	],
	roles: [{ id: "vip_manager", name: "VIP-менеджер" }, { id: "qc", name: "QC" }],
	people: [{ id: "aidar", display_name: "Айдар", email: "aidar@example.test" }, { id: "nina", display_name: "Нина", email: "nina@example.test" }],
	chat: { connected: true, error: "" },
};

test("teams: one directory for tickets, chats and mail", async ({ context, page }, info) => {
	await context.route("**/api/teams?**", (route) => route.fulfill({ json: directory }));
	await page.goto("/admin#teams");
	const list = page.getByRole("list", { name: "Команды" });
	await expect(list.getByText("VIP-команда")).toBeVisible();
	await list.getByText("VIP-команда").click();
	const vip = list.locator("details").first();
	await expect(vip.getByText("роль: VIP-менеджер")).toBeVisible();
	await expect(vip.getByText(/по роли VIP-менеджер/)).toBeVisible();
	await expect(vip.getByText(/Получает тикеты: Закрытие аккаунта/)).toBeVisible();
	await expect(vip.getByText(/Нет аккаунта в чатах/)).toBeVisible();
	// People who come from the role are removed by changing their role, not here.
	await expect(vip.getByRole("button", { name: "Убрать Мария из команды" })).toHaveCount(0);
	await expect(vip.getByRole("button", { name: "Убрать Айдар из команды" })).toBeVisible();
	// A team that gets tickets of its type can be renamed but not deleted.
	await expect(vip.getByRole("button", { name: "Удалить" })).toHaveCount(0);
	await page.screenshot({ path: info.outputPath(`teams-${info.project.name}.png`), fullPage: true });
});
