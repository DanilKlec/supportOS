// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/services/authenticated-fetch", () => ({
	// The project list is answered here, so tests can count and order the catalogue requests.
	authenticatedFetch: async (url: string, init?: RequestInit) =>
		url.includes("view=projects") && !url.includes("counts=1")
			? Response.json({
					projects: [
						{ code: "QA", name: "Quality" },
						{
							code: "ST",
							name: "Stelario",
							group: "B2C",
							currency_table: "Currency B2C",
						},
					],
				})
			: request(url, init),
}));

vi.mock("@tanstack/react-router", () => ({
	Link: ({
		to,
		children,
		className,
	}: {
		to: string;
		children: unknown;
		className?: string;
	}) => (
		<a href={to} className={className}>
			{children as never}
		</a>
	),
}));

const currencyData = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("./useBonusToolsData", () => ({
	useBonusToolsData: () => currencyData.current,
}));

import { BonusCatalogPage } from "./BonusCatalogPage";

const sample = {
	id: "sample-test-1",
	project: "QA",
	name: "Тестовая запись",
	segment: "Тестовый сегмент",
	bonus_type: "Тестовый тип",
	date_start: "2026-12-01",
	date_end: "2026-12-31",
	status: "active",
	fields: { notes: "Условие для проверки" },
	created_at: "2026-12-11T00:00:00Z",
};
const facets = { projects: ["QA", "DEV"], types: ["Тестовый тип"] };
const data = { ...facets, items: [sample], total: 34 };

function show(permissions = ["work", "bonuses.read"]) {
	useAuthStore.setState({
		session: {
			user: { id: "agent", access: { status: "active", permissions } },
		} as never,
	});
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>
			<BonusCatalogPage />
		</QueryClientProvider>,
	);
}

afterEach(() => {
	currencyData.current = undefined;
	localStorage.clear();
	cleanup();
	request.mockReset();
	useAuthStore.setState({ session: undefined });
});

const params = (call: number) =>
	new URL(request.mock.calls[call][0], "https://test.invalid").searchParams;

it("gates the catalog and doesn't request bonus records without access", () => {
	show(["work"]);
	expect(screen.getByRole("alert").textContent).toContain("Нет доступа");
	expect(request).not.toHaveBeenCalled();
});

