// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";

vi.mock("@tanstack/react-router", () => ({
	Link: ({
		to,
		hash,
		children,
		...props
	}: ComponentProps<"a"> & { to: string; hash?: string }) => (
		<a href={hash ? `${to}#${hash}` : to} {...props}>
			{children}
		</a>
	),
}));

import { ToolsMenu } from "./ToolsMenu";

afterEach(cleanup);

function setup(permissions: string[]) {
	useAuthStore.setState({
		session: {
			accessToken: "test",
			user: {
				id: "test",
				email: "test@example.com",
				role: "support",
				access: {
					status: "active",
					roles: [],
					permissions,
					version: 1,
					display_name: "",
				},
			},
		},
	});
	render(<ToolsMenu />);
	const trigger = screen.getByRole("button", { name: "Меню пространства" });
	fireEvent.click(trigger);
	return trigger;
}

it("groups allowed destinations and searches within the page", () => {
	setup(["work", "chats.use", "mail.use", "tickets.use", "binds.read", "tools"]);
	const panel = within(
		screen.getByRole("region", { name: "Разделы и инструменты" }),
	);
	expect(panel.getByRole("link", { name: "Бинды" }).getAttribute("href")).toBe(
		"/binds",
	);
	expect(panel.queryByRole("link", { name: "Администрирование" })).toBeNull();
	expect(panel.queryByRole("link", { name: "Оформление" })).toBeNull();
	const search = panel.getByRole("searchbox");
	fireEvent.change(search, { target: { value: "чаты" } });
	expect(panel.getByRole("link", { name: "Чаты" }).getAttribute("href")).toBe(
		"/inbox",
	);
	expect(panel.queryByRole("link", { name: "Бинды" })).toBeNull();
	fireEvent.change(search, { target: { value: "Спортивные" } });
	expect(panel.getByText("Разделы не найдены")).toBeTruthy();
});

it("keeps the surrounding page interactive and restores focus on Escape", () => {
	const trigger = setup(["work", "chats.use", "binds.read", "users.manage"]);
	expect(screen.queryByRole("dialog")).toBeNull();
	const panel = screen.getByRole("region", { name: "Разделы и инструменты" });
	expect(document.activeElement).toBe(panel);
	expect(
		within(panel).getByRole("link", { name: "Администрирование" }),
	).toBeTruthy();
	fireEvent.keyDown(panel, { key: "Escape" });
	expect(
		screen.queryByRole("region", { name: "Разделы и инструменты" }),
	).toBeNull();
	expect(trigger.getAttribute("aria-expanded")).toBe("false");
	expect(document.activeElement).toBe(trigger);
});
