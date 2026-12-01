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
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { knowledgeService } from "@/services/knowledge.service";
import { useModalStore } from "@/shared/modals/modal.store";
import { useKnowledgeStore } from "@/store";
import { useAuthStore } from "@/store/auth.store";
import { useBindLinksStore } from "@/store/bind-links.store";
import { Sidebar } from "@/widgets/Sidebar/Sidebar";
import { BindWorkspace } from "@/widgets/Workspace/BindWorkspace";

const mock = vi.hoisted(() => ({
	accounts: vi.fn(),
	list: vi.fn(),
	branches: vi.fn(),
	proposals: vi.fn(),
	history: vi.fn(),
	branchAction: vi.fn(),
	personal: vi.fn(),
	users: vi.fn(),
	save: vi.fn(),
	savePersonal: vi.fn(),
	resetPersonal: vi.fn(),
	copy: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => vi.fn(),
	useRouterState: () => "/",
}));
vi.mock("@/services/authenticated-fetch", () => ({
	authenticatedFetch: mock.accounts,
}));
vi.mock("@/services/shared-binds.service", () => ({
	sharedBindsService: mock,
}));
vi.mock("@/app/bootstrap", () => ({ bootstrapApp: async () => undefined }));
vi.mock("@/services/bind-workspace.service", () => ({
	bindWorkspaceKey: (actor: string) => ["bind-workspace", actor],
	readBindWorkspace: async (client: QueryClient, actor: string) => {
		const [common, personal, branches] = await Promise.all([
			mock.list(),
			mock.personal(),
			mock.branches(),
		]);
		client.setQueryData(["shared-binds", actor], common);
		client.setQueryData(["personal-binds", actor, actor], personal);
		client.setQueryData(["bind-branches", actor], branches);
		return {
			categories: [],
			folders: [],
			binds: [...common, ...personal],
			branches,
		};
	},
}));
vi.mock("@/shared/hooks/useToast", () => ({
	useToast: () => ({ showToast: vi.fn() }),
}));
vi.mock("@/shared/lib/clipboard", () => ({ copyToClipboard: mock.copy }));

import {
	matchLocalBind,
	WorkspaceSharedBindViewer,
} from "./WorkspaceSharedBinds";
import { WorkspaceSharedBindsSync } from "./WorkspaceSharedBindsSync";
import { resolveBranch } from "./useWorkspaceSharedBinds";

const base = {
	id: "common",
	favorite: false,
	archived: false,
	createdAt: "2026-09-10T10:00:00Z",
	slug: "common",
	ownerId: null,
	categoryId: "shared",
	translations: [
		{
			language: "ru",
			title: "Общий ответ",
			content: "Исходный текст",
			updatedAt: "",
		},
	],
	tags: [],
	updatedAt: "2026-09-10T10:00:00Z",
};
beforeEach(() => {
	vi.resetAllMocks();
	localStorage.clear();
	useModalStore.getState().closeModal();
	useBindLinksStore.setState({ accounts: {} });
	useKnowledgeStore.setState({
		binds: [],
		remoteBinds: [],
		favorites: [],
		pinnedTabs: [],
		language: "ru",
		categories: [{ id: "shared", ownerId: null, name: "Общее", order: 1 }],
		folders: [],
	});
	useAuthStore.setState({
		session: {
			accessToken: "test",
			user: {
				id: "support",
				email: "test@example.com",
				role: "support",
				access: {
					status: "active",
					roles: [],
					permissions: ["binds.read"],
					version: 1,
					display_name: "",
				},
			},
		},
	});
	mock.branches.mockResolvedValue({ choices: {}, incoming: [], outgoing: [] });
	mock.proposals.mockResolvedValue([]);
	mock.history.mockResolvedValue([]);
	mock.accounts.mockResolvedValue({
		ok: true,
		json: async () => ({ users: [], hasMore: false }),
	});
	mock.branchAction.mockResolvedValue({ ok: true });
	mock.list.mockResolvedValue([base]);
	mock.personal.mockResolvedValue([]);
	mock.copy.mockResolvedValue(true);
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});
function show() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	render(
		<QueryClientProvider client={client}>
			<WorkspaceSharedBindViewer id="common" />
		</QueryClientProvider>,
	);
	return client;
}

