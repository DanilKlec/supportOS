// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";

const location = vi.hoisted(() => ({ pathname: "/bonuses", hash: "" }));
vi.mock("@tanstack/react-router", () => ({
	useRouterState: ({
		select,
	}: {
		select: (s: { location: typeof location }) => unknown;
	}) => select({ location }),
}));
vi.mock("@/features/bonuses/DepositBonusesPage", () => ({
	DepositBonusesPage: ({
		management,
		headerAction,
	}: {
		management: boolean;
		headerAction?: React.ReactNode;
	}) => (
		<div>
			<span>bonus:{String(management)}</span>
			{headerAction}
		</div>
	),
}));
vi.mock("@/features/bonuses/BonusToolsPage", () => ({
	BonusToolsPage: ({
		management,
		headerAction,
	}: {
		management: boolean;
		headerAction?: React.ReactNode;
	}) => (
		<div>
			<span>calculator:{String(management)}</span>
			{headerAction}
		</div>
	),
}));
vi.mock("@/features/project-emails/ProjectEmailsPage", () => ({
	ProjectEmailsPage: ({
		management,
		headerAction,
	}: {
		management: boolean;
		headerAction?: React.ReactNode;
	}) => (
		<div>
			<span>emails:{String(management)}</span>
			{headerAction}
		</div>
	),
}));

import { isContentReference } from "./navigation";
import { ReferencePage } from "./ReferencePage";

afterEach(() => {
	cleanup();
	useAuthStore.setState({ session: undefined });
});
function identity(permissions: string[]) {
	useAuthStore.setState({
		session: {
			accessToken: "test",
			user: {
				id: "u",
				email: "u@example.test",
				role: "admin",
				access: {
					status: "active",
					permissions,
					roles: [],
					version: 1,
					display_name: "",
				},
			},
		},
	});
}
it.each([
	["/bonuses", "", "bonus"],
	["/bonuses", "calculator", "calculator"],
	["/project-emails", "", "emails"],
])("work page %s#%s has no management even for editors", async (pathname, hash, label) => {
	Object.assign(location, { pathname, hash });
	identity([
		"knowledge.write",
		"bonuses.read",
		"bonuses.write",
		"projects.write",
	]);
	render(<ReferencePage />);
	expect(await screen.findByText(`${label}:false`)).toBeTruthy();
	expect(
		screen.getByRole("link", { name: "Управлять" }).getAttribute("href"),
	).toBe(`/qc#${label === "bonus" ? "bonuses" : label}`);
	expect(isContentReference(pathname, hash)).toBe(false);
});
it.each([
	["/bonuses", "content", "bonus", "bonuses.write"],
	["/bonuses", "content-calculator", "calculator", "bonuses.write"],
	["/project-emails", "content", "emails", "projects.write"],
])("content page %s#%s preserves editor access", async (pathname, hash, label, permission) => {
	Object.assign(location, { pathname, hash });
	identity(["knowledge.write", "bonuses.read", permission]);
	render(<ReferencePage />);
	expect(await screen.findByText(`${label}:false`)).toBeTruthy();
	expect(
		screen.getByRole("link", { name: "Управлять" }).getAttribute("href"),
	).toBe(`/qc#${label === "bonus" ? "bonuses" : label}`);
	expect(isContentReference(pathname, hash)).toBe(true);
});
it("content does not grant editing without write permission", async () => {
	Object.assign(location, { pathname: "/bonuses", hash: "content" });
	identity(["bonuses.read"]);
	render(<ReferencePage />);
	expect(await screen.findByText("bonus:false")).toBeTruthy();
});
