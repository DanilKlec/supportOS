import { expect, test } from "./fixture";

const longOwner = "Александра Константинопольская";
const longState = "Отложено до подтверждения финансовой команды";

test("ticket summary does not move when status, priority or owner changes", async ({
	page,
}, info) => {
	let ticket = {
		id: "100",
		number: "100",
		title: "Проверка строки тикета",
		state: "open",
		stateType: "open",
		priority: 2,
		group: "Support",
		owner: "QA",
		customer: { name: "Тестовый игрок", email: "" },
		channel: "phone",
		tags: [],
		createdAt: "2026-01-15T11:30:00Z",
		updatedAt: "2026-01-15T11:30:00Z",
		escalationAt: "2026-01-15T12:40:00Z",
		pendingUntil: null as string | null,
		articles: [],
		articleCount: 0,
	};
	let edits = 0;
	await page.route("**/api/zammad?**", (route) => {
		const action = new URL(route.request().url()).searchParams.get("action");
		if (action === "meta")
			return route.fulfill({
				json: {
					connected: true,
					baseUrl: "https://zammad.example.test",
					me: "QA",
					groups: ["Support"],
					groupLabels: { Support: "Служба поддержки и финансового контроля" },
					agents: ["QA", longOwner],
					states: [
						{ type: "open", name: "open" },
						{ type: "pending reminder", name: longState },
					],
				},
			});
		if (action === "list")
			return route.fulfill({ json: { tickets: [ticket], lastSyncAt: null } });
		if (action === "ticket") return route.fulfill({ json: { ticket } });
		if (action === "update") {
			const { state, priority, owner } = route.request().postDataJSON();
			if (state)
				ticket = {
					...ticket,
					state,
					stateType: "pending reminder",
					pendingUntil: "2026-01-16T09:00:00Z",
				};
			if (priority) ticket = { ...ticket, priority };
			if (owner) ticket = { ...ticket, owner };
			edits++;
			return route.fulfill({ json: { ticket } });
		}
		return route.fulfill({ json: {} });
	});
	await page.goto("/tickets/100");
	const summary = page.getByRole("group", { name: "Коротко о тикете" });
	await expect(summary).toBeVisible();
	await page.evaluate(() => document.fonts.ready);
	const geometry = () =>
		summary.evaluate((row) => {
			const chips = [...row.querySelectorAll(".zammad-summary-chip")].slice(
				0,
				4,
			);
			const c = row.getBoundingClientRect();
			const bounds = chips.map((el) => {
				const r = el.getBoundingClientRect();
				return [
					Math.round(r.x - c.x),
					Math.round(r.y - c.y),
					Math.round(r.width),
					Math.round(r.height),
				];
			});
			return {
				bounds,
				height: Math.round(c.height),
				overflow: row.scrollWidth - row.clientWidth,
			};
		});
	const alignment = () =>
		summary
			.locator(".zammad-summary-fields .zammad-summary-value")
			.evaluateAll((labels) =>
				labels.map((label) => {
					const box = label.getBoundingClientRect();
					const chip = label.parentElement?.getBoundingClientRect();
					return chip
						? Math.abs(box.y + box.height / 2 - chip.y - chip.height / 2)
						: 99;
				}),
			);
	const initial = await geometry();
	expect(initial.bounds).toHaveLength(4);
	expect(initial.overflow).toBeLessThanOrEqual(1);
	for (const [index, [field, value]] of [
		["Статус", longState],
		["Приоритет", "3"],
		["Владелец", longOwner],
	].entries()) {
		const select = summary.getByRole("combobox", { name: field });
		await select.selectOption(value);
		await expect.poll(() => edits).toBe(index + 1);
		await expect(select).toHaveValue(value);
		expect(await geometry()).toEqual(initial);
		expect(Math.max(...(await alignment()))).toBeLessThanOrEqual(1);
	}
	await summary.screenshot({
		path: info.outputPath("ticket-summary-stable.png"),
	});
});
