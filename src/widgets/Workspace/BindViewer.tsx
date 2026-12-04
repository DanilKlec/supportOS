import { useQuery } from "@tanstack/react-query";
import {
	Check,
	ChevronDown,
	Copy,
	Edit3,
	Files,
	History,
	Info,
	MoreHorizontal,
	Pin,
	Search,
	Star,
	Trash2,
} from "lucide-react";
import {
	type ReactNode,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ActionMenuPortal } from "@/components/ActionMenuPortal";
import { Button, IconButton, Select, Textarea } from "@/components/ui";
import type { BindTranslation } from "@/entities/bind";
import { languages } from "@/entities/language";
import { answerAssistantService } from "@/services/answer-assistant.service";
import { knowledgeService } from "@/services/knowledge.service";
import { contentApi } from "@/services/shared-content.service";
import { getTeamGlossary } from "@/services/team-glossary.service";
import { useBindHotkeys } from "@/shared/hooks/useBindHotkeys";
import { useToast } from "@/shared/hooks/useToast";
import { t } from "@/shared/i18n";
import { copyToClipboard } from "@/shared/lib/clipboard";
import { extractTemplateVariables } from "@/shared/lib/template-variables";
import { getFolderPath } from "@/shared/modals/knowledge-modal-helpers";
import { modalManager } from "@/shared/modals/modal.store";
import {
	type LanguageCode,
	useKnowledgeStore,
	useWorkspaceStore,
} from "@/store";
import { useAuthStore } from "@/store/auth.store";
import { can } from "../../../shared/access.js";
import {
	formatDate,
	getCopyWarnings,
	getLanguageName,
	getQualityIssues,
	getTranslation,
} from "./bind-viewer-helpers";
import {
	buildMapBindContent,
	detectMapBonusBlock,
	isMapBindMaterial,
	MAP_FALLBACK_CURRENCIES,
} from "./map-bind";

function ViewerMenuItem({
	icon,
	label,
	onClick,
	danger = false,
}: {
	icon: ReactNode;
	label: string;
	onClick: () => void;
	danger?: boolean;
}) {
	return (
		<Button
			type="button"
			role="menuitem"
			onClick={onClick}
			variant={danger ? "danger-quiet" : "ghost"}
			className="w-full"
			style={{ justifyContent: "flex-start", textAlign: "left" }}
		>
			<span className="shrink-0">{icon}</span>
			<span className="truncate">{label}</span>
		</Button>
	);
}

