// @vitest-environment jsdom

import { ToastProvider } from "#/shared/hooks/useToast";
import { ToastContainer } from "#/components/ui/Toast";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";
import type { StaffProfile } from "./account-types";

vi.mock("@tanstack/react-router", () => ({
	Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
	useRouterState: () => "",
}));
vi.mock("@/features/auth/AuthenticatorForm", () => ({
	AuthenticatorForm: () => null,
}));
const mock = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/services/authenticated-fetch", () => ({
	authenticatedFetch: mock.fetch,
}));

import { StaffProfilePage } from "./StaffProfilePage";

const catalog = {
	roles: [
		{
			id: "support",
			name: "Support",
			description: "",
			is_system: true,
			version: 1,
			level: 10,
			permissions: ["work", "mail.use"],
		},
		{
			id: "qc",
			name: "QC",
			description: "",
			is_system: true,
			version: 1,
			level: 30,
			permissions: ["work", "monitor.read"],
		},
		{
			id: "admin",
			name: "Admin",
			description: "",
			is_system: true,
			version: 1,
			level: 40,
			permissions: ["work", "users.manage", "roles.manage"],
		},
	],
	permissions: [
		{ id: "work", name: "Вход", description: "", creator_only: false },
		{
			id: "mail.use",
			name: "Рабочая почта",
			description: "",
			creator_only: false,
		},
		{
			id: "monitor.read",
			name: "Наблюдение за чатами",
			description: "",
			creator_only: false,
		},
		{
			id: "technical",
			name: "Технические",
			description: "",
			creator_only: true,
		},
	],
};

const base = (patch: Partial<StaffProfile> = {}): StaffProfile => ({
	user: {
		id: "user",
		email: "user@example.com",
		display_name: "Employee",
		status: "active",
		version: 4,
		roles: ["support"],
		created_at: "2026-11-01T10:00:00Z",
	},
	roles: [{ id: "support", name: "Support" }],
	permissions: ["mail.use", "work"],
	overrides: { grant: [], deny: [] },
	viewer: {
		self: false,
		manage: true,
		sections: ["overview", "mail", "tickets", "activity", "access", "security"],
	},
	mail: {
		sent: 12,
		sent30: 5,
		open: 2,
		pending: 1,
		closed: 9,
		mailboxes: [
			{
				id: "box",
				address: "support@example.com",
				department: "B2C",
				access: true,
				sent: 12,
				assigned: 3,
			},
		],
	},
	tickets: {
		created: 4,
		created30: 2,
		active: 1,
		resolved: 3,
		resolved30: 2,
		recent: [],
	},
	binds: null,
	chats: null,
	activity: [
		{
			kind: "mail",
			at: "2026-12-05T09:00:00Z",
			action: "closed",
			detail: { mailbox: "support@example.com" },
		},
	],
	...patch,
});

let profile: StaffProfile;
let client: QueryClient;
beforeEach(() => {
	profile = base();
	client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	useAuthStore.setState({
		session: {
			accessToken: "token",
			user: {
				id: "admin",
				email: "admin@example.com",
				role: "admin",
				access: {
					status: "active",
					version: 1,
					display_name: "",
					roles: [{ id: "admin", name: "Admin" }],
					permissions: [
						"work",
						"mail.use",
						"monitor.read",
						"users.manage",
						"roles.manage",
					],
				},
			},
		},
	});
	mock.fetch.mockImplementation(async (url, init) => {
		const action = new URL(url, "https://app.test").searchParams.get("action");
		if (init?.method === "POST") return Response.json({ ok: true });
		if (action === "catalog") return Response.json(catalog);
		if (action === "profile") return Response.json(profile);
		return Response.json({ pending: false, canResend: false, sentAt: null });
	});
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
	client.clear();
	useAuthStore.setState({ session: undefined });
});

const view = () =>
	render(
		<QueryClientProvider client={client}>
			<ToastProvider>
				<StaffProfilePage userId="user" />
				<ToastContainer />
			</ToastProvider>
		</QueryClientProvider>,
	);

