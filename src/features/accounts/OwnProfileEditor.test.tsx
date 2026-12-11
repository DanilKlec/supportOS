// @vitest-environment jsdom

import { ToastContainer } from "#/components/ui/Toast";
import { ToastProvider } from "#/shared/hooks/useToast";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";

const mock = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/services/authenticated-fetch", () => ({
	authenticatedFetch: mock.fetch,
}));

import { OwnProfileEditor } from "./OwnProfileEditor";

beforeEach(() => {
	useAuthStore.setState({
		session: {
			accessToken: "token",
			user: {
				id: "11111111-1111-4111-8111-111111111111",
				email: "anna@example.com",
				role: "support",
				access: {
					status: "active",
					version: 1,
					display_name: "Anna",
					roles: [{ id: "support", name: "Support" }],
					permissions: ["work"],
				},
			},
		},
	});
	mock.fetch.mockResolvedValue(
		Response.json({ display_name: "Анна Петрова", avatar_path: null }),
	);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
	useAuthStore.setState({ session: undefined });
});

it("saves the user's own name and updates the signed-in session", async () => {
	render(
		<QueryClientProvider client={new QueryClient()}>
			<ToastProvider>
				<OwnProfileEditor initials="AN" />
				<ToastContainer />
			</ToastProvider>
		</QueryClientProvider>,
	);
	const save = screen.getByRole("button", { name: "Сохранить имя" });
	expect((save as HTMLButtonElement).disabled).toBe(true);
	fireEvent.change(screen.getByLabelText("Имя в команде"), {
		target: { value: "  Анна Петрова " },
	});
	fireEvent.click(save);
	expect(await screen.findByText("Имя сохранено")).toBeTruthy();
	const [url, init] = mock.fetch.mock.calls[0];
	expect(String(url)).toContain("action=own-profile");
	expect(JSON.parse(init.body)).toEqual({ display_name: "Анна Петрова" });
	expect(useAuthStore.getState().session?.user.access?.display_name).toBe(
		"Анна Петрова",
	);
	expect(screen.queryByRole("button", { name: "Удалить" })).toBeNull();
});