it("copies the displayed branch and language after switching between mine and common", async () => {
	const common = {
		...base,
		translations: [
			...base.translations,
			{
				language: "en",
				title: "Common answer",
				content: "Common text",
				updatedAt: "",
			},
		],
	};
	const own = {
		...common,
		id: "personal",
		ownerId: "support",
		sourceBindId: base.id,
		translations: [
			{
				language: "ru",
				title: "Личный ответ",
				content: "Мой текст",
				updatedAt: "",
			},
			{ language: "en", title: "My answer", content: "My text", updatedAt: "" },
		],
	};
	mock.list.mockResolvedValue([common]);
	mock.personal.mockResolvedValue([own]);
	show();
	await screen.findByRole("heading", { name: "Личный ответ", level: 1 });
	fireEvent.keyDown(window, { code: "KeyC", key: "с", ctrlKey: true });
	expect(mock.copy).toHaveBeenLastCalledWith("Мой текст");
	fireEvent.keyDown(window, { code: "ArrowRight" });
	await screen.findByRole("heading", { name: "My answer", level: 1 });
	fireEvent.keyDown(window, { code: "KeyC", metaKey: true });
	expect(mock.copy).toHaveBeenLastCalledWith("My text");
	fireEvent.click(screen.getByRole("button", { name: "Общая" }));
	await screen.findByRole("heading", { name: "Common answer", level: 1 });
	await waitFor(() =>
		expect(
			screen.getByRole("button", { name: "Общая" }).hasAttribute("disabled"),
		).toBe(false),
	);
	fireEvent.keyDown(window, { code: "KeyC", ctrlKey: true });
	expect(mock.copy).toHaveBeenLastCalledWith("Common text");
	fireEvent.keyDown(window, { code: "ArrowLeft" });
	await screen.findByRole("heading", { name: "Общий ответ", level: 1 });
	fireEvent.keyDown(window, { code: "KeyC" });
	expect(mock.copy).toHaveBeenLastCalledWith("Исходный текст");
	expect(mock.save).not.toHaveBeenCalled();
	expect(mock.savePersonal).not.toHaveBeenCalled();
});

it("opens a single material from the unified tree and switches personal and common branches inside the bind", async () => {
	const own = {
		...base,
		id: "personal",
		ownerId: "support",
		sourceBindId: base.id,
		translations: [
			{ ...base.translations[0], title: "Мой вариант", content: "Мой ответ" },
		],
	};
	mock.personal.mockResolvedValue([own]);
	useKnowledgeStore
		.getState()
		.setKnowledge({
			binds: [own],
			expandedFolders: ["shared"],
			openedTabs: [],
			activeTab: undefined,
			selectedBind: undefined,
		});
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	try {
		render(
			<QueryClientProvider client={client}>
				<WorkspaceSharedBindsSync />
				<Sidebar />
				<BindWorkspace />
			</QueryClientProvider>,
		);
		const tree = await screen.findByRole("tree", { name: "Дерево материалов" });
		fireEvent.click(
			await within(tree).findByRole("button", { name: "Мой вариант" }),
		);
		await screen.findByRole("heading", { name: "Мой вариант", level: 1 });
		expect(screen.getAllByRole("tree")).toHaveLength(1);
		expect(
			within(tree).queryByRole("button", { name: "Общий ответ" }),
		).toBeNull();
		fireEvent.click(
			within(screen.getByRole("group", { name: "Ветка бинда" })).getByRole(
				"button",
				{ name: "Общая" },
			),
		);
		await screen.findByRole("heading", { name: "Общий ответ", level: 1 });
		await waitFor(() =>
			expect(
				screen.getByRole("button", { name: "Моя" }).hasAttribute("disabled"),
			).toBe(false),
		);
		fireEvent.click(screen.getByRole("button", { name: "Моя" }));
		await screen.findByRole("heading", { name: "Мой вариант", level: 1 });
		expect(
			within(tree).getAllByRole("button", { name: "Мой вариант" }),
		).toHaveLength(1);
		expect(mock.save).not.toHaveBeenCalled();
		expect(mock.savePersonal).not.toHaveBeenCalled();
	} finally {
		client.clear();
	}
});