it("shows expandable terms and paginates on the server", async () => {
	request.mockResolvedValueOnce(Response.json(data)).mockResolvedValueOnce(
		Response.json({
			...data,
			items: [{ ...sample, id: "next", name: "Вторая страница" }],
		}),
	);
	show();
	const name = await screen.findByText("Тестовая запись");
	const row = name.closest("details");
	const summary = row?.querySelector("summary");
	if (!row || !summary) throw new Error("Missing disclosure control");
	expect(row.open).toBe(false);
	fireEvent.click(summary);
	expect(row.open).toBe(true);
	expect(screen.getByText("Условие для проверки")).toBeTruthy();
	expect(screen.getByText("Тестовый сегмент")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Следующая страница" }));
	await screen.findByText("Вторая страница");
	expect(params(0).get("offset")).toBe("0");
	expect(params(1).get("offset")).toBe("30");
});

it("shows a condition's EUR amounts in the project's currencies from the calculator", async () => {
	currencyData.current = {
		sourceUrl: "",
		loadedAt: "",
		rules: [{ site: "Stelario", group: "B2C" }],
		currencyTables: [
			{
				name: "Currency B2C",
				currencies: ["EUR", "AUD", "BRL"],
				rows: [
					{
						base: "25 EUR",
						baseAmount: 25,
						values: { EUR: "25 EUR", AUD: "40 AUD", BRL: "150 BRL" },
					},
				],
			},
		],
	};
	const record = {
		...sample,
		project: "ST",
		fields: {
			min_deposit: "25 EUR",
			max_bonus: "5000 EUR",
			wager_bonus: "x35",
		},
	};
	request.mockResolvedValueOnce(Response.json({ ...data, items: [record] }));
	show();
	await screen.findByText("Тестовая запись");
	const hints = screen.getAllByText("В валютах · Currency B2C");
	expect(hints).toHaveLength(2);
	const deposit = hints[0].closest("details");
	if (!deposit) throw new Error("Missing currency hint");
	expect(within(deposit).getByText("40 AUD", { exact: false })).toBeTruthy();
	expect(within(deposit).getByText("150 BRL", { exact: false })).toBeTruthy();
	const max = hints[1].closest("details");
	if (!max) throw new Error("Missing currency hint");
	expect(
		within(max).getByText("≈ расчёт по курсу: точной суммы в таблице нет"),
	).toBeTruthy();
	expect(within(max).getByText("8000 AUD", { exact: false })).toBeTruthy();
});

it("sends project, type, status, direction and search to the catalog and can clear filters", async () => {
	request.mockImplementation(async (url: string) => {
		const p = new URL(url, "https://test.invalid").searchParams;
		return Response.json(
			p.has("search") ? { ...facets, items: [], total: 0 } : data,
		);
	});
	show();
	await screen.findByText("Тестовая запись");
	fireEvent.change(screen.getByRole("combobox", { name: "Проект" }), {
		target: { value: "QA" },
	});
	fireEvent.change(screen.getByRole("combobox", { name: "Тип бонуса" }), {
		target: { value: "Тестовый тип" },
	});
	fireEvent.click(screen.getByRole("tab", { name: "Активные" }));
	fireEvent.click(screen.getByRole("tab", { name: "Спорт" }));
	fireEvent.change(screen.getByRole("searchbox", { name: "Поиск бонусов" }), {
		target: { value: " проверка " },
	});
	// No button press: the catalog searches by itself after a short pause.
	await screen.findByText("По этим фильтрам ничего не найдено");
	const sent = params(request.mock.calls.length - 1);
	expect([...sent.entries()]).toEqual([
		["project", "QA"],
		["type", "Тестовый тип"],
		["status", "active"],
		["search", "проверка"],
		["direction", "sport"],
		["limit", "30"],
		["offset", "0"],
	]);
	fireEvent.click(screen.getByRole("button", { name: "Сбросить фильтры" }));
	await screen.findByText("Тестовая запись");
});

it("shows an API error and allows retrying the same query", async () => {
	request
		.mockResolvedValueOnce(
			Response.json({ error: "Тестовая ошибка" }, { status: 503 }),
		)
		.mockResolvedValueOnce(Response.json({ ...facets, items: [], total: 0 }));
	show();
	await screen.findByText("Тестовая ошибка");
	fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
	await screen.findByText("В справочнике пока нет бонусов");
	await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
});

it("lets an editor add a bonus and archive one", async () => {
	const posts: unknown[] = [];
	request.mockImplementation(async (url: string, init?: RequestInit) => {
		if (init?.method === "POST") {
			const body = JSON.parse(String(init.body));
			posts.push(body);
			return Response.json({ bonus: { ...sample, ...body.bonus } });
		}
		if (url.includes("view=projects"))
			return Response.json({ projects: [{ code: "QA", name: "Quality" }] });
		return Response.json(data);
	});
	show(["work", "bonuses.read", "bonuses.write"]);
	await screen.findByText("Тестовая запись");
	fireEvent.click(screen.getAllByRole("button", { name: "Добавить бонус" })[0]);
	await screen.findByRole("option", { name: "QA · Quality" });
	const dialog = within(document.querySelector("dialog") as HTMLElement);
	fireEvent.change(dialog.getByRole("combobox", { name: "Проект" }), {
		target: { value: "QA" },
	});
	fireEvent.change(dialog.getByRole("textbox", { name: "Название" }), {
		target: { value: "Новый релоад" },
	});
	fireEvent.change(dialog.getByLabelText("Начало"), {
		target: { value: "2026-12-20" },
	});
	fireEvent.click(dialog.getByRole("button", { name: "Добавить бонус" }));
	await screen.findByText("Укажите обе даты или оставьте обе пустыми.");
	expect(posts).toHaveLength(0);
	fireEvent.change(dialog.getByLabelText("Окончание"), {
		target: { value: "2026-12-31" },
	});
	fireEvent.click(dialog.getByRole("button", { name: "Добавить бонус" }));
	await waitFor(() => expect(posts).toHaveLength(1));
	expect(posts[0]).toMatchObject({
		action: "save",
		id: null,
		bonus: {
			project: "QA",
			name: "Новый релоад",
			date_start: "2026-12-20",
			date_end: "2026-12-31",
			fields: { accrual: "Автобонус" },
		},
	});
	fireEvent.click(screen.getByText("Тестовая запись"));
	fireEvent.click(screen.getByRole("button", { name: "В архив" }));
	await waitFor(() => expect(posts).toHaveLength(2));
	expect(posts[1]).toEqual({ action: "archive", id: sample.id });
});

it("shows only restore, copy, history and delete for an archived bonus", async () => {
	request.mockResolvedValue(
		Response.json({ ...data, items: [{ ...sample, status: "archived" }] }),
	);
	show(["work", "bonuses.read", "bonuses.write"]);
	fireEvent.click(await screen.findByText("Тестовая запись"));
	expect(
		screen.getByRole("button", { name: "Вернуть из архива" }),
	).toBeTruthy();
	expect(screen.getByRole("button", { name: "Дублировать" })).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Изменить" })).toBeNull();
	expect(screen.queryByRole("button", { name: "В архив" })).toBeNull();
});

it("parses an announcement, adds the ticked bonuses and keeps a duplicate for review", async () => {
	const posts: { action: string; bonus?: { name: string } }[] = [];
	const draft = (name: string) => ({
		project: "QA",
		name,
		bonus_type: "Bonus on deposit",
		segment: "",
		vip: false,
		date_start: "2026-12-03",
		date_end: "2026-12-05",
		fields: { bonus_pct: "50", review_warning: "Wager Bonus" },
		details: {},
	});
	request.mockImplementation(async (_url: string, init?: RequestInit) => {
		if (init?.method === "POST") {
			const body = JSON.parse(String(init.body));
			posts.push(body);
			if (body.action === "parse")
				return Response.json({
					bonuses: [draft("Первый"), draft("Второй"), draft("Лишний")],
					warnings: ["QA — Первый: Wager Bonus"],
				});
			if (body.bonus.name === "Второй")
				return Response.json(
					{ error: "Такой бонус уже есть" },
					{ status: 409 },
				);
			return Response.json({ bonus: { ...sample, ...body.bonus } });
		}
		return Response.json(data);
	});
	show(["work", "bonuses.read", "bonuses.write"]);
	await screen.findByText("Тестовая запись");
	fireEvent.click(screen.getByRole("button", { name: "Из текста" }));
	const dialog = within(document.querySelector("dialog") as HTMLElement);
	fireEvent.change(
		dialog.getByRole("textbox", { name: "Текст анонса или ссылка на таблицу" }),
		{ target: { value: "Анонс для QA с 3 по 5 декабря" } },
	);
	fireEvent.click(dialog.getByRole("button", { name: "Разобрать" }));
	await dialog.findByText("Первый");
	expect(posts[0]).toEqual({
		action: "parse",
		text: "Анонс для QA с 3 по 5 декабря",
	});
	expect(dialog.getByText("QA — Первый: Wager Bonus")).toBeTruthy();
	fireEvent.click(dialog.getAllByRole("checkbox")[2]);
	fireEvent.click(dialog.getByRole("button", { name: "Добавить 2" }));
	await dialog.findByText("Не добавлены:");
	expect(posts.slice(1).map((p) => p.bonus?.name)).toEqual([
		"Первый",
		"Второй",
	]);
	expect(dialog.getByText("QA — Второй: Такой бонус уже есть")).toBeTruthy();
	expect(dialog.queryByText("Первый")).toBeNull();
});

it("composes a message for the player from a template, in the player's currency", async () => {
	currencyData.current = {
		sourceUrl: "",
		loadedAt: "",
		rules: [{ site: "stelario", group: "B2C" }],
		currencyTables: [
			{
				name: "Currency B2C",
				currencies: ["EUR", "CAD"],
				rows: [
					{
						base: "25 EUR",
						baseAmount: 25,
						values: { EUR: "25 EUR", CAD: "40 CAD" },
					},
				],
			},
		],
	};
	const record = {
		...sample,
		project: "ST",
		bonus_type: "Bonus on deposit",
		fields: { min_deposit: "25 EUR" },
	};
	request.mockImplementation(async (url: string) =>
		url.includes("view=templates")
			? Response.json({
					templates: [
						{
							id: "t1",
							kind: "casino",
							name: "Коротко",
							body: "«{название}», депозит от {мин_деп}",
							project: null,
							position: 0,
						},
						{
							id: "t2",
							kind: "vip",
							name: "VIP",
							body: "VIP",
							project: null,
							position: 1,
						},
					],
				})
			: Response.json({ ...data, items: [record] }),
	);
	show();
	fireEvent.click(await screen.findByText("Тестовая запись"));
	fireEvent.click(screen.getByRole("button", { name: "Сформировать" }));
	const dialog = within(document.querySelector("dialog") as HTMLElement);
	const text = (await dialog.findByRole("textbox", {
		name: "Текст для игрока",
	})) as HTMLTextAreaElement;
	expect(text.value).toBe("«Тестовая запись», депозит от 25€");
	expect(dialog.queryByRole("radio", { name: "VIP" })).toBeNull();
	fireEvent.change(dialog.getByRole("combobox", { name: "Валюта" }), {
		target: { value: "CAD" },
	});
	expect(text.value).toBe("«Тестовая запись», депозит от 40 CAD");
});

it("switches to cards, projects, currencies and templates", async () => {
	currencyData.current = {
		sourceUrl: "",
		loadedAt: "",
		rules: [{ site: "stelario", group: "B2C" }],
		currencyTables: [
			{
				name: "Currency B2C",
				currencies: ["EUR", "CAD"],
				rows: [
					{
						base: "20 EUR",
						baseAmount: 20,
						values: { EUR: "20 EUR", CAD: "30 CAD" },
					},
				],
			},
		],
	};
	request.mockImplementation(async (url: string) => {
		if (url.includes("counts=1"))
			return Response.json({ projects: [{ code: "ST", name: "", active: 3 }] });
		if (url.includes("view=projects"))
			return Response.json({ projects: [{ code: "ST", name: "" }] });
		if (url.includes("view=templates")) return Response.json({ templates: [] });
		return Response.json({
			...data,
			items: [
				{ ...sample, fields: { bonus_pct: "100", min_deposit: "20 EUR" } },
			],
		});
	});
	show();
	await screen.findByText("Тестовая запись");
	fireEvent.click(screen.getByRole("tab", { name: "Карточки" }));
	expect(screen.getByText("100% · от 20 EUR")).toBeTruthy();
	fireEvent.click(screen.getByRole("tab", { name: "Проекты" }));
	expect(await screen.findByText("Действующих бонусов: 3")).toBeTruthy();
	expect(screen.getByText("stelario")).toBeTruthy();
	fireEvent.click(screen.getByRole("tab", { name: "Валюты" }));
	fireEvent.change(screen.getByRole("textbox", { name: "Сумма в EUR" }), {
		target: { value: "40" },
	});
	expect(
		screen.getAllByText("60 CAD", { exact: false }).length,
	).toBeGreaterThan(0);
	fireEvent.click(screen.getByRole("tab", { name: "Шаблоны" }));
	expect(await screen.findByText("Шаблонов пока нет")).toBeTruthy();
	fireEvent.click(screen.getByRole("tab", { name: "Проекты" }));
	fireEvent.click(await screen.findByRole("button", { name: /stelario/ }));
	await screen.findByText("Тестовая запись");
	expect(params(request.mock.calls.length - 1).get("project")).toBe("ST");
});

it("lets an editor change a project's group and currency table", async () => {
	currencyData.current = {
		sourceUrl: "",
		loadedAt: "",
		rules: [],
		currencyTables: [
			{ name: "Currency B2C", currencies: ["EUR"], rows: [] },
			{ name: "Currency CS", currencies: ["EUR"], rows: [] },
		],
	};
	const posts: unknown[] = [];
	request.mockImplementation(async (url: string, init?: RequestInit) => {
		if (init?.method === "POST") {
			posts.push(JSON.parse(String(init.body)));
			return Response.json({ project: {} });
		}
		if (url.includes("counts=1"))
			return Response.json({
				projects: [
					{
						code: "ST",
						name: "Stelario",
						group: "B2C",
						currency_table: "Currency B2C",
						archived: false,
						active: 1,
					},
				],
			});
		return Response.json(data);
	});
	show(["work", "bonuses.read", "bonuses.write"]);
	await screen.findByText("Тестовая запись");
	fireEvent.click(screen.getByRole("tab", { name: "Проекты" }));
	fireEvent.click(
		await screen.findByRole("button", { name: "Изменить проект ST" }),
	);
	const dialog = within(document.querySelector("dialog") as HTMLElement);
	expect(
		(dialog.getByRole("textbox", { name: "Код" }) as HTMLInputElement).readOnly,
	).toBe(true);
	const group = dialog.getByRole("combobox", { name: "Группа" });
	expect(
		within(group)
			.getAllByRole("option")
			.map((o) => o.textContent),
	).toEqual(["B2C", "B2B"]);
	fireEvent.change(group, { target: { value: "B2B" } });
	fireEvent.change(dialog.getByRole("combobox", { name: "Таблица валют" }), {
		target: { value: "Currency CS" },
	});
	fireEvent.click(dialog.getByRole("button", { name: "Сохранить проект" }));
	await waitFor(() => expect(posts).toHaveLength(1));
	expect(posts[0]).toEqual({
		action: "project_save",
		project: {
			code: "ST",
			name: "Stelario",
			group: "B2B",
			currency_table: "Currency CS",
			archived: false,
		},
	});
});

it("gives editors an admin with the bot switch, bonus check, Claude rules and log rollback", async () => {
	vi.spyOn(window, "confirm").mockReturnValue(true);
	const posts: Record<string, unknown>[] = [];
	request.mockImplementation(async (url: string, init?: RequestInit) => {
		if (init?.method === "POST") {
			const body = JSON.parse(String(init.body));
			posts.push(body);
			return Response.json(
				body.action === "bot"
					? { settings: { bot_enabled: false } }
					: body.action === "purge_expired"
						? { deleted: 2 }
						: { version: { id: 3 }, action: "update", bonus: sample },
			);
		}
		if (url.includes("view=settings"))
			return Response.json({
				settings: { bot_enabled: true },
				env_rules: false,
				rules: [
					{
						id: 2,
						rules: "Правило 2",
						note: "",
						actor_name: "Анна",
						at: "2026-12-15T10:00:00Z",
					},
					{
						id: 1,
						rules: "Правило 1",
						note: "первое",
						actor_name: "Анна",
						at: "2026-12-14T10:00:00Z",
					},
				],
			});
		if (url.includes("view=checks"))
			return Response.json({
				issues: [
					{
						id: sample.id,
						project: "QA",
						name: "Без вейджера",
						date_start: null,
						date_end: null,
						problem: "no_wager",
					},
				],
				old: 2,
			});
		if (url.includes("view=history"))
			return Response.json({
				total: 2,
				items: [
					{
						id: 11,
						bonus_id: sample.id,
						action: "update",
						actor_name: "Анна",
						snapshot: sample,
						at: "2026-12-15T10:00:00Z",
					},
					{
						id: 10,
						bonus_id: sample.id,
						action: "create",
						actor_name: "Анна",
						snapshot: sample,
						at: "2026-12-14T10:00:00Z",
						rolled_back: true,
					},
				],
			});
		return Response.json(data);
	});
	show(["work", "bonuses.read", "bonuses.write"]);
	await screen.findByText("Тестовая запись");
	fireEvent.click(screen.getByRole("tab", { name: "Админка" }));
	fireEvent.click(
		await screen.findByRole("button", { name: "Выключить бота" }),
	);
	await waitFor(() =>
		expect(posts.at(-1)).toEqual({ action: "bot", enabled: false }),
	);

	fireEvent.click(screen.getByRole("tab", { name: "Проверка бонусов" }));
	expect(await screen.findByText("Депозитный бонус без вейджера")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Удалить старые" }));
	await waitFor(() =>
		expect(posts.at(-1)).toEqual({ action: "purge_expired" }),
	);

	fireEvent.click(screen.getByRole("tab", { name: "Правила для Claude" }));
	const rules = (await screen.findByRole("textbox", {
		name: "Правила для Claude",
	})) as HTMLTextAreaElement;
	expect(rules.value).toBe("Правило 2");
	fireEvent.change(rules, { target: { value: "Правило 3" } });
	fireEvent.click(
		screen.getByRole("button", { name: "Сохранить новую версию" }),
	);
	await waitFor(() =>
		expect(posts.at(-1)).toEqual({
			action: "rules_save",
			rules: "Правило 3",
			note: "",
		}),
	);
	fireEvent.click(screen.getByRole("button", { name: "Вернуть" }));
	await waitFor(() =>
		expect(posts.at(-1)).toEqual({ action: "rules_restore", version: 1 }),
	);

	fireEvent.click(screen.getByRole("tab", { name: "Журнал изменений" }));
	expect(await screen.findByText("Откачено")).toBeTruthy();
	const undo = screen.getAllByRole("button", { name: "Откатить" });
	expect(undo).toHaveLength(1);
	fireEvent.click(undo[0]);
	await waitFor(() =>
		expect(posts.at(-1)).toEqual({ action: "rollback", entry: 11 }),
	);

	fireEvent.click(screen.getByRole("tab", { name: "Проверка бонусов" }));
	fireEvent.click(await screen.findByText("Без вейджера"));
	await waitFor(() =>
		expect(params(request.mock.calls.length - 1).get("search")).toBe(
			"Без вейджера",
		),
	);
	expect(params(request.mock.calls.length - 1).get("project")).toBe("QA");
});

it("hides the admin from people who only read the catalogue", async () => {
	request.mockResolvedValue(Response.json(data));
	show();
	await screen.findByText("Тестовая запись");
	expect(screen.queryByRole("tab", { name: "Админка" })).toBeNull();
});
