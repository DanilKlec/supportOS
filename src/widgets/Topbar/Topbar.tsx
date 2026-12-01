import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
	BookOpen,
	BookOpenText,
	LogIn,
	LogOut,
	Mail,
	MessagesSquare,
	Search,
	ShieldCheck,
	SlidersHorizontal,
	X,
} from "lucide-react";
import {
	type KeyboardEvent as ReactKeyboardEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { SupportOSLogo } from "@/components/brand/SupportOSLogo";
import { Button, IconButton, Input } from "@/components/ui";
import type { Bind } from "@/entities/bind";
import type { KnowledgeCategory, KnowledgeFolder } from "@/entities/knowledge";
import { languages } from "@/entities/language";
import { BonusFreshness } from "@/features/bonuses/BonusFreshness";
import { KnowledgeGapButton } from "@/features/productivity/KnowledgeSignals";
import { Inbox } from "@/features/shared-binds/Inbox";
import { type SpaceItem, spaces } from "@/features/spaces/navigation";
import { mailService } from "@/services/mail.service";
import { contentApi } from "@/services/shared-content.service";
import { supabaseService } from "@/services/supabase.service";
import { useToast } from "@/shared/hooks/useToast";
import { getBindTitle, searchBinds } from "@/shared/lib/bind-search";
import { copyToClipboard } from "@/shared/lib/clipboard";
import { isKeyboardCode, isTypingTarget } from "@/shared/lib/keyboard";
import { getLabelForLanguage } from "@/shared/lib/languages";
import type { WorkspaceSearchDestination } from "@/shared/lib/workspace-search";
import { BaseModal } from "@/shared/modals/BaseModal";
import { getBindTranslation } from "@/shared/modals/knowledge-modal-helpers";
import { modalManager } from "@/shared/modals/modal.store";
import { useKnowledgeStore } from "@/store";
import { useAuthStore } from "@/store/auth.store";
import { useBonusStore } from "@/store/bonus.store";
import { can, canAccessPage } from "../../../shared/access.js";
import { type CatalogResult, catalogResults } from "./search-catalog";
import { type SearchCommand, searchCommands } from "./search-commands";
import { ToolsMenu } from "./ToolsMenu";

type SearchSection = SpaceItem & {
	group: string;
	destination?: WorkspaceSearchDestination;
};

function getShortcutLabel() {
	if (
		typeof navigator !== "undefined" &&
		/Mac|iPhone|iPad/.test(navigator.platform)
	) {
		return "\u2318K";
	}

	return "Ctrl K";
}

function escapeRegExp(value: string) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function Highlight({ text, query }: { text: string; query: string }) {
	const tokens = query
		.trim()
		.split(/\s+/)
		.filter(Boolean)
		.sort((first, second) => second.length - first.length);

	if (tokens.length === 0) return <>{text}</>;

	const matcher = new RegExp(`(${tokens.map(escapeRegExp).join("|")})`, "gi");
	const parts = text.split(matcher);
	let offset = 0;
	const segments = parts.map((part) => {
		const start = offset;

		offset += part.length;

		return {
			part,
			start,
			matched: tokens.some(
				(token) => token.toLowerCase() === part.toLowerCase(),
			),
		};
	});

	return (
		<>
			{segments.map((segment) =>
				segment.matched ? (
					<mark
						key={`${segment.start}-${segment.part}`}
						className="rounded bg-accent/20 px-0.5 text-foreground"
					>
						{segment.part}
					</mark>
				) : (
					<span key={`${segment.start}-${segment.part}`}>{segment.part}</span>
				),
			)}
		</>
	);
}

function getFolderPath(
	folderId: string | undefined,
	folders: KnowledgeFolder[],
) {
	if (!folderId) return "";

	const names: string[] = [];
	let current = folders.find((folder) => folder.id === folderId);
	let guard = 0;

	while (current && guard < 20) {
		names.unshift(current.name);
		current = current.parentId
			? folders.find((folder) => folder.id === current?.parentId)
			: undefined;
		guard += 1;
	}

	return names.join(" / ");
}

function getResultLanguage(bind: Bind, language: string) {
	return (
		bind.translations.find(
			(translation) => translation.language === language,
		) ??
		bind.translations.find((translation) => translation.language === "ru") ??
		bind.translations.find((translation) => translation.language === "en") ??
		bind.translations[0]
	)?.language;
}

function SearchResults({
	results,
	query,
	language,
	categories,
	folders,
	activeIndex,
	hasNavigationResults,
	onActiveIndexChange,
	onOpen,
}: {
	results: CatalogResult[];
	query: string;
	language: string;
	categories: KnowledgeCategory[];
	folders: KnowledgeFolder[];
	activeIndex: number;
	hasNavigationResults: boolean;
	onActiveIndexChange: (index: number) => void;
	onOpen: (bind: CatalogResult) => void;
}) {
	if (!query.trim()) {
		return (
			<div className="px-4 py-8 text-center text-sm text-muted">
				Введите команду, название, проект, почту или текст ответа.
			</div>
		);
	}

	if (results.length === 0) {
		if (hasNavigationResults) return null;
		return (
			<div className="px-4 py-8 text-center text-sm text-muted">
				Ничего не найдено по запросу «{query.trim()}».
			</div>
		);
	}

	return (
		// biome-ignore lint/a11y/useSemanticElements: A listbox option group is not a form fieldset.
		<div role="group" aria-label="Материалы" className="py-1">
			{results.map((bind, index) => {
				const category = categories.find((item) => item.id === bind.categoryId);
				const folderPath = getFolderPath(bind.folderId, folders);
				const title = getBindTitle(bind, language);
				const resultLanguage = getResultLanguage(bind, language);
				const location = bind.resultKind
					? `${bind.resultKind === "email" ? "Почты" : "Бонусы"} · ${bind.projectName}`
					: `${category?.name ?? "Бинды"}${
							folderPath ? ` / ${folderPath}` : ""
						}`;
				const active = index === activeIndex;

				return (
					<button
						key={bind.id}
						type="button"
						role="option"
						aria-label={`${title}, ${location}${resultLanguage ? `, ${resultLanguage}` : ""}`}
						aria-selected={active}
						onMouseEnter={() => onActiveIndexChange(index)}
						onClick={() => onOpen(bind)}
						onMouseDown={(event) => {
							event.preventDefault();
						}}
						className={`flex min-h-16 w-full min-w-0 flex-col gap-1 px-4 py-3 text-left transition ${
							active
								? "bg-accent/10 text-foreground"
								: "text-foreground hover:bg-surface-elevated"
						}`}
					>
						<span className="truncate text-sm font-semibold">
							<Highlight text={title} query={query} />
						</span>
						<span className="flex min-w-0 items-center gap-2 text-xs text-muted">
							<span className="truncate">
								<Highlight text={location} query={query} />
							</span>
							{resultLanguage && (
								<span className="shrink-0 rounded-full bg-background px-2 py-0.5 uppercase">
									{resultLanguage}
								</span>
							)}
						</span>
					</button>
				);
			})}
		</div>
	);
}

export function Topbar({ onLibraryDemand }: { onLibraryDemand?: () => void }) {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const [previewResult, setPreview] = useState<CatalogResult | null>(null);
	const [previewLanguage, setPreviewLanguage] = useState("");
	const [kind, setKind] = useState("all");
	const [searchFocused, setSearchFocused] = useState(false);
	const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
	const [activeResultIndex, setActiveResultIndex] = useState(0);
	const searchInputRef = useRef<HTMLInputElement>(null);
	const mobileSearchInputRef = useRef<HTMLInputElement>(null);
	const desktopResultsRef = useRef<HTMLDivElement>(null);
	const mobileResultsRef = useRef<HTMLDivElement>(null);
	const { showToast } = useToast();

	const authConfigured = useAuthStore((s) => s.configured);
	const authSession = useAuthStore((s) => s.session);
	const access = authSession?.user.access;
	const pathname = useRouterState({ select: (s) => s.location.pathname });
	const enabled = searchFocused || mobileSearchOpen;
	const searchValue = useKnowledgeStore((s) => s.search);
	const setSearch = useKnowledgeStore((s) => s.setSearch);
	const queryText = searchValue.trim();
	const clearSearch = (input: HTMLInputElement | null) => {
		setSearch("");
		setActiveResultIndex(0);
		input?.focus();
	};
	const catalogSearch = enabled && queryText.length >= 2;
	const mailSearch =
		(kind === "all" || kind === "email") && queryText.length >= 2;
	const mailboxes = useQuery({
		queryKey: ["mail", "list", authSession?.user.id],
		queryFn: ({ signal }) => mailService.list(signal),
		enabled: enabled && mailSearch && canAccessPage(access, "/mail"),
		staleTime: 15_000,
		retry: false,
	});
	const emails = useQuery({
		queryKey: ["shared-publication", authSession?.user.id, "emails", "shared"],
		enabled: catalogSearch && (kind === "all" || kind === "email") && can(access, "projects.read"),
		staleTime: 60000,
		queryFn: () => contentApi("emails"),
	});
	const bonuses = useQuery({
		queryKey: ["search-bonuses", authSession?.user.id],
		enabled: catalogSearch && (kind === "all" || kind === "bonus") && can(access, "bonuses.read"),
		staleTime: 60000,
		queryFn: async () => {
			const [shared, personal] = await Promise.all([
				queryClient.fetchQuery({
					queryKey: [
						"shared-publication",
						authSession?.user.id,
						"bonuses",
						"shared",
					],
					queryFn: () => contentApi("bonuses"),
					staleTime: 60000,
				}),
				contentApi("bonuses", undefined, undefined, "personal"),
			]);
			return personal ?? shared;
		},
	});
	const catalog = useMemo(
		() =>
			catalogResults(
				can(access, "projects.read") && !emails.error
					? (emails.data?.data ?? [])
					: [],
				can(access, "bonuses.read") && !bonuses.error
					? (bonuses.data?.data ?? [])
					: [],
			),
		[access, emails.data, bonuses.data, emails.error, bonuses.error],
	);
	const language = useKnowledgeStore((s) => s.language);
	const categories = useKnowledgeStore((s) => s.categories);
	const folders = useKnowledgeStore((s) => s.folders);
	const localBinds = useKnowledgeStore((s) => s.binds);
	const remoteBinds = useKnowledgeStore((s) => s.remoteBinds);
	const binds = useMemo(
		() => [
			...remoteBinds,
			...localBinds.filter((b) => !remoteBinds.some((r) => r.id === b.id)),
		],
		[localBinds, remoteBinds],
	);
	// Keep an open preview current when a shared/personal bind finishes loading.
	const preview: CatalogResult | null = previewResult?.resultKind
		? previewResult
		: (binds.find((bind) => bind.id === previewResult?.id) ?? previewResult);
	const previewTranslations =
		preview?.translations
			.filter((translation) => translation.content.trim())
			.map((translation) => {
				const code = translation.language.trim().toLowerCase();
				return { ...translation, language: code === "gr" ? "el" : code };
			}) ?? [];
	const previewTranslation = preview
		? getBindTranslation(
				{ ...preview, translations: previewTranslations },
				previewLanguage,
			)
		: undefined;
	const previewLanguages = [
		...new Set([
			...languages.map((language) => language.code),
			...previewTranslations.map((translation) => translation.language),
		]),
	];
	const openBind = useKnowledgeStore((s) => s.openBind);
	const shortcutLabel = useMemo(getShortcutLabel, []);

	const searchResults = searchValue.trim()
		? searchBinds(
				[...(can(access, "binds.read") ? binds : []), ...catalog].filter(
					(bind: CatalogResult) =>
						!bind.archived &&
						(kind === "all" || (bind.resultKind ?? "bind") === kind),
				),
				searchValue,
				{
					categories,
					folders,
					language,
				},
			).slice(0, 9)
		: [];

	const addressQuery = queryText.toLowerCase();
	const mailboxResults: SearchSection[] =
		mailSearch && canAccessPage(access, "/mail")
			? (mailboxes.data?.mailboxes ?? [])
					.filter(({ address }) => address.toLowerCase().includes(addressQuery))
					.sort(
						(a, b) =>
							Number(b.address.toLowerCase() === addressQuery) -
							Number(a.address.toLowerCase() === addressQuery),
					)
					.slice(0, 5)
					.map(({ id, address }) => ({
						to: "/mail",
						label: address,
						group: "Почтовый ящик",
						destination: { mailboxId: id },
					}))
			: [];
	const archiveResult: SearchSection[] =
		mailSearch &&
		canAccessPage(access, "/inbox") &&
		/^[^\s@]*@[^\s@]*$/.test(queryText)
			? [
					{
						to: "/inbox",
						label: "Найти диалоги по email",
						group: queryText,
						destination: { archiveEmail: queryText.slice(0, 254) },
					},
				]
			: [];
	const matchingSections = spaces
		.flatMap((g) =>
			(g.items as readonly SpaceItem[]).map((i) => ({ ...i, group: g.title })),
		)
		.filter(
			(i) =>
				canAccessPage(access, i.to, i.hash) &&
				searchValue.trim() &&
				`${i.label} ${i.group} ${i.to} ${i.hash ?? ""}`
					.toLowerCase()
					.includes(searchValue.trim().toLowerCase()),
		);
	const sectionResults: SearchSection[] = [
		...mailboxResults,
		...archiveResult,
		...matchingSections,
	];
	const commands = searchCommands(access, searchValue);
	const contentOffset = commands.length + sectionResults.length;
	const resultCount = contentOffset + searchResults.length;
	const activeIndex = Math.min(activeResultIndex, Math.max(0, resultCount - 1));
	const openCommand = (command: SearchCommand) => {
		const allowed = searchCommands(
			useAuthStore.getState().session?.user.access,
		).find((item) => item.id === command.id);
		if (!allowed) return;
		setSearchFocused(false);
		setMobileSearchOpen(false);
		if (allowed.action.type === "create-bind") {
			const { selectedCategory, selectedFolder } = useKnowledgeStore.getState();
			modalManager.open("createBind", {
				categoryId: selectedCategory,
				folderId: selectedFolder,
			});
		} else {
			void navigate({ to: allowed.action.to, hash: allowed.action.hash });
		}
	};
	const commandSearch = commands.length > 0 && (
		// biome-ignore lint/a11y/useSemanticElements: A listbox option group is not a form fieldset.
		<div
			role="group"
			aria-label="Команды"
			className="border-b border-border py-1"
		>
			<div className="px-4 py-2 text-xs font-semibold text-muted">Команды</div>
			{commands.map((command, index) => (
				<button
					key={command.id}
					type="button"
					role="option"
					aria-label={command.label}
					aria-selected={index === activeIndex}
					onMouseDown={(event) => event.preventDefault()}
					onMouseEnter={() => setActiveResultIndex(index)}
					onClick={() => openCommand(command)}
					className={`flex w-full min-w-0 flex-col gap-1 px-4 py-3 text-left text-sm hover:bg-surface-elevated ${index === activeIndex ? "bg-accent/10" : ""}`}
				>
					<span className="font-semibold">
						<Highlight text={command.label} query={searchValue} />
					</span>
					<span className="text-xs text-muted">{command.description}</span>
				</button>
			))}
		</div>
	);
	const openSection = (item: SearchSection) => {
		void navigate({
			to: item.to,
			hash: item.hash ?? "",
			...(item.destination
				? { state: { workspaceSearch: item.destination } }
				: {}),
		});
		setSearchFocused(false);
		setMobileSearchOpen(false);
	};
	const sectionSearch = sectionResults.length > 0 && (
		// biome-ignore lint/a11y/useSemanticElements: A listbox option group is not a form fieldset.
		<div role="group" aria-label="Разделы">
			{sectionResults.map((i, index) => (
				<button
					type="button"
					role="option"
					aria-selected={commands.length + index === activeIndex}
					key={i.to + (i.hash ?? "") + (i.destination ? i.label : "")}
					className={`flex w-full min-w-0 justify-between gap-3 p-3 text-left text-sm hover:bg-surface-elevated ${commands.length + index === activeIndex ? "bg-accent/10" : ""}`}
					onMouseDown={(e) => e.preventDefault()}
					onMouseEnter={() => setActiveResultIndex(commands.length + index)}
					onClick={() => openSection(i)}
				>
					<span className="truncate">{i.label}</span>
					<span
						className={`truncate text-xs text-muted ${i.destination && "mailboxId" in i.destination ? "shrink-0" : "max-w-[45%]"}`}
					>
						{i.group}
					</span>
				</button>
			))}
		</div>
	);
	const searchFilters = (
		<div className="border-b border-border p-2">
			<KnowledgeGapButton />
			<div className="flex gap-1">
				{[
					{ id: "all", label: "Всё" },
					...(can(access, "binds.read")
						? [{ id: "bind", label: "Бинды" }]
						: []),
					...(can(access, "projects.read") || canAccessPage(access, "/mail")
						? [{ id: "email", label: "Почты" }]
						: []),
					...(can(access, "bonuses.read")
						? [{ id: "bonus", label: "Бонусы" }]
						: []),
				].map((item) => (
					<button
						key={item.id}
						type="button"
						aria-pressed={kind === item.id}
						onMouseDown={(e) => e.preventDefault()}
						onClick={() => {
							setKind(item.id);
							setActiveResultIndex(0);
						}}
						className="ui-button ui-button--ghost text-muted aria-pressed:bg-surface-elevated aria-pressed:text-foreground"
					>
						{item.label}
					</button>
				))}
			</div>
			{((can(access, "projects.read") && emails.isFetching) ||
				(can(access, "bonuses.read") && bonuses.isFetching)) && (
				<output className="p-2 text-xs text-muted">
					Обновляем справочники…
				</output>
			)}
			{((can(access, "projects.read") && emails.error) ||
				(can(access, "bonuses.read") && bonuses.error)) && (
				<p role="alert" className="p-2 text-xs text-red-400">
					Часть справочников недоступна.{" "}
					<Button
						type="button"
						onMouseDown={(e) => e.preventDefault()}
						onClick={() => {
							if (can(access, "projects.read")) void emails.refetch();
							if (can(access, "bonuses.read")) void bonuses.refetch();
						}}
						variant="ghost"
						size="small"
						className="underline"
					>
						Повторить
					</Button>
				</p>
			)}
		</div>
	);
	const openSearchResult = (bind: CatalogResult) => {
		setPreview(bind);
		setPreviewLanguage(language);
		setSearchFocused(false);
		setMobileSearchOpen(false);
	};

	const signOut = async () => {
		try {
			await supabaseService.signOut();
		} catch {
			showToast("Не удалось выйти. Повторите попытку.");
			return;
		}
		showToast("Вы вышли из аккаунта");
	};

	const openGlobalSearch = useCallback(() => {
		setActiveResultIndex(0);
		const mobile = window.matchMedia("(max-width: 767px)").matches;

		if (mobile) {
			onLibraryDemand?.();
			setMobileSearchOpen(true);
			window.setTimeout(() => mobileSearchInputRef.current?.focus(), 0);
			return;
		}

		setSearchFocused(true);
		searchInputRef.current?.focus();
		searchInputRef.current?.select();
	}, [onLibraryDemand]);

	const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
		if (event.key === "ArrowDown") {
			event.preventDefault();
			setActiveResultIndex(
				resultCount === 0 ? 0 : (activeIndex + 1) % resultCount,
			);
		}

		if (event.key === "ArrowUp") {
			event.preventDefault();
			setActiveResultIndex(
				resultCount === 0 ? 0 : (activeIndex - 1 + resultCount) % resultCount,
			);
		}

		if (event.key === "Enter" && resultCount) {
			event.preventDefault();
			const command = commands[activeIndex];
			const section = sectionResults[activeIndex - commands.length];
			const result = searchResults[activeIndex - contentOffset];
			if (command) openCommand(command);
			else if (section) openSection(section);
			else if (result) openSearchResult(result);
		}

		if (event.key === "Escape") {
			event.preventDefault();
			setSearchFocused(false);
			setMobileSearchOpen(false);
			searchInputRef.current?.blur();
			mobileSearchInputRef.current?.blur();
		}
	};

	useEffect(() => {
		if (!enabled || resultCount === 0) return;
		const list = mobileSearchOpen
			? mobileResultsRef.current
			: desktopResultsRef.current;
		list
			?.querySelectorAll('[role="option"]')
			[activeIndex]?.scrollIntoView?.({ block: "nearest" });
	}, [activeIndex, enabled, mobileSearchOpen, resultCount]);

	useEffect(() => {
		const handler = (event: KeyboardEvent) => {
			if (
				event.defaultPrevented ||
				event.repeat ||
				event.altKey ||
				document.querySelector('[aria-modal="true"]')
			)
				return;
			const commandSearch =
				(event.ctrlKey || event.metaKey) &&
				!event.shiftKey &&
				isKeyboardCode(event, "KeyK");
			const quickSearch =
				event.key === "/" &&
				!event.ctrlKey &&
				!event.metaKey &&
				!isTypingTarget(event.target) &&
				!isTypingTarget(document.activeElement);
			if (commandSearch || quickSearch) {
				event.preventDefault();
				openGlobalSearch();
			}
		};
		window.addEventListener("keydown", handler);
		return () => window.removeEventListener("keydown", handler);
	}, [openGlobalSearch]);

	useEffect(() => {
		if (!mobileSearchOpen) return undefined;

		const previousOverflow = document.body.style.overflow;

		document.body.style.overflow = "hidden";

		return () => {
			document.body.style.overflow = previousOverflow;
		};
	}, [mobileSearchOpen]);

	return (
		<div className="relative z-30 shrink-0">
			{preview &&
				can(
					access,
					preview.resultKind === "email"
						? "projects.read"
						: preview.resultKind === "bonus"
							? "bonuses.read"
							: "binds.read",
				) && (
					<BaseModal
						title={
							previewTranslation?.title ||
							getBindTitle(preview, previewLanguage)
						}
						onClose={() => setPreview(null)}
					>
						<div className="mb-3">
							<p className="text-xs text-muted">
								{preview.resultKind === "email"
									? "Почта проекта"
									: preview.resultKind === "bonus"
										? "Сохранённые условия бонуса"
										: "Предпросмотр материала"}
							</p>
							{preview.resultKind !== "email" &&
								previewLanguages.length > 0 && (
									<fieldset className="mt-3 flex min-w-0 flex-wrap gap-1 rounded-xl bg-surface-elevated p-1">
										<legend className="mb-1 text-xs text-muted">
											Язык материала
										</legend>
										{previewLanguages.map((code) => {
											const available = previewTranslations.some(
												(translation) => translation.language === code,
											);
											const label = code === "el" ? "GR" : code.toUpperCase();
											return (
												<button
													key={code}
													type="button"
													aria-label={`${getLabelForLanguage(code)} (${label})`}
													title={`${getLabelForLanguage(code)}${available ? "" : " — перевод пока не добавлен"}`}
													disabled={!available}
													aria-pressed={previewTranslation?.language === code}
													onClick={() => setPreviewLanguage(code)}
													className="h-8 min-w-10 rounded-lg px-3 text-xs font-semibold text-muted transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 aria-pressed:bg-accent aria-pressed:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-40"
												>
													{label}
												</button>
											);
										})}
									</fieldset>
								)}
						</div>
						{preview.freshness && <BonusFreshness bonus={preview.freshness} />}
						<p className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border p-4 text-sm leading-6">
							{previewTranslation?.content ??
								"Текст материала пока не заполнен."}
						</p>
						<div className="ui-actions items-center mt-4 flex gap-2">
							<Button
								type="button"
								disabled={!previewTranslation}
								onClick={() =>
									void copyToClipboard(previewTranslation?.content ?? "").then(
										(ok) =>
											showToast(ok ? "Скопировано" : "Не удалось скопировать"),
									)
								}
								variant="primary"
							>
								Копировать
							</Button>
							<Button
								type="button"
								onClick={() => {
									if (!preview.resultKind) openBind(preview.id);
									if (preview.resultKind === "bonus") {
										useBonusStore
											.getState()
											.setActiveProject(preview.projectId);
										useBonusStore.getState().setDepositBonusQuery("");
									}
									void navigate({
										to:
											preview.resultKind === "email"
												? "/project-emails"
												: preview.resultKind === "bonus"
													? "/bonuses"
																: "/binds",
									});
									setPreview(null);
								}}
								variant="secondary"
							>
								Открыть раздел
							</Button>
						</div>
					</BaseModal>
				)}

			<header className="product-topbar relative flex items-center border-b border-border bg-surface/95 text-foreground backdrop-blur">
				<Link
					to="/"
					title="На главную"
					aria-label="SupportOS — на главную"
					className="product-brand"
				>
					<SupportOSLogo className="h-7 w-7 shrink-0" />
					<span className="hidden sm:inline">SupportOS</span>
				</Link>

				<nav className="product-spaces" aria-label="Пространства">
					{[
						{ to: "/binds", label: "Бинды", icon: BookOpen },
						{ to: "/inbox", label: "Чаты", icon: MessagesSquare },
						{ to: "/mail", label: "Почта", icon: Mail },
						{ to: "/qc", label: "QC", icon: ShieldCheck },
						{ to: "/admin", label: "Администрирование", icon: SlidersHorizontal },
					]
						.filter((item) => canAccessPage(access, item.to))
						.map(({ icon: Icon, ...item }) => (
							<Link
								key={item.to}
								to={item.to}
								title={item.label}
								className="product-space-link"
								aria-current={
									(
										item.to === "/qc"
											? [
													"/qc",
													"/content",
													"/shared-binds",
													"/health",
												].includes(pathname)
											: item.to === "/binds"
												? [
														"/binds",
														"/favorites",
														"/recent",
														"/archive",
													].includes(pathname)
												: pathname === item.to
									)
										? "page"
										: undefined
								}
							>
								<Icon size={16} strokeWidth={1.7} aria-hidden="true" />
								<span>{item.label}</span>
							</Link>
						))}
				</nav>
				<div className="hidden min-w-0 flex-1 justify-center px-4 md:flex">
					<div className="relative w-full max-w-2xl">
						<Search
							size={17}
							className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
						/>
						<Input
							ref={searchInputRef}
							aria-label="Глобальный поиск"
							value={searchValue}
							onChange={(event) => {
								setSearch(event.target.value);
								setActiveResultIndex(0);
							}}
							onKeyDown={handleSearchKeyDown}
							onFocus={() => { onLibraryDemand?.(); setSearchFocused(true); }}
							onBlur={() => {
								window.setTimeout(() => {
									if (document.activeElement !== searchInputRef.current) setSearchFocused(false);
								}, 120);
							}}
							className="w-full pl-10 pr-20 outline-none transition placeholder:text-muted/80 focus:border-accent focus:ring-2 focus:ring-accent/30"
							placeholder="Команды, бинды, почты, бонусы…"
						/>
						{searchValue ? <IconButton label="Очистить поиск" onClick={() => clearSearch(searchInputRef.current)}
							className="absolute right-1 top-1/2 -translate-y-1/2 text-muted hover:text-foreground"><X size={16} /></IconButton> :
						<kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md border border-border bg-surface px-2 py-0.5 text-ui-label font-medium text-muted lg:block">
							{shortcutLabel}
						</kbd>}

						{searchFocused && !mobileSearchOpen && (
							<div className="supportos-scroll absolute left-0 right-0 top-12 z-50 max-h-[70dvh] overflow-y-auto rounded-xl border border-border bg-surface shadow-2xl">
								{searchFilters}
								<div
									role="listbox"
									aria-label="Результаты поиска"
									ref={desktopResultsRef}
								>
									{commandSearch}
									{sectionSearch}
									<SearchResults
										results={searchResults}
										query={searchValue}
										language={language}
										categories={categories}
										folders={folders}
										activeIndex={activeIndex - contentOffset}
										hasNavigationResults={contentOffset > 0}
										onActiveIndexChange={(index) =>
											setActiveResultIndex(index + contentOffset)
										}
										onOpen={openSearchResult}
									/>
								</div>
							</div>
						)}
					</div>
				</div>

				<div className="ml-auto flex shrink-0 items-center gap-2">
					<IconButton
						label="Поиск"
						onClick={() => {
							setMobileSearchOpen(true);
							window.setTimeout(() => mobileSearchInputRef.current?.focus(), 0);
						}}
						className="product-search-toggle text-muted transition hover:bg-surface-elevated hover:text-foreground"
					>
						<Search size={19} />
					</IconButton>
					{canAccessPage(access, "/manual") && (
						<Link to="/manual" title="Мануал" aria-label="Мануал" className="ui-button ui-button--ghost min-h-10 gap-1.5 text-muted hover:text-foreground">
							<BookOpenText size={17} aria-hidden="true" />
							<span>Мануал</span>
						</Link>
					)}

					{authConfigured &&
						(authSession ? (
							<Button
								type="button"
								title={`Выйти: ${authSession.user.email}`}
								aria-label="Выйти из аккаунта"
								onClick={signOut}
								variant="ghost"
								className="product-signout"
							>
								<span className="hidden max-w-28 truncate lg:block">
									{authSession.user.access?.display_name ||
										authSession.user.email?.split("@")[0]}
								</span>
								<LogOut size={16} />
							</Button>
						) : (
							<IconButton
								type="button"
								label="Войти в облако"
								onClick={() => void navigate({ to: "/login" })}
								variant="ghost"
							>
								<LogIn size={16} />
							</IconButton>
						))}
					<Inbox onLibraryDemand={onLibraryDemand} />
					<ToolsMenu />
				</div>

				{mobileSearchOpen && (
					<div
						role="dialog"
						aria-modal="true"
						aria-label="Поиск материалов"
						className="fixed inset-0 z-50 flex flex-col bg-background text-foreground md:hidden"
					>
						<div className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-surface px-3">
							<Search size={18} className="shrink-0 text-muted" />
							<Input
								ref={mobileSearchInputRef}
								aria-label="Глобальный поиск"
								value={searchValue}
								onChange={(event) => {
									setSearch(event.target.value);
									setActiveResultIndex(0);
								}}
								onKeyDown={handleSearchKeyDown}
								placeholder="Команды и материалы…"
								className="min-w-0 flex-1 outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
							/>
							{searchValue && <IconButton label="Очистить поиск" onClick={() => clearSearch(mobileSearchInputRef.current)}
								className="shrink-0 text-muted hover:text-foreground"><X size={16} /></IconButton>}
							<IconButton
								label="Закрыть поиск"
								onClick={() => setMobileSearchOpen(false)}
								className="shrink-0 text-muted hover:bg-surface-elevated hover:text-foreground"
							>
								<X size={19} />
							</IconButton>
						</div>

						<div className="supportos-scroll min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
							{searchFilters}
							<div
								role="listbox"
								aria-label="Результаты поиска"
								ref={mobileResultsRef}
							>
								{commandSearch}
								{sectionSearch}
								<SearchResults
									results={searchResults}
									query={searchValue}
									language={language}
									categories={categories}
									folders={folders}
									activeIndex={activeIndex - contentOffset}
									hasNavigationResults={contentOffset > 0}
									onActiveIndexChange={(index) =>
										setActiveResultIndex(index + contentOffset)
									}
									onOpen={openSearchResult}
								/>
							</div>
						</div>
					</div>
				)}
			</header>
		</div>
	);
}