it("runs library hotkeys against the linked record, and E copies a received answer into my editor", async () => {
	const local = {
		...base,
		id: "library",
		ownerId: "support",
		sourceBindId: base.id,
	};
	useKnowledgeStore.setState({ binds: [local] });
	mock.branches.mockResolvedValue({
		choices: { common: "received" },
		incoming: [
			{
				id: "received",
				sourceId: base.id,
				sender: "Коллега",
				bind: {
					...base,
					id: "theirs",
					translations: [
						{
							...base.translations[0],
							title: "Ответ коллеги",
							content: "Чужой ответ",
						},
					],
				},
			},
		],
		outgoing: [],
	});
	const duplicate = vi
		.spyOn(knowledgeService, "duplicateBind")
		.mockReturnValue(local);
	const favorite = vi
		.spyOn(knowledgeService, "toggleFavorite")
		.mockReturnValue(true);
	show();
	await screen.findByRole("heading", { name: "Ответ коллеги", level: 1 });
	fireEvent.keyDown(window, { code: "KeyC", ctrlKey: true });
	expect(mock.copy).toHaveBeenCalledWith("Чужой ответ");
	fireEvent.keyDown(window, { code: "KeyD" });
	fireEvent.keyDown(window, { code: "KeyF" });
	fireEvent.keyDown(window, { code: "KeyP" });
	expect(duplicate).toHaveBeenCalledWith(local.id);
	expect(favorite).toHaveBeenCalledWith(local.id);
	expect(useKnowledgeStore.getState().pinnedTabs).toEqual([local.id]);
	fireEvent.keyDown(window, { code: "KeyE" });
	expect(
		(screen.getByLabelText("Текст ответа") as HTMLTextAreaElement).value,
	).toBe("Чужой ответ");
	expect(mock.save).not.toHaveBeenCalled();
	expect(mock.savePersonal).not.toHaveBeenCalled();
});

it("opens a common bind on the common branch unless a personal branch or explicit choice exists", () => {
	expect(resolveBranch(base, undefined, undefined).branch).toBe("main");
	expect(
		resolveBranch(base, { ...base, ownerId: "support" }, undefined).branch,
	).toBe("mine");
	expect(
		resolveBranch(base, undefined, {
			choices: { common: "mine" },
			incoming: [],
			outgoing: [],
		}).branch,
	).toBe("mine");
});

it("does not mistake the shared runtime copy for a personal branch", async () => {
	useKnowledgeStore.setState({ binds: [base] });
	const client = show();
	render(
		<QueryClientProvider client={client}>
			<WorkspaceSharedBindsSync />
		</QueryClientProvider>,
	);
	await screen.findByRole("heading", { name: "Общий ответ", level: 1 });
	expect(
		screen.getByRole("button", { name: /Общая/ }).getAttribute("aria-pressed"),
	).toBe("true");
	expect(screen.queryByText(/Основная ветка обновилась/)).toBeNull();
	await waitFor(() =>
		expect(useKnowledgeStore.getState().remoteBinds[0]?.id).toBe(base.id),
	);
	expect(useKnowledgeStore.getState().remoteBinds[0]?.ownerId).toBeNull();
});