it("shows statistics and only the sections the server allows", async () => {
	view();
	await screen.findByRole("heading", { name: "Employee" });
	expect(screen.getByText("отправлено писем")).toBeTruthy();
	expect(screen.queryByText("Последние действия")).toBeNull();
	expect(screen.queryByRole("tab", { name: /Чаты/ })).toBeNull();
	expect(screen.queryByRole("tab", { name: /Личные бинды/ })).toBeNull();
	fireEvent.click(screen.getByRole("tab", { name: /Почта/ }));
	expect(
		await screen.findByText("support@example.com", { selector: "span" }),
	).toBeTruthy();
	expect(
		screen.getByText("Учитываются только ящики, к которым есть доступ у вас."),
	).toBeTruthy();
	expect(
		mock.fetch.mock.calls.some(([url]) =>
			String(url).includes("action=profile&target=user"),
		),
	).toBe(true);
});

it("shows only the header and the history inside My account", async () => {
	profile = base({
		viewer: {
			self: true,
			manage: false,
			sections: ["overview", "mail", "activity"],
		},
	});
	render(
		<QueryClientProvider client={client}>
			<StaffProfilePage userId="user" embedded />
		</QueryClientProvider>,
	);
	await screen.findByText("Это вы");
	expect(screen.getByRole("heading", { name: "История" })).toBeTruthy();
	expect(screen.queryByRole("tablist")).toBeNull();
	expect(screen.queryByText("отправлено писем")).toBeNull();
	expect(screen.getByRole("button", { name: "Имя и аватар" })).toBeTruthy();
});

it("pages the history by ten entries", async () => {
	profile = base({
		viewer: { self: true, manage: false, sections: ["activity"] },
		activity: Array.from({ length: 23 }, (_, i) => ({
			kind: "login",
			at: new Date(Date.UTC(2026, 0, 30 - i)).toISOString(),
			action: "mfa_verified",
			detail: {
				browser: `B${i}`,
				os: "Windows",
				device: "desktop",
				...(i === 0
					? { ip: "203.0.113.7", source: "https://app.example/login" }
					: {}),
			},
		})),
	});
	render(
		<QueryClientProvider client={client}>
			<StaffProfilePage userId="user" embedded />
		</QueryClientProvider>,
	);
	await screen.findByText("Страница 1 из 3");
	expect(screen.getByText("Компьютер · B0 · Windows")).toBeTruthy();
	expect(screen.getAllByText("IP-адрес")[0]).toBeTruthy();
	expect(screen.getByText("203.0.113.7")).toBeTruthy();
	expect(screen.getByText("https://app.example/login")).toBeTruthy();
	expect(document.querySelectorAll(".staff-profile-timeline li")).toHaveLength(
		10,
	);
	fireEvent.click(screen.getByRole("button", { name: "Следующая страница" }));
	fireEvent.click(screen.getByRole("button", { name: "Следующая страница" }));
	expect(screen.getByText("Страница 3 из 3")).toBeTruthy();
	expect(document.querySelectorAll(".staff-profile-timeline li")).toHaveLength(
		3,
	);
	expect(
		(screen.getByRole("button", { name: "Следующая страница" }) as HTMLButtonElement)
			.disabled,
	).toBe(true);
});

