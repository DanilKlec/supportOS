// @vitest-environment jsdom
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("./bootstrap", () => ({ bootstrapAuth: vi.fn(async () => {}) }));

import { useAuthStore } from "@/store/auth.store";
import { requireAppAuth } from "./auth-guard";

afterEach(() => useAuthStore.setState({ session: undefined }));
it("blocks protected loaders on direct links and preserves return path", async () => {
	const loader = vi.fn();
	const root = createRootRoute({ beforeLoad: requireAppAuth });
	const protectedRoute = createRoute({
		getParentRoute: () => root,
		path: "/mail",
		loader,
	});
	const login = createRoute({ getParentRoute: () => root, path: "/login" });
	const router = createRouter({
		routeTree: root.addChildren([protectedRoute, login]),
		history: createMemoryHistory({
			initialEntries: ["/mail#inbox"],
		}),
	});
	// The router publishes a navigation only once a provider renders it.
	render(createElement(RouterProvider, { router }));
	await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
	cleanup();
	expect(loader).not.toHaveBeenCalled();
	expect(router.state.location).toMatchObject({
		pathname: "/login",
		search: { redirect: "/mail#inbox" },
	});
});
it("permits a signed-in route and the public login", async () => {
	await expect(
		requireAppAuth({ location: { pathname: "/login", href: "/login" } }),
	).resolves.toBeUndefined();
	useAuthStore.setState({
		session: {
			accessToken: "token",
			authVerified: true,
			user: {
				id: "u",
				email: "test@example.test",
				role: "support",
				access: {
					status: "active",
					permissions: ["work", "binds.read"],
					roles: [{ id: "support", name: "Support" }],
					version: 1,
					display_name: "",
				},
			},
		},
	});
	await expect(
		requireAppAuth({
			location: { pathname: "/binds", href: "/binds" },
		}),
	).resolves.toBeUndefined();
	await expect(
		requireAppAuth({ location: { pathname: "/", href: "/" } }),
	).resolves.toBeUndefined();
	await expect(
		requireAppAuth({
			location: { pathname: "/", href: "/#bind=example", hash: "bind=example" },
		}),
	).rejects.toMatchObject({ options: { to: "/binds", hash: "bind=example" } });
	await expect(
		requireAppAuth({ location: { pathname: "/admin", href: "/admin" } }),
	).rejects.toMatchObject({ options: { to: "/settings" } });
});
it("checks permissions before redirecting legacy pages and privileged hashes", async () => {
	useAuthStore.setState({
		session: {
			accessToken: "token",
			authVerified: true,
			user: {
				id: "u",
				email: "u@example.test",
				role: "support",
				access: {
					status: "active",
					permissions: ["roles.manage"],
					roles: [],
					version: 1,
					display_name: "",
				},
			},
		},
	});
	await expect(
		requireAppAuth({
			location: {
				pathname: "/settings/users",
				href: "/settings/users#roles",
				hash: "roles",
			},
		}),
	).rejects.toMatchObject({ options: { to: "/admin", hash: "roles" } });
	for (const location of [
		{ pathname: "/settings/users", href: "/settings/users" },
		{
			pathname: "/settings",
			href: "/settings#integrations-ai",
			hash: "integrations-ai",
		},
		{ pathname: "/admin", href: "/admin#audit", hash: "audit" },
	])
		await expect(requireAppAuth({ location })).rejects.toMatchObject({
			options: { to: "/settings", hash: "" },
		});
});

it("protects standalone ticket links with the same permission as the board", async () => {
	const pathname = "/tickets/123";
	const permissions = {
		status: "active" as const,
		roles: [],
		version: 1,
		display_name: "",
	};
	const approve = (allow: boolean) =>
		useAuthStore.setState({
			session: {
				accessToken: "test",
				authVerified: true,
				user: {
					id: "u",
					email: "u@example.test",
					role: "support",
					access: {
						...permissions,
						permissions: allow ? ["tickets.use"] : ["work", "tools"],
					},
				},
			},
		});
	approve(false);
	await expect(
		requireAppAuth({ location: { pathname, href: pathname } }),
	).rejects.toMatchObject({ options: { to: "/settings" } });
	approve(true);
	await expect(
		requireAppAuth({ location: { pathname, href: pathname } }),
	).resolves.toBeUndefined();
});