it("exposes folder and archive actions for the linked library bind in the shared viewer", async () => {
	const local = {
		...base,
		id: "library-bind",
		ownerId: "support",
		sourceBindId: base.id,
	};
	useKnowledgeStore.setState({ binds: [local] });
	show();
	await screen.findByRole("heading", { name: "Общий ответ", level: 1 });
	fireEvent.click(screen.getByLabelText("Действия бинда"));
	fireEvent.click(
		await screen.findByRole("button", { name: "Переместить в папку" }),
	);
	expect(useModalStore.getState().activeModal).toMatchObject({
		type: "moveBind",
		payload: { bindId: "library-bind" },
	});
	fireEvent.click(screen.getByLabelText("Действия бинда"));
	fireEvent.click(await screen.findByRole("button", { name: "В архив" }));
	expect(useModalStore.getState().activeModal).toMatchObject({
		type: "deleteNode",
		payload: { id: "library-bind", type: "bind" },
	});
	expect(mock.resetPersonal).not.toHaveBeenCalled();
});
it.each([
	undefined,
	null,
	"missing-personal-bind",
])("keeps library actions after returning to common with an unresolved link=%s", async (link) => {
	const own = {
		...base,
		id: "personal",
		ownerId: "support",
		sourceBindId: base.id,
		translations: [
			{
				language: "ru",
				title: "Личный ответ",
				content: "Мой текст",
				updatedAt: base.updatedAt,
			},
		],
	};
	useKnowledgeStore.setState({ binds: [base, own] });
	if (link !== undefined)
		useBindLinksStore.setState({ accounts: { support: { common: link } } });
	mock.personal.mockResolvedValue([own]);
	show();
	await screen.findByRole("heading", { name: "Личный ответ", level: 1 });
	fireEvent.click(screen.getByRole("button", { name: "Общая" }));
	await screen.findByRole("heading", { name: "Общий ответ", level: 1 });
	await waitFor(() =>
		expect(mock.branchAction).toHaveBeenCalledWith("choose", {
			sourceId: base.id,
			branch: "main",
		}),
	);
	fireEvent.click(screen.getByLabelText("Действия бинда"));
	for (const name of ["Дублировать", "В избранное", "Закрепить вкладку"])
		expect(await screen.findByRole("button", { name })).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Переместить в папку" }));
	expect(useModalStore.getState().activeModal).toMatchObject({
		type: "moveBind",
		payload: { bindId: base.id },
	});
	fireEvent.click(screen.getByLabelText("Действия бинда"));
	fireEvent.click(await screen.findByRole("button", { name: "В архив" }));
	expect(useModalStore.getState().activeModal).toMatchObject({
		type: "deleteNode",
		payload: { id: base.id, type: "bind" },
	});
	expect(mock.resetPersonal).not.toHaveBeenCalled();
	expect(mock.save).not.toHaveBeenCalled();
	if (link !== undefined)
		expect(useBindLinksStore.getState().accounts.support.common).toBe(link);
});

it.each([
	false,
	true,
])("does not expose library mutations for a remote-only or archived=%s runtime bind", async (archived) => {
	useKnowledgeStore.setState({
		binds: archived ? [{ ...base, archived: true }] : [],
	});
	show();
	await screen.findByRole("heading", { name: "Общий ответ", level: 1 });
	fireEvent.click(screen.getByLabelText("Действия бинда"));
	await screen.findByRole("button", { name: "Связь версий" });
	for (const name of ["Переместить в папку", "Дублировать", "В архив"])
		expect(screen.queryByRole("button", { name })).toBeNull();
});

it("keeps actions after saving a personal override that replaces the linked runtime record", async () => {
	const own = {
		...base,
		id: "personal",
		ownerId: "support",
		sourceBindId: base.id,
		translations: [
			{
				language: "ru",
				title: "Личный ответ",
				content: "Мой текст",
				updatedAt: base.updatedAt,
			},
		],
	};
	useKnowledgeStore.setState({ binds: [base] });
	useBindLinksStore.setState({ accounts: { support: { common: base.id } } });
	mock.savePersonal.mockImplementation(async () => {
		mock.personal.mockResolvedValue([own]);
		useKnowledgeStore.setState({ binds: [own] });
		return own;
	});
	show();
	fireEvent.click(
		await screen.findByRole("button", { name: "Изменить для себя" }),
	);
	fireEvent.change(screen.getByLabelText("Текст ответа"), {
		target: { value: own.translations[0].content },
	});
	fireEvent.click(
		screen.getByRole("button", { name: "Сохранить личную версию" }),
	);
	await screen.findByRole("heading", { name: "Личный ответ", level: 1 });
	await waitFor(() =>
		expect(mock.branchAction).toHaveBeenCalledWith("choose", {
			sourceId: base.id,
			branch: "mine",
		}),
	);
	fireEvent.click(screen.getByRole("button", { name: "Общая" }));
	await screen.findByRole("heading", { name: "Общий ответ", level: 1 });
	fireEvent.click(screen.getByLabelText("Действия бинда"));
	fireEvent.click(await screen.findByRole("button", { name: "В архив" }));
	expect(useModalStore.getState().activeModal).toMatchObject({
		type: "deleteNode",
		payload: { id: own.id, type: "bind" },
	});
	expect(mock.save).not.toHaveBeenCalled();
	expect(mock.resetPersonal).not.toHaveBeenCalled();
	expect(useBindLinksStore.getState().accounts.support.common).toBe(base.id);
});