it("grants and denies individual permissions on top of the roles in one confirmed update", async () => {
	view();
	await screen.findByRole("heading", { name: "Employee" });
	fireEvent.click(screen.getByRole("tab", { name: /Роли и права/ }));
	fireEvent.click(
		await screen.findByRole("radio", { name: "Наблюдение за чатами: Выдать" }),
	);
	fireEvent.click(
		screen.getByRole("radio", { name: "Рабочая почта: Запретить" }),
	);
	expect(screen.queryByRole("radio", { name: /Технические/ })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Сохранить доступ" }));
	expect(screen.getByText("+ Наблюдение за чатами")).toBeTruthy();
	expect(screen.getByText("− Рабочая почта")).toBeTruthy();
	fireEvent.click(
		screen.getByRole("button", { name: "Подтвердить изменения" }),
	);
	await screen.findByText("Изменения сохранены");
	const request = mock.fetch.mock.calls.find(
		([, init]) => init?.method === "POST",
	);
	expect(JSON.parse(request![1].body)).toEqual({
		action: "user.update",
		confirmed: true,
		payload: {
			id: "user",
			version: 4,
			display_name: "Employee",
			roles: ["support"],
			status: "active",
			overrides: { grant: ["monitor.read"], deny: ["mail.use"] },
		},
	});
});

it("approves a pending registration with roles only, without touching individual permissions", async () => {
	profile = base({
		user: { ...base().user, status: "pending", roles: [], version: 1 },
		roles: [],
		permissions: [],
	});
	view();
	await screen.findByRole("heading", { name: "Employee" });
	fireEvent.click(screen.getByRole("tab", { name: /Роли и права/ }));
	const approve = await screen.findByRole("button", {
		name: "Подтвердить и выдать роли",
	});
	expect((approve as HTMLButtonElement).disabled).toBe(true);
	fireEvent.click(screen.getByRole("checkbox", { name: "Support" }));
	fireEvent.click(screen.getByRole("checkbox", { name: "QC" }));
	fireEvent.click(approve);
	fireEvent.click(
		screen.getByRole("button", { name: "Подтвердить изменения" }),
	);
	await screen.findByText("Изменения сохранены");
	const requests = mock.fetch.mock.calls.filter(
		([, init]) => init?.method === "POST",
	);
	expect(requests).toHaveLength(1);
	expect(JSON.parse(requests[0][1].body)).toEqual({
		action: "user.update",
		confirmed: true,
		payload: {
			id: "user",
			version: 1,
			display_name: "Employee",
			roles: ["support", "qc"],
			status: "active",
		},
	});
});

it("keeps own and higher-privileged profiles read-only", async () => {
	profile = base({
		viewer: {
			self: true,
			manage: true,
			sections: ["overview", "activity", "access"],
		},
		overrides: { grant: ["monitor.read"], deny: [] },
		permissions: ["monitor.read", "work"],
	});
	view();
	await screen.findByText("Это вы");
	fireEvent.click(screen.getByRole("button", { name: "Имя и аватар" }));
	expect(
		await screen.findByRole("button", { name: "Сохранить имя" }),
	).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Готово" }));
	expect(screen.queryByRole("button", { name: "Сохранить имя" })).toBeNull();
	expect(screen.getByText("Личные права: 1")).toBeTruthy();
	fireEvent.click(screen.getByRole("tab", { name: /Роли и права/ }));
	await screen.findByText(/Свои роли и права изменить нельзя/);
	expect(screen.queryByRole("button", { name: "Сохранить доступ" })).toBeNull();
	expect(screen.queryByRole("tab", { name: /Безопасность/ })).toBeNull();
	cleanup();
	profile = base({ permissions: ["technical", "work"] });
	view();
	await screen.findByRole("heading", { name: "Employee" });
	fireEvent.click(screen.getByRole("tab", { name: /Роли и права/ }));
	await screen.findByText(/нужны права не ниже прав сотрудника/);
	expect(screen.queryByRole("button", { name: "Сохранить доступ" })).toBeNull();
});

it("lets a Creator edit another Creator and their own access, keeping their own Creator role", async () => {
	const session = useAuthStore.getState().session;
	const access = session?.user.access;
	if (!session || !access) throw new Error("no session");
	useAuthStore.setState({
		session: {
			...session,
			user: {
				...session.user,
				access: {
					...access,
					roles: [{ id: "creator", name: "Creator" }],
				},
			},
		},
	});
	catalog.roles.push({
		id: "creator",
		name: "Creator",
		description: "",
		is_system: true,
		version: 1,
		level: 100,
		permissions: ["work", "technical"],
	});
	try {
		profile = base({
			user: { ...base().user, roles: ["creator"] },
			roles: [{ id: "creator", name: "Creator" }],
			permissions: ["technical", "work"],
		});
		view();
		await screen.findByRole("heading", { name: "Employee" });
		fireEvent.click(screen.getByRole("tab", { name: /Роли и права/ }));
		expect(
			await screen.findByRole("button", { name: "Сохранить доступ" }),
		).toBeTruthy();
		expect(screen.queryByText(/Аккаунт Creator защищён/)).toBeNull();
		cleanup();
		profile = base({
			user: { ...base().user, roles: ["creator"] },
			roles: [{ id: "creator", name: "Creator" }],
			viewer: {
				self: true,
				manage: true,
				sections: ["overview", "activity", "access"],
			},
		});
		view();
		await screen.findByRole("heading", { name: "Employee" });
		fireEvent.click(screen.getByRole("tab", { name: /Роли и права/ }));
		expect(
			await screen.findByText(/Роль Creator и активный статус/),
		).toBeTruthy();
		expect(
			(screen.getByLabelText("Статус аккаунта") as HTMLSelectElement).disabled,
		).toBe(true);
	} finally {
		catalog.roles.pop();
	}
});