export function BindViewer() {
	const mapControlId = useId();
	const activeTab = useKnowledgeStore((state) => state.activeTab);
	const contentWidth = useWorkspaceStore((state) => state.layout.contentWidth);
	const bind = useKnowledgeStore((state) =>
		activeTab ? state.getBind(activeTab) : undefined,
	);
	const language = useKnowledgeStore((state) => state.language);
	const setLanguage = useKnowledgeStore((state) => state.setLanguage);
	const addRecent = useKnowledgeStore((state) => state.addRecent);
	const binds = useKnowledgeStore((state) => state.binds);
	const categories = useKnowledgeStore((state) => state.categories);
	const folders = useKnowledgeStore((state) => state.folders);
	const { showToast } = useToast();
	const actionsRef = useRef<HTMLDivElement>(null);
	const copyTimerRef = useRef<number | undefined>(undefined);
	const [actionsOpen, setActionsOpen] = useState(false);
	const [copied, setCopied] = useState(false);

	const [mapBonusBlock, setMapBonusBlock] = useState("");
	const [mapCurrency, setMapCurrency] = useState("EUR");
	const [mapTableName, setMapTableName] = useState("");

	const translation = useMemo(() => {
		if (!bind) return undefined;

		return getTranslation(bind, language);
	}, [bind, language]);

	const exactTranslation = bind?.translations.find(
		(item) => item.language === language,
	);
	const title = translation?.title || bind?.slug || "";
	const isMapBind = Boolean(
		bind && translation && isMapBindMaterial(bind, translation),
	);
	const user = useAuthStore((state) => state.session?.user);
	const bonusTools = useQuery({
		queryKey: ["shared-publication", user?.id, "bonus-tools", "shared"],
		queryFn: () => contentApi("bonus-tools"),
		enabled: isMapBind && can(user?.access, "bonuses.read"),
	});
	const bonusToolsData = bonusTools.data?.data[0];
	const mapCurrencyTables = bonusToolsData?.currencyTables ?? [];
	const activeMapCurrencyTable =
		mapCurrencyTables.find((table) => table.name === mapTableName) ??
		mapCurrencyTables[0];
	const mapCurrencyOptions = useMemo(
		() =>
			Array.from(
				new Set([
					...(activeMapCurrencyTable?.currencies ?? []),
					...MAP_FALLBACK_CURRENCIES,
				]),
			).sort(),
		[activeMapCurrencyTable?.currencies],
	);
	const mapPreparedContent = useMemo(() => {
		if (!isMapBind || !translation) return undefined;

		return buildMapBindContent({
			content: translation.content,
			bonusBlock: mapBonusBlock,
			table: activeMapCurrencyTable,
			currency: mapCurrency,
		});
	}, [
		activeMapCurrencyTable,
		isMapBind,
		mapBonusBlock,
		mapCurrency,
		translation,
	]);
	const displayContent = mapPreparedContent ?? translation?.content ?? "";
	const category = bind
		? categories.find((item) => item.id === bind.categoryId)
		: undefined;
	const folder = bind?.folderId
		? folders.find((item) => item.id === bind.folderId)
		: undefined;
	const folderPath = folder ? getFolderPath(folder, folders) : "";
	const languageCodes = useMemo(() => {
		if (!bind) return languages.map((item) => item.code);

		return Array.from(
			new Set([
				...languages.map((item) => item.code),
				...bind.translations.map((item) => item.language),
			]),
		);
	}, [bind]);

	const copyTranslation = async (item?: BindTranslation) => {
		if (!bind || !item) return;

		const contentToCopy =
			isMapBind && item.language === translation?.language
				? displayContent
				: item.content;

		if (extractTemplateVariables(contentToCopy).length > 0) {
			modalManager.open("copyBind", {
				bindId: bind.id,
				language: item.language,
				// Keep the currency swap of a "Мапа" bind when its variables are filled in.
				content: contentToCopy,
			});
			return;
		}

		const glossary = (await getTeamGlossary().catch(() => [])).filter(
			(term) => !term.projectId,
		);
		const copyWarnings = getCopyWarnings(
			answerAssistantService.checkAnswer({
				answer: contentToCopy,
				customerMessage: title,
				glossary,
				language: item.language,
			}),
		);

		const ok = await copyToClipboard(contentToCopy);

		addRecent(bind.id);
		if (ok) {
			knowledgeService.recordBindCopied(bind.id);
			window.clearTimeout(copyTimerRef.current);
			setCopied(true);
			copyTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
		}
		if (copyWarnings.length > 0) {
			showToast(
				t("Проверка перед копированием: {title}", {
					title: copyWarnings[0]?.title,
				}),
			);
		}
		showToast(ok ? t("Скопировано в буфер") : t("Не удалось скопировать"));
	};

	const copyContent = () => copyTranslation(translation);

	const copyTitle = async () => {
		if (!bind) return;

		const ok = await copyToClipboard(title);

		addRecent(bind.id);
		showToast(ok ? t("Заголовок скопирован") : t("Не удалось скопировать"));
	};

	const toggleFavorite = () => {
		if (!bind) return;

		const favorite = knowledgeService.toggleFavorite(bind.id);

		showToast(
			favorite ? t("Добавлено в избранное") : t("Удалено из избранного"),
		);
	};

	const togglePinned = () => {
		if (!bind) return;

		const pinned = knowledgeService.togglePinnedBind(bind.id);

		showToast(pinned ? t("Закреплено в папке") : t("Закрепление снято"));
	};

	const editBind = () => {
		if (!bind) return;

		modalManager.open("editBind", { bindId: bind.id });
	};

	const deleteBind = () => {
		if (!bind) return;

		modalManager.open("deleteNode", {
			id: bind.id,
			type: "bind",
			name: title,
		});
	};

	const duplicateBind = () => {
		if (!bind) return;

		const duplicate = knowledgeService.duplicateBind(bind.id);

		showToast(t("Бинд дублирован"), {
			action: {
				label: t("Отменить"),
				onClick: () => {
					knowledgeService.deleteBind(duplicate.id);
					showToast(t("Дубликат удалён"));
				},
			},
			duration: 6000,
		});
	};

	const showHistory = () => {
		if (!bind) return;

		modalManager.open("bindHistory", { bindId: bind.id });
	};

	const findDuplicates = () => {
		if (!bind) return;

		modalManager.open("findDuplicates", { bindId: bind.id });
	};

	const runAction = (action: () => void) => {
		action();
		setActionsOpen(false);
	};

	const qualityIssues = useMemo(
		() => (bind ? getQualityIssues(bind, binds) : []),
		[bind, binds],
	);
	const contentWidthClass = {
		standard: "max-w-5xl",
		wide: "max-w-7xl",
		full: "max-w-none",
	}[contentWidth];

	useEffect(() => {
		if (!isMapBind || !translation) {
			setMapBonusBlock("");
			return;
		}

		setMapBonusBlock(detectMapBonusBlock(translation.content)?.text ?? "");
	}, [isMapBind, translation]);

	useEffect(() => {
		if (!isMapBind || mapCurrencyTables.length === 0) return;

		if (
			!mapTableName ||
			!mapCurrencyTables.some((table) => table.name === mapTableName)
		) {
			setMapTableName(mapCurrencyTables[0]?.name ?? "");
		}
	}, [isMapBind, mapCurrencyTables, mapTableName]);

	useEffect(() => {
		if (!isMapBind || mapCurrencyOptions.length === 0) return;

		if (!mapCurrencyOptions.includes(mapCurrency)) {
			setMapCurrency(
				mapCurrencyOptions.includes("EUR") ? "EUR" : mapCurrencyOptions[0],
			);
		}
	}, [isMapBind, mapCurrency, mapCurrencyOptions]);

	useEffect(() => {
		return () => {
			window.clearTimeout(copyTimerRef.current);
		};
	}, []);

	useEffect(() => {
		if (!actionsOpen) return undefined;

		const closeOnOutsideClick = (event: PointerEvent) => {
			if (
				event.target instanceof Element &&
				event.target.closest("[data-workspace-actions]")
			)
				return;
			if (actionsRef.current?.contains(event.target as Node)) return;

			setActionsOpen(false);
		};
		const closeOnEscape = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setActionsOpen(false);
			}
		};

		window.addEventListener("pointerdown", closeOnOutsideClick);
		window.addEventListener("keydown", closeOnEscape);

		return () => {
			window.removeEventListener("pointerdown", closeOnOutsideClick);
			window.removeEventListener("keydown", closeOnEscape);
		};
	}, [actionsOpen]);

	useBindHotkeys({
		enabled: Boolean(bind && translation),
		copy: copyContent,
		edit: editBind,
		duplicate: duplicateBind,
		favorite: toggleFavorite,
		pin: togglePinned,
		languages: bind?.translations.map((item) => item.language) ?? [],
		language,
		setLanguage: (next) => setLanguage(next as LanguageCode),
	});

	if (!bind || !translation) {
		return (
			<div className="flex flex-1 items-center justify-center text-muted">
				{t("Материал не выбран")}
			</div>
		);
	}

	return (
		<div className="bind-viewer flex min-h-0 flex-1 flex-col">
			<div className="supportos-scroll min-h-0 flex-1 overflow-y-auto">
				<div
					className={`mx-auto w-full ${contentWidthClass} px-4 pt-3 pb-28 sm:px-6 md:px-8 md:pt-4 md:pb-8`}
				>
					<div className="bind-context">
						<nav
							aria-label={t("Расположение материала")}
							className="mb-4 flex min-w-0 items-center gap-1 overflow-x-auto whitespace-nowrap text-xs text-muted"
						>
							<span className="truncate">
								{category?.name ?? t("Без категории")}
							</span>
							{folderPath && (
								<>
									<span>/</span>
									<span className="truncate">{folderPath}</span>
								</>
							)}
						</nav>

						<div className="flex min-w-0 flex-col gap-4 border-b border-border pb-5 md:flex-row md:items-start md:justify-between">
							<div className="min-w-0 flex-1">
								<div className="flex min-w-0 items-start gap-3">
									<h1 className="min-w-0 break-words text-2xl font-semibold leading-tight tracking-normal sm:text-3xl">
										{title}
									</h1>
									{bind.pinned && (
										<span className="mt-1 inline-flex h-6 items-center gap-1 rounded-full bg-accent/10 px-2 text-xs font-medium text-accent">
											<Pin size={12} fill="currentColor" />
											{t("Закреплено")}
										</span>
									)}
								</div>

								{bind.tags.length > 0 && (
									<div className="mt-3 flex flex-wrap gap-1.5">
										{bind.tags.map((tag) => (
											<span
												key={tag}
												className="max-w-full truncate rounded-full bg-surface-elevated px-2.5 py-1 text-xs text-muted"
											>
												#{tag}
											</span>
										))}
									</div>
								)}
							</div>

							<div className="ui-actions items-center flex min-w-0 max-w-full flex-wrap  gap-2">
								<div className="hidden min-w-0 max-w-full flex-wrap rounded-xl bg-surface p-1 sm:flex">
									{languageCodes.map((code) => {
										const exists = bind.translations.some(
											(item) => item.language === code,
										);

										return (
											<button
												key={code}
												type="button"
												onClick={() => setLanguage(code as LanguageCode)}
												title={
													exists
														? getLanguageName(code)
														: t("{getLanguageName} — перевод отсутствует", {
																getLanguageName: getLanguageName(code),
															})
												}
												className={`h-8 rounded-lg px-2.5 text-xs font-semibold uppercase transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 ${
													language === code
														? "bg-accent text-accent-foreground"
														: exists
															? "text-muted hover:bg-surface-elevated hover:text-foreground"
															: "text-muted/55 hover:bg-surface-elevated"
												}`}
											>
												{code}
											</button>
										);
									})}
								</div>

								<div className="relative sm:hidden">
									<Select
										value={language}
										onChange={(event) =>
											setLanguage(event.target.value as LanguageCode)
										}
										aria-label={t("Язык")}
										className="appearance-none bg-surface pr-10 font-medium uppercase outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
									>
										{languageCodes.map((code) => {
											const exists = bind.translations.some(
												(item) => item.language === code,
											);

											return (
												<option key={code} value={code}>
													{code.toUpperCase()}
													{exists ? "" : t(" — нет перевода")}
												</option>
											);
										})}
									</Select>
									<ChevronDown
										size={16}
										className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted"
									/>
								</div>

								<Button
									type="button"
									onClick={() => void copyContent()}
									variant="primary"
									className="hidden font-semibold transition hover:bg-accent/90 sm:inline-flex"
								>
									{copied ? <Check size={17} /> : <Copy size={17} />}
									{copied ? t("Скопировано") : t("Копировать")}
								</Button>

								<div ref={actionsRef} className="relative shrink-0">
									<IconButton
										type="button"
										label={t("Действия бинда")}
										aria-haspopup="menu"
										aria-expanded={actionsOpen}
										onClick={() => setActionsOpen((value) => !value)}
										className="border-border bg-surface text-muted transition hover:bg-surface-elevated hover:text-foreground"
									>
										<MoreHorizontal size={19} />
									</IconButton>

									{actionsOpen && (
										<ActionMenuPortal anchor={actionsRef}>
											<ViewerMenuItem
												icon={<Files size={15} />}
												label={t("Переместить")}
												onClick={() =>
													runAction(() =>
														modalManager.open("moveBind", {
															bindId: bind.id,
															categoryId: bind.categoryId,
															folderId: bind.folderId,
														}),
													)
												}
											/>
											<ViewerMenuItem
												icon={<Copy size={15} />}
												label={t("Копировать заголовок")}
												onClick={() => runAction(() => void copyTitle())}
											/>
											<ViewerMenuItem
												icon={<Edit3 size={15} />}
												label={t("Редактировать")}
												onClick={() => runAction(editBind)}
											/>
											<ViewerMenuItem
												icon={
													<Star
														size={15}
														fill={bind.favorite ? "currentColor" : "none"}
													/>
												}
												label={
													bind.favorite
														? t("Убрать из избранного")
														: t("В избранное")
												}
												onClick={() => runAction(toggleFavorite)}
											/>
											<ViewerMenuItem
												icon={
													<Pin
														size={15}
														fill={bind.pinned ? "currentColor" : "none"}
													/>
												}
												label={bind.pinned ? t("Открепить") : t("Закрепить")}
												onClick={() => runAction(togglePinned)}
											/>
											<ViewerMenuItem
												icon={<Files size={15} />}
												label={t("Дублировать")}
												onClick={() => runAction(duplicateBind)}
											/>
											<ViewerMenuItem
												icon={<History size={15} />}
												label={t("История")}
												onClick={() => runAction(showHistory)}
											/>
											<ViewerMenuItem
												icon={<Search size={15} />}
												label={t("Найти дубликаты")}
												onClick={() => runAction(findDuplicates)}
											/>
											<div className="my-1 border-t border-border" />
											<ViewerMenuItem
												icon={<Trash2 size={15} />}
												label={t("Архивировать")}
												danger
												onClick={() => runAction(deleteBind)}
											/>
										</ActionMenuPortal>
									)}
								</div>
							</div>
						</div>
					</div>
					{!exactTranslation && (
						<div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-200">
							{t("Перевод на")} {language.toUpperCase()}{" "}
							{t("отсутствует. Показан")} {translation.language.toUpperCase()}.
						</div>
					)}

					{isMapBind && (
						<section className="mt-5 rounded-xl border border-border bg-surface">
							<div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
								<div>
									<div className="text-sm font-semibold">{t("Бинд MAP")}</div>
									<div className="mt-1 text-xs text-muted">
										{t("Бонусный блок и валюта для копирования.")}
									</div>
								</div>
								<Button
									type="button"
									onClick={() => void copyContent()}
									variant="primary"
									className="font-semibold hover:bg-accent/90"
								>
									<Copy size={15} />
									{t("Копировать MAP")}
								</Button>
							</div>

							<div className="grid gap-3 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(12rem,16rem)_minmax(8rem,10rem)]">
								<label
									htmlFor={`${mapControlId}-bonus`}
									className="ui-field min-w-0"
								>
									<span className="mb-1 block text-xs font-medium text-muted">
										{t("Бонусный блок")}
									</span>
									<Textarea
										id={`${mapControlId}-bonus`}
										value={mapBonusBlock}
										onChange={(event) => setMapBonusBlock(event.target.value)}
										className="supportos-scroll min-h-24 w-full min-w-0 resize-y outline-none focus:border-accent focus:ring-2 focus:ring-accent/25"
										placeholder={t("Бонус 130% до €1000 + 100 FS")}
									/>
								</label>

								<label
									htmlFor={`${mapControlId}-table`}
									className="ui-field min-w-0"
								>
									<span className="mb-1 block text-xs font-medium text-muted">
										{t("Группа валют")}
									</span>
									<Select
										id={`${mapControlId}-table`}
										value={activeMapCurrencyTable?.name ?? ""}
										onChange={(event) => setMapTableName(event.target.value)}
										className="w-full min-w-0 outline-none focus:border-accent focus:ring-2 focus:ring-accent/25"
									>
										{mapCurrencyTables.length > 0 ? (
											mapCurrencyTables.map((table) => (
												<option key={table.name} value={table.name}>
													{table.name}
												</option>
											))
										) : (
											<option value="">{t("Таблицы не загружены")}</option>
										)}
									</Select>
									{mapCurrencyTables.length === 0 && (
										<div className="mt-1 text-xs text-muted">
											{t(
												"Загрузите инструменты бонусов для точных значений валюты.",
											)}
										</div>
									)}
								</label>

								<label
									htmlFor={`${mapControlId}-currency`}
									className="ui-field min-w-0"
								>
									<span className="mb-1 block text-xs font-medium text-muted">
										{t("Валюта")}
									</span>
									<Select
										id={`${mapControlId}-currency`}
										value={mapCurrency}
										onChange={(event) => setMapCurrency(event.target.value)}
										className="w-full min-w-0 outline-none focus:border-accent focus:ring-2 focus:ring-accent/25"
									>
										{mapCurrencyOptions.map((currency) => (
											<option key={currency} value={currency}>
												{currency}
											</option>
										))}
									</Select>
								</label>
							</div>
						</section>
					)}

					{translation.agentInstructions && (
						<section className="bind-instructions">
							<p className="section-eyebrow">{t("Инструкция")}</p>
							<h2>{t("Что должен знать агент")}</h2>
							<p className="whitespace-pre-wrap">
								{translation.agentInstructions}
							</p>
						</section>
					)}
					<section className="bind-answer mt-6 rounded-xl bg-surface px-4 py-5 sm:px-6 md:p-8">
						<div className="bind-answer-heading">
							<div>
								<span className="section-eyebrow">
									{t("Готовый ответ ·")} {translation.language.toUpperCase()}
								</span>
								<h2 className="mt-1 text-base text-foreground">
									{t("Отправить клиенту")}
								</h2>
							</div>
							<Button
								type="button"
								onClick={copyContent}
								variant="primary"
								size="small"
							>
								<Copy size={15} />
								{copied ? t("Скопировано") : t("Копировать")}
							</Button>
						</div>
						{displayContent.trim() ? (
							<div className="prose max-w-none leading-7 dark:prose-invert prose-headings:tracking-normal prose-pre:rounded-xl prose-pre:border prose-pre:border-border prose-pre:bg-background">
								<ReactMarkdown
									remarkPlugins={[remarkGfm]}
									components={{
										table: ({ children }) => (
											<div className="supportos-scroll min-w-0 max-w-full overflow-x-auto">
												<table>{children}</table>
											</div>
										),
									}}
								>
									{displayContent}
								</ReactMarkdown>
							</div>
						) : (
							<div className="flex min-h-48 items-center justify-center rounded-xl border border-dashed border-border text-sm text-muted">
								{t("В этом переводе нет содержимого")}
							</div>
						)}
						<div className="bind-answer-meta">
							<span>
								{displayContent.length} {t("символов ·")}{" "}
								{translation.language.toUpperCase()}
							</span>
							<span>
								{qualityIssues.length
									? t("Замечания: {length}", { length: qualityIssues.length })
									: t("Нет замечаний автопроверки")}
							</span>
						</div>
					</section>

					<details className="mt-4 rounded-xl border border-border bg-surface">
						<summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 text-sm font-medium text-muted hover:text-foreground">
							<Info size={16} />
							{t("Информация")}
						</summary>

						<div className="grid gap-5 border-t border-border px-4 py-4 text-sm md:grid-cols-2">
							<div className="space-y-3">
								<div>
									<div className="text-xs font-semibold uppercase tracking-wide text-muted">
										{t("Идентификатор")}
									</div>
									<div className="mt-1 break-all">{bind.slug}</div>
								</div>

								<div>
									<div className="text-xs font-semibold uppercase tracking-wide text-muted">
										{t("Использование")}
									</div>
									<div className="mt-1 text-muted">
										{t("Копирований:")} {bind.copyCount ?? 0}
										<span className="mx-2">·</span>
										{t("Последнее копирование:")}{" "}
										{formatDate(bind.lastCopiedAt)}
									</div>
								</div>

								<div>
									<div className="text-xs font-semibold uppercase tracking-wide text-muted">
										{t("Качество")}
									</div>
									<div className="mt-2 flex flex-wrap gap-1.5">
										{qualityIssues.length > 0 ? (
											qualityIssues.map((issue) => (
												<span
													key={issue}
													className="rounded-full bg-amber-500/10 px-2.5 py-1 text-xs text-amber-700 dark:text-amber-200"
												>
													{issue}
												</span>
											))
										) : (
											<span className="text-muted">
												{t("Явных проблем нет")}
											</span>
										)}
									</div>
								</div>
							</div>

							<div className="space-y-3">
								<div>
									<div className="text-xs font-semibold uppercase tracking-wide text-muted">
										{t("Переводы")}
									</div>
									<div className="mt-2 space-y-1">
										{bind.translations.map((item) => (
											<div
												key={item.language}
												className="flex min-h-9 w-full min-w-0 items-center justify-between gap-2 rounded-lg px-2 hover:bg-surface-elevated"
											>
												<button
													type="button"
													onClick={() =>
														setLanguage(item.language as LanguageCode)
													}
													className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
												>
													<span className="mr-2 text-xs font-semibold uppercase text-muted">
														{item.language}
													</span>
													<span className="truncate">
														{item.title || bind.slug}
													</span>
												</button>
												<IconButton
													type="button"
													label={t("Копировать перевод: {language}", {
														language: item.language.toUpperCase(),
													})}
													size="small"
													onClick={(event) => {
														event.stopPropagation();
														void copyTranslation(item);
													}}
													className="shrink-0 text-muted hover:bg-background hover:text-foreground"
												>
													<Copy size={14} />
												</IconButton>
											</div>
										))}
									</div>
								</div>

								<div>
									<div className="text-xs font-semibold uppercase tracking-wide text-muted">
										{t("Обновлено")}
									</div>
									<div className="mt-1 text-muted">
										{formatDate(bind.updatedAt)}
									</div>
								</div>
							</div>
						</div>
					</details>
				</div>
			</div>

			<div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface/95 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur sm:hidden">
				<Button
					type="button"
					onClick={() => void copyContent()}
					variant="primary"
					className="w-full font-semibold transition hover:bg-accent/90"
				>
					{copied ? <Check size={18} /> : <Copy size={18} />}
					{copied ? t("Скопировано") : t("Копировать ответ")}
				</Button>
			</div>
		</div>
	);
}
