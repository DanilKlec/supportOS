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
			role_id: "vip_manager", role: { id: "vip_manager", name: "VIP-менеджер" }, chatwoot_team_id: 5, in_chats: true,
			members: [person("aidar", "Айдар"), person("maria", "Мария", { manual: false, byRole: true }), person("oleg", "Олег")],
			mailboxes: ["box-1", "box-2"], noChatAccount: ["oleg@example.test"],
			ticketTypes: [{ id: "account_closure", name: "Закрытие аккаунта" }, { id: "vip_request", name: "Запрос для VIP-менеджера" }],
		},
		{
			id: "finance", name: "Финансы", description: "", role_id: null, role: null, chatwoot_team_id: 6, in_chats: true,
			members: [person("irina", "Ирина")], mailboxes: [], noChatAccount: [], ticketTypes: [{ id: "payment", name: "Платёж / вывод" }],
		},
		{
			id: "tnight", name: "Ночная смена", description: "", role_id: null, role: null, chatwoot_team_id: 9, in_chats: true,
			members: [], mailboxes: ["box-1"], noChatAccount: [], ticketTypes: [],
		},
	],
	roles: [{ id: "vip_manager", name: "VIP-менеджер", chats: true }, { id: "qc", name: "QC", chats: true }, { id: "kyc", name: "KYC", chats: false }],
	people: [{ id: "aidar", display_name: "Айдар", email: "aidar@example.test" }, { id: "nina", display_name: "Нина", email: "nina@example.test" }],
	chat: { connected: true, error: "" },
};

test("teams: one directory for tickets, chats and mail", async ({ context, page }, info) => {
	await context.route("**/api/teams?**", (route) => route.fulfill({ json: directory }));
	await page.goto("/admin#teams");
	const list = page.getByRole("list", { name: "Команды" });
	await expect(list.locator("summary").getByText("VIP-команда")).toBeVisible();
	await list.locator("summary").getByText("VIP-команда").click();
	const vip = list.locator("details").first();
	await expect(vip.getByText("роль: VIP-менеджер")).toBeVisible();
	await expect(vip.getByText(/по роли VIP-менеджер/)).toBeVisible();
	await expect(vip.getByText(/Получает тикеты: Закрытие аккаунта/)).toBeVisible();
	await expect(vip.getByText(/Нет аккаунта в чатах/)).toBeVisible();
	// People who come from the role are removed by changing their role, not here.
	await expect(vip.getByRole("button", { name: "Убрать Мария из команды" })).toHaveCount(0);
	await expect(vip.getByRole("button", { name: "Убрать Айдар из команды" })).toBeVisible();
	// A team that gets tickets of its type is deleted only after choosing who takes them over.
	await expect(vip.getByRole("button", { name: "Удалить" })).toBeDisabled();
	await expect(vip.getByRole("combobox", { name: "Кому передать тикеты команды" })).toBeVisible();
	await page.screenshot({ path: info.outputPath(`teams-${info.project.name}.png`), fullPage: true });
});

test("teams: a team whose role has no chat access stays out of chats", async ({ context, page }, info) => {
	const kyc = {
		id: "kyc", name: "KYC", description: "Верификация игроков", role_id: "kyc", role: { id: "kyc", name: "KYC" }, chatwoot_team_id: null,
		in_chats: false, members: [], mailboxes: [], noChatAccount: [], ticketTypes: [{ id: "verification", name: "Верификация" }],
	};
	await context.route("**/api/teams?**", (route) => route.fulfill({ json: { ...directory, teams: [kyc, ...directory.teams] } }));
	await page.goto("/admin#teams");
	const list = page.getByRole("list", { name: "Команды" });
	await list.getByText("KYC", { exact: true }).first().click();
	const team = list.locator("details").first();
	await expect(team.getByText("никто не получает тикеты")).toBeVisible();
	await expect(team.getByRole("checkbox", { name: /Группа команды в чатах/ })).toBeDisabled();
	await expect(team.getByText(/Роль «KYC» не даёт доступа к чатам/)).toBeVisible();
	await page.screenshot({ path: info.outputPath(`teams-kyc-${info.project.name}.png`), fullPage: true });
});