it("Support can save a personal version without changing the common original", async () => {
	mock.savePersonal.mockResolvedValue({
		...base,
		id: "personal",
		ownerId: "support",
		sourceBindId: "common",
	});
	show();
	fireEvent.click(
		await screen.findByRole("button", { name: "Изменить для себя" }),
	);
	fireEvent.change(screen.getByLabelText("Текст ответа"), {
		target: { value: "Моя формулировка" },
	});
	fireEvent.click(
		screen.getByRole("button", { name: "Сохранить личную версию" }),
	);
	await waitFor(() => expect(mock.savePersonal).toHaveBeenCalled());
	expect(mock.savePersonal.mock.calls[0][0]).toMatchObject({
		userId: "support",
		source: { id: "common" },
		translations: [{ content: "Моя формулировка" }],
	});
	expect(mock.save).not.toHaveBeenCalled();
	expect(
		screen.queryByRole("button", { name: "Бинды сотрудников" }),
	).toBeNull();
});
it("Support has no editor for common originals", async () => {
	show();
	fireEvent.click(await screen.findByRole("button", { name: "Общая" }));
	await screen.findAllByRole("heading", { name: "Общий ответ", level: 1 });
	expect(
		screen.queryByRole("button", { name: "Изменить для всех" }),
	).toBeNull();
	expect(screen.queryByRole("button", { name: "Добавить бинд" })).toBeNull();
});
it("a failed save keeps the draft open and shows an error", async () => {
	mock.savePersonal.mockRejectedValue(new Error("Версия уже изменена"));
	show();
	fireEvent.click(
		await screen.findByRole("button", { name: "Изменить для себя" }),
	);
	fireEvent.change(screen.getByLabelText("Текст ответа"), {
		target: { value: "Не терять черновик" },
	});
	fireEvent.click(
		screen.getByRole("button", { name: "Сохранить личную версию" }),
	);
	expect(await screen.findByRole("alert")).toBeTruthy();
	expect(
		(screen.getByLabelText("Текст ответа") as HTMLTextAreaElement).value,
	).toBe("Не терять черновик");
});

it("recipient selects a shared branch and can only copy it into their own", async () => {
	useKnowledgeStore.setState({ binds: [base] });
	mock.branches.mockResolvedValue({
		choices: { common: "grant" },
		incoming: [
			{
				id: "grant",
				sourceId: "common",
				sender: "Коллега",
				bind: {
					...base,
					id: "theirs",
					translations: [
						{
							language: "ru",
							title: "Ответ коллеги",
							content: "Чужая формулировка",
						},
					],
				},
			},
		],
		outgoing: [],
	});
	show();
	expect(
		await screen.findByRole("heading", { name: "Ответ коллеги", level: 1 }),
	).toBeTruthy();
	fireEvent.click(screen.getByLabelText("Действия бинда"));
	fireEvent.click(await screen.findByRole("button", { name: "В архив" }));
	expect(useModalStore.getState().activeModal).toMatchObject({
		type: "deleteNode",
		payload: { id: base.id, type: "bind" },
	});
	fireEvent.click(
		screen.getByRole("button", { name: "Скопировать в мою ветку" }),
	);
	expect(
		(screen.getByLabelText("Текст ответа") as HTMLTextAreaElement).value,
	).toBe("Чужая формулировка");
	expect(
		screen.queryByRole("button", { name: "Изменить для всех" }),
	).toBeNull();
});

