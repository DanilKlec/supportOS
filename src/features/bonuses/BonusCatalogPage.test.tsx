// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/services/authenticated-fetch", () => ({
	authenticatedFetch: request,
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

it("sends project, type, status and search to the catalog and can clear filters", async () => {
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
	fireEvent.change(screen.getByRole("combobox", { name: "Статус" }), {
		target: { value: "active" },
	});
	fireEvent.change(screen.getByRole("searchbox", { name: "Поиск бонусов" }), {
		target: { value: " проверка " },
	});
	fireEvent.click(screen.getByRole("button", { name: "Найти бонусы" }));
	await screen.findByText("По этим фильтрам ничего не найдено");
	const sent = params(request.mock.calls.length - 1);
	expect([...sent.entries()]).toEqual([
		["project", "QA"],
		["type", "Тестовый тип"],
		["status", "active"],
		["search", "проверка"],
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
