// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LoginReport } from "./LoginReport";

const mock = vi.hoisted(() => ({ report: vi.fn(), users: vi.fn() }));
vi.mock("@/services/login-history.service", () => ({
	loadLoginReport: mock.report,
}));
vi.mock("./access-api", () => ({ accessApi: mock.users }));

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

const row = (id: string, extra = {}) => ({
	id,
	user_id: "u1",
	name: "Анна",
	email: "anna@example.test",
	event_type: "login_approved",
	created_at: "2026-12-05T10:00:00Z",
	browser: "Chrome",
	os: "Windows",
	ip: "192.0.2.4",
	device: "desktop",
	source: "https://app.example/login",
	...extra,
});

it("lists sign-ins of all staff, filters by employee and loads more", async () => {
	mock.users.mockResolvedValue({
		users: [{ id: "u1", display_name: "Анна", email: "anna@example.test" }],
		total: 1,
	});
	mock.report
		.mockResolvedValueOnce({ events: [row("2")], nextCursor: "2" })
		.mockResolvedValueOnce({
			events: [row("1", { ip: "192.0.2.9" })],
			nextCursor: null,
		})
		.mockResolvedValue({ events: [], nextCursor: null });
	render(
		<QueryClientProvider client={new QueryClient()}>
			<LoginReport />
		</QueryClientProvider>,
	);
	expect(await screen.findByText("192.0.2.4")).toBeTruthy();
	expect(screen.getByText("https://app.example/login")).toBeTruthy();
	expect(screen.getByText("Компьютер")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Показать ещё" }));
	expect(await screen.findByText("192.0.2.9")).toBeTruthy();
	expect(mock.report).toHaveBeenLastCalledWith(
		{ target: undefined, before: "2" },
		expect.anything(),
	);
	await screen.findByRole("option", { name: "Анна" });
	fireEvent.change(screen.getByRole("combobox"), { target: { value: "u1" } });
	expect(await screen.findByText("Входов пока нет.")).toBeTruthy();
	expect(mock.report).toHaveBeenLastCalledWith(
		{ target: "u1", before: undefined },
		expect.anything(),
	);
});