it("matches stable ids or a unique slug without guessing duplicate titles", () => {
	expect(matchLocalBind(base, [{ ...base, id: "local" }])?.id).toBe("local");
	expect(
		matchLocalBind(base, [
			{ ...base, id: "one" },
			{ ...base, id: "two" },
		]),
	).toBeUndefined();
	expect(
		matchLocalBind(base, [
			{ ...base, id: "linked", slug: "different", sourceBindId: base.id },
		])?.id,
	).toBe("linked");
});
it("offers sharing before a personal branch exists", async () => {
	mock.accounts.mockResolvedValue({
		ok: true,
		json: async () => ({
			users: [
				{ id: "recipient", display_name: "Ivan", email: "ivan@example.com" },
			],
			hasMore: false,
		}),
	});
	mock.branchAction.mockImplementation(async (action) => {
		if (action === "share")
			mock.branches.mockResolvedValue({
				choices: {},
				incoming: [],
				outgoing: [
					{
						id: "share",
						sourceId: "common",
						recipient: "Ivan",
						email: "ivan@example.com",
					},
				],
			});
		if (action === "revoke")
			mock.branches.mockResolvedValue({
				choices: {},
				incoming: [],
				outgoing: [],
			});
		return { ok: true };
	});
	show();
	fireEvent.click(await screen.findByRole("button", { name: "Поделиться" }));
	expect(
		screen.getByRole("textbox", { name: "Поиск по имени или email" }),
	).toBeTruthy();
	fireEvent.click(await screen.findByRole("button", { name: /Ivan/ }));
	fireEvent.click(screen.getByRole("button", { name: "Предоставить доступ" }));
	await screen.findByText("Уже имеет доступ");
	expect(mock.branchAction).toHaveBeenCalledWith("share", {
		sourceId: "common",
		email: "ivan@example.com",
	});
	fireEvent.click(screen.getByRole("button", { name: /Ivan/ }));
	const form = screen
		.getByRole("button", { name: "Предоставить доступ" })
		.closest("form");
	if (!form) throw new Error("Share form missing");
	fireEvent.submit(form);
	expect(
		mock.branchAction.mock.calls.filter(([action]) => action === "share"),
	).toHaveLength(1);
	fireEvent.click(screen.getByRole("button", { name: "Отозвать доступ" }));
	await waitFor(() =>
		expect(screen.queryByText("Уже имеет доступ")).toBeNull(),
	);
	expect(
		(screen.getByRole("button", { name: /Ivan/ }) as HTMLButtonElement)
			.disabled,
	).toBe(false);
});

it("switches immediately while saving and rolls back a failed preference", async () => {
	let rejectSave: (error: Error) => void = () => {};
	mock.personal.mockResolvedValue([
		{
			...base,
			id: "personal",
			sourceBindId: "common",
			translations: [
				{ language: "ru", title: "Личный ответ", content: "Мой текст" },
			],
		},
	]);
	mock.branchAction.mockImplementation(
		() =>
			new Promise((_, reject) => {
				rejectSave = reject;
			}),
	);
	show();
	await screen.findByRole("heading", { name: "Личный ответ", level: 1 });
	fireEvent.click(screen.getByRole("button", { name: "Общая" }));
	await screen.findByRole("heading", { name: "Общий ответ", level: 1 });
	rejectSave(new Error("Сохранение не удалось"));
	await screen.findByRole("alert");
	await screen.findByRole("heading", { name: "Личный ответ", level: 1 });
});

it("requires reviewing the exact common draft before publishing", async () => {
	const { SharedBindEditor } = await import("./SharedBindsPage");
	render(
		<SharedBindEditor original={base} onClose={() => {}} onSaved={() => {}} />,
	);
	fireEvent.change(screen.getByLabelText("Текст ответа"), {
		target: { value: "Обновление" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Проверить изменения" }));
	expect(mock.save).not.toHaveBeenCalled();
	expect(screen.getByText("Проверка перед публикацией")).toBeTruthy();
	fireEvent.change(screen.getByLabelText("Текст ответа"), {
		target: { value: "Другая правка" },
	});
	expect(
		screen.queryByRole("button", { name: "Опубликовать для всех" }),
	).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Проверить изменения" }));
	mock.save.mockResolvedValue(base);
	fireEvent.click(
		screen.getByRole("button", { name: "Опубликовать для всех" }),
	);
	await waitFor(() =>
		expect(mock.save).toHaveBeenCalledWith(
			expect.objectContaining({
				translations: expect.arrayContaining([
					expect.objectContaining({ content: "Другая правка" }),
				]),
			}),
		),
	);
});

it("recovers a personal draft after remount and removes it after successful save", async () => {
	const { SharedBindEditor } = await import("./SharedBindsPage");
	const save = vi.fn().mockResolvedValue(base);
	const first = render(
		<SharedBindEditor
			personal
			original={base}
			save={save}
			onClose={() => {}}
			onSaved={() => {}}
		/>,
	);
	fireEvent.change(screen.getByLabelText("Текст ответа"), {
		target: { value: "Не терять этот текст" },
	});
	await screen.findByText("Черновик сохранён в этом браузере");
	first.unmount();
	const second = render(
		<SharedBindEditor
			personal
			original={base}
			save={save}
			onClose={() => {}}
			onSaved={() => {}}
		/>,
	);
	fireEvent.click(
		screen.getByRole("button", { name: "Восстановить черновик" }),
	);
	expect(
		(screen.getByLabelText("Текст ответа") as HTMLTextAreaElement).value,
	).toBe("Не терять этот текст");
	fireEvent.click(
		screen.getByRole("button", { name: "Сохранить личную версию" }),
	);
	await waitFor(() => expect(save).toHaveBeenCalled());
	second.unmount();
	render(
		<SharedBindEditor
			personal
			original={base}
			save={save}
			onClose={() => {}}
			onSaved={() => {}}
		/>,
	);
	expect(screen.queryByText("Найден несохранённый черновик")).toBeNull();
});

it("keeps personal edits on conflict and retries against the explicitly reviewed version", async () => {
	const latest = {
		...base,
		id: "personal",
		sourceBindId: "common",
		updatedAt: "2026-09-12T10:00:00Z",
	};
	mock.personal.mockResolvedValue([latest]);
	mock.savePersonal
		.mockRejectedValueOnce(
			Object.assign(new Error("Conflict"), { status: 409 }),
		)
		.mockResolvedValue(latest);
	show();
	fireEvent.click(
		await screen.findByRole("button", { name: "Изменить для себя" }),
	);
	fireEvent.change(screen.getByLabelText("Текст ответа"), {
		target: { value: "Мои изменения" },
	});
	fireEvent.click(
		screen.getByRole("button", { name: "Сохранить личную версию" }),
	);
	fireEvent.click(
		await screen.findByRole("button", { name: "Продолжить с моими правками" }),
	);
	expect(
		(screen.getByLabelText("Текст ответа") as HTMLTextAreaElement).value,
	).toBe("Мои изменения");
	fireEvent.click(
		screen.getByRole("button", { name: "Сохранить личную версию" }),
	);
	await waitFor(() => expect(mock.savePersonal).toHaveBeenCalledTimes(2));
	expect(mock.savePersonal.mock.calls[1][0].original.updatedAt).toBe(
		latest.updatedAt,
	);
});
it.each([
	false,
	true,
])("declines only the selected received version and restores own=%s", async (hasOwn) => {
	const own = {
		...base,
		id: "own",
		ownerId: "support",
		sourceBindId: "common",
		translations: [
			{ language: "ru", title: "Личный fallback", content: "Мой текст" },
		],
	};
	mock.personal.mockResolvedValue(hasOwn ? [own] : []);
	const incoming = {
		id: "received",
		sourceId: "common",
		sender: "Автор",
		bind: {
			...base,
			id: "authors",
			translations: [
				{
					language: "ru",
					title: "Полученная версия",
					content: "Авторский текст",
				},
			],
		},
	};
	mock.branches.mockResolvedValue({
		choices: { common: "received" },
		incoming: [
			incoming,
			{ ...incoming, id: "other-received", sender: "Другой автор" },
		],
		outgoing: [],
	});
	mock.branchAction.mockImplementation(async (action) => {
		if (action === "decline")
			mock.branches.mockImplementation(() => new Promise(() => {}));
		return { ok: true };
	});
	const client = show();
	await screen.findByRole("heading", { name: "Полученная версия", level: 1 });
	fireEvent.click(screen.getByText("Действия"));
	fireEvent.click(
		await screen.findByRole("button", { name: "Отказаться от версии" }),
	);
	expect(
		screen.getByRole("dialog", { name: "Отказаться от версии?" }),
	).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Отказаться" }));
	await screen.findByRole("heading", {
		name: hasOwn ? "Личный fallback" : "Общий ответ",
		level: 1,
	});
	expect(mock.branchAction).toHaveBeenCalledWith("decline", {
		shareId: "received",
	});
	expect(mock.save).not.toHaveBeenCalled();
	expect(mock.resetPersonal).not.toHaveBeenCalled();
	expect(
		client
			.getQueryData<{ incoming: { id: string }[] }>([
				"bind-branches",
				"support",
			])
			?.incoming.map((share) => share.id),
	).toEqual(["other-received"]);
});
