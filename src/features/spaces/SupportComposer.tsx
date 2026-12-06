import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { Copy } from "lucide-react";
import {
	useEffect,
	useEffectEvent,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { Button, Input, Select, Textarea } from "@/components/ui";
import type { Bind } from "@/entities/bind";
import type { KnowledgeCategory, KnowledgeFolder } from "@/entities/knowledge";
import { AIFeedback } from "@/features/admin/AIFeedback";
import { useChatPopover } from "@/features/chatwoot/useChatPopover";
import { usePreference } from "@/features/productivity/preferences";
import {
	AssistantSettingsPanel,
	answerLanguageCodes,
} from "@/features/spaces/AssistantSettingsPanel";
import {
	type AnswerSource,
	answerAssistantService,
	applyGlossary,
	type CheckIssue,
} from "@/services/answer-assistant.service";
import { authenticatedFetch } from "@/services/authenticated-fetch";
import { useProjectCatalog } from "@/services/project-catalog.service";
import { getTeamGlossary } from "@/services/team-glossary.service";
import { translatorService } from "@/services/translator.service";
import { useToast } from "@/shared/hooks/useToast";
import { useViewState } from "@/shared/hooks/useViewState";
import { t } from "@/shared/i18n";
import { getBindTitle, searchBinds } from "@/shared/lib/bind-search";
import { copyToClipboard } from "@/shared/lib/clipboard";
import { isKeyboardCode } from "@/shared/lib/keyboard";
import { useKnowledgeStore } from "@/store";
import { useAuthStore } from "@/store/auth.store";
import { useBonusStore } from "@/store/bonus.store";
import { can } from "../../../shared/access.js";

const modes = [
	["answer", t("Ответ")],
	["translate", t("Перевод")],
	["rewrite", t("Переписать")],
	["check", t("Проверить")],
	["sources", t("Источники")],
];

const checkGroups: Array<{
	severity: CheckIssue["severity"];
	title: string;
	className: string;
}> = [
	{ severity: "error", title: t("Критично"), className: "border-danger/40" },
	{
		severity: "warning",
		title: t("Требует внимания"),
		className: "border-warning/40",
	},
	{ severity: "ok", title: t("Всё хорошо"), className: "border-success/40" },
];

type AIStatus = {
	configured?: boolean;
	provider?: "openai" | "gemini";
};

function getAIStatusLabel(status: AIStatus | undefined, unavailable: boolean) {
	if (unavailable) return t("AI недоступен");
	if (!status?.configured) return t("Локальный режим");
	return status.provider === "openai" ? "AI · OpenAI" : "AI · Gemini";
}

function getBindLocation(
	bind: Bind,
	categories: KnowledgeCategory[],
	folders: KnowledgeFolder[],
) {
	const location = [
		categories.find((category) => category.id === bind.categoryId)?.name,
	];
	const folderPath: string[] = [];
	let folder = bind.folderId
		? folders.find((item) => item.id === bind.folderId)
		: undefined;

	while (folder) {
		folderPath.unshift(folder.name);
		folder = folder.parentId
			? folders.find((item) => item.id === folder?.parentId)
			: undefined;
	}

	return [...location, ...folderPath].filter(Boolean).join(" / ");
}

const sourceTypeLabel: Record<AnswerSource["type"], string> = {
	material: t("Материал"),
	rule: t("Правило"),
	project_instruction: t("Инструкция проекта"),
	glossary: t("Глоссарий"),
};

export function SupportComposer() {
	const controlId = useId();
	const hash = useRouterState({ select: (s) => s.location.hash });
	const pathname = useRouterState({
		select: (s) => s.location.pathname.replace(/\/+$/, ""),
	});
	const navigate = useNavigate();
	const access = useAuthStore((s) => s.session?.user.access);
	const userId = useAuthStore((s) => s.session?.user.id);
	const projectId = useBonusStore((s) => s.activeProjectId);
	const preferredMaterialLanguage = useKnowledgeStore((s) => s.language);
	const [tone, setTone] = usePreference<
		import("@/services/answer-assistant.service").AnswerTone
	>(`composer-tone:${projectId ?? "all"}`, "neutral");
	const open = pathname === "/assistant" && can(access, "composer.use");
	const projectCatalog = useProjectCatalog({
		enabled: open,
	});
	const [intent, setIntent] = useViewState<
		import("@/services/answer-assistant.service").AnswerIntent
	>("composer", "intent", "general");
	const [mode, setMode] = usePreference("composer-mode", "answer");
	const [input, setInput] = useViewState("composer", "input", "");
	const [output, setOutput] = useViewState("composer", "output", "");
	const [language, setLanguage] = usePreference(
		`composer-language:${projectId ?? "all"}`,
		preferredMaterialLanguage as string,
	);
	const [fromLanguage, setFromLanguage] = usePreference(
		"composer-source-language",
		"auto",
	);
	const [liveTranslate, setLiveTranslate] = useViewState(
		"composer",
		"live",
		false,
	);
	const liveSignature = useRef("");
	const requestVersion = useRef(0);
	useEffect(
		() => () => {
			requestVersion.current++;
		},
		[],
	);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [issues, setIssues] = useState<CheckIssue[]>([]);
	const [answerSources, setAnswerSources] = useState<AnswerSource[]>([]);
	const [checked, setChecked] = useState(false);
	const [howItWorksOpen, setHowItWorksOpen] = useState(false);
	const howItWorksRef = useChatPopover<HTMLDivElement>(howItWorksOpen, () =>
		setHowItWorksOpen(false),
	);
	const [aiEnabled, setAIEnabled] = useState(
		() => answerAssistantService.load().settings.aiEnabled,
	);
	const binds = useKnowledgeStore((s) => s.binds);
	const remoteBinds = useKnowledgeStore((s) => s.remoteBinds);
	const categories = useKnowledgeStore((s) => s.categories);
	const folders = useKnowledgeStore((s) => s.folders);
	const activeTab = useKnowledgeStore((s) => s.activeTab);
	const bindLanguage = preferredMaterialLanguage;
	const projects = projectCatalog.data ?? [];
	const project = projects.find((item) => item.id === projectId);
	const [selectedSourceIds, setSelectedSourceIds] = useViewState<string[]>(
		"composer",
		"selected-sources",
		[],
	);
	const selectedSources = useMemo(
		() =>
			selectedSourceIds
				.map(
					(id) =>
						binds.find((bind) => bind.id === id) ??
						remoteBinds.find((bind) => bind.id === id),
				)
				.filter((bind): bind is Bind => Boolean(bind)),
		[binds, remoteBinds, selectedSourceIds],
	);
	const selectedTranslations = selectedSources.map(
		(bind) =>
			bind.translations.find(
				(translation) => translation.language === bindLanguage,
			) ?? bind.translations[0],
	);
	const selectedSourceSignature = selectedTranslations
		.map((translation) =>
			translation
				? [
						translation.title,
						translation.content,
						translation.agentInstructions,
					].join("\u0000")
				: "",
		)
		.join("\u0001");
	const addSource = (id: string) => {
		setSelectedSourceIds((current) =>
			current.includes(id) || current.length >= 5 ? current : [...current, id],
		);
	};
	const removeSource = (id: string) =>
		setSelectedSourceIds((current) =>
			current.filter((currentId) => currentId !== id),
		);
	const { showToast } = useToast();
	const aiStatus = useQuery({
		queryKey: ["composer-ai-status", userId],
		enabled: open && Boolean(userId),
		staleTime: 30_000,
		queryFn: async (): Promise<AIStatus> => {
			const response = await authenticatedFetch("/api/ai/status");
			const data = (await response.json().catch(() => ({}))) as AIStatus & {
				error?: string;
			};
			if (!response.ok) throw new Error(data.error ?? "AI status unavailable");
			return data;
		},
	});
	const aiStatusLabel = aiStatus.isPending
		? undefined
		: getAIStatusLabel(aiStatus.data, aiStatus.isError);
	const updateAIEnabled = (enabled: boolean) => {
		setAIEnabled(enabled);
		const current = answerAssistantService.load();
		answerAssistantService.save({
			...current,
			settings: { ...current.settings, aiEnabled: enabled },
		});
	};
	const requested = modes.find(([id]) => hash === `composer-${id}`)?.[0];
	const preferredMode = requested ?? mode;
	const activeMode =
		preferredMode === "translate" && !can(access, "translator.use")
			? "answer"
			: preferredMode;
	const suggestions = useMemo(
		() =>
			open && activeMode === "sources" && input.trim()
				? searchBinds(
						[...binds, ...remoteBinds].filter((b) => !b.archived),
						input,
						{ language: bindLanguage, categories, folders },
					).slice(0, 5)
				: [],
		[
			open,
			activeMode,
			input,
			binds,
			remoteBinds,
			bindLanguage,
			categories,
			folders,
		],
	);
	const context = [
		"Use the material and case notes as factual sources. Do not invent statuses, deadlines, payments or promises.",
		...selectedTranslations.flatMap((translation) =>
			translation ? [translation.title, translation.content] : [],
		),
	]
		.filter(Boolean)
		.join("\n\n");
	// biome-ignore lint/correctness/useExhaustiveDependencies: all case inputs invalidate in-flight responses and checks.
	useEffect(() => {
		requestVersion.current++;
		setBusy(false);
		setChecked(false);
		setAnswerSources([]);
	}, [
		input,
		language,
		fromLanguage,
		activeMode,
		selectedSourceIds,
		projectId,
		tone,
		intent,
		selectedSourceSignature,
	]);
	async function run() {
		const version = ++requestVersion.current;
		setBusy(true);
		setError("");
		setIssues([]);
		setAnswerSources([]);
		setChecked(false);
		try {
			const data = answerAssistantService.load();
			const glossary = (await getTeamGlossary()).filter(
				(term) => !term.projectId || term.projectId === projectId,
			);
			if (activeMode === "translate") {
				if (!can(access, "translator.use"))
					throw new Error(t("Нет доступа к переводчику"));
				const result = await translatorService.translate({
					text: input,
					fromLanguage,
					toLanguage: language,
				});
				if (version !== requestVersion.current) return;
				setOutput(applyGlossary(result.text, glossary, language));
			} else if (activeMode === "check") {
				setChecked(true);
				setIssues(
					answerAssistantService.checkAnswer({
						answer: output || input,
						customerMessage: input,
						glossary,
						language,
					}),
				);
			} else {
				const result = await answerAssistantService.generateReadyAnswer({
					project: projectId,
					purpose: "composer",
					customerMessage:
						activeMode === "rewrite"
							? "Перепиши исходный ответ яснее, сохраняя факты и ограничения."
							: input,
					context,
					agentInstructions: selectedTranslations
						.map((translation) => translation?.agentInstructions)
						.filter(Boolean)
						.join("\n\n"),
					referenceAnswer:
						activeMode === "rewrite"
							? input
							: selectedTranslations
									.map((translation) => translation?.content)
									.filter(Boolean)
									.join("\n\n"),
					responseStyle: activeMode === "rewrite" ? "expanded-bind" : undefined,
					settings: {
						...data.settings,
						intent,
						tone,
						language,
						aiEnabled:
							activeMode === "rewrite" ? true : data.settings.aiEnabled,
					},
					glossary,
					memory: data.memory,
					sources: selectedSources.map((bind) => ({
						id: bind.id,
						title: getBindTitle(bind, bindLanguage),
						type: "material",
						...(project?.name ? { project: project.name } : {}),
					})),
				});
				if (version !== requestVersion.current) return;
				setOutput(result.answer);
				setIssues(result.issues);
				setAnswerSources(result.sources ?? []);
				if (result.warning) setError(result.warning);
			}
		} catch (e) {
			if (version !== requestVersion.current) return;
			setError(
				e instanceof Error ? e.message : t("Не удалось подготовить ответ"),
			);
		} finally {
			if (version === requestVersion.current) setBusy(false);
		}
	}
	const copyAnswer = async () => {
		if (!output.trim()) return;
		showToast(
			(await copyToClipboard(output))
				? t("Ответ скопирован")
				: t("Не удалось скопировать"),
		);
	};
	const copyFromShortcut = useEffectEvent(copyAnswer);
	useEffect(() => {
		if (!open || activeMode === "sources") return;
		const handleCopy = (event: KeyboardEvent) => {
			if (
				event.defaultPrevented ||
				event.repeat ||
				!event.altKey ||
				!event.shiftKey ||
				event.metaKey ||
				event.ctrlKey ||
				!isKeyboardCode(event, "KeyC")
			)
				return;
			event.preventDefault();
			void copyFromShortcut();
		};
		window.addEventListener("keydown", handleCopy);
		return () => window.removeEventListener("keydown", handleCopy);
	}, [activeMode, open]);
	const runLive = useEffectEvent(run);
	useEffect(() => {
		if (!liveTranslate || activeMode !== "translate" || !input.trim() || !open)
			return;
		const signature = JSON.stringify([input, language, fromLanguage]);
		if (signature === liveSignature.current) return;
		const timer = setTimeout(() => {
			liveSignature.current = signature;
			void runLive();
		}, 500);
		return () => clearTimeout(timer);
	}, [liveTranslate, input, language, fromLanguage, activeMode, open]);
	if (!open) return null;
	return (
		<section
			onKeyDown={(event) => {
				if (
					(event.ctrlKey || event.metaKey) &&
					event.key === "Enter" &&
					!busy &&
					input.trim()
				) {
					event.preventDefault();
					void run();
				}
			}}
			aria-label={t("Помощник ответа")}
			className="composer-panel mx-auto flex w-full max-w-5xl min-h-0 flex-1 flex-col sm:my-4 sm:rounded-2xl sm:border sm:border-border"
		>
			<header className="flex min-w-0 flex-col gap-2 p-3">
				<div className="flex min-w-0 items-center gap-2">
					<h1 className="min-w-0 flex-1 text-xl font-semibold sm:text-2xl">
						{t("Помощник ответа")}
					</h1>
					{aiStatusLabel && (
						<span
							className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-muted"
							aria-live="polite"
						>
							{aiStatusLabel}
						</span>
					)}
				</div>
				<div className="ui-actions">
					<div ref={howItWorksRef} className="relative mr-auto shrink-0">
						<Button
							type="button"
							size="small"
							variant="ghost"
							aria-expanded={howItWorksOpen}
							aria-controls="composer-how-it-works"
							onClick={() => setHowItWorksOpen((open) => !open)}
						>
							{t("Как это работает")}
						</Button>
						{howItWorksOpen && (
							<div
								id="composer-how-it-works"
								role="dialog"
								aria-label={t("Как работает Помощник")}
								className="absolute left-0 top-full z-40 mt-2 w-72 rounded-lg border border-border bg-surface p-3 text-sm shadow-lg"
							>
								<ol className="list-decimal space-y-1 pl-5">
									<li>{t("Вставьте сообщение клиента.")}</li>
									<li>{t("Выберите проект.")}</li>
									<li>{t("Добавьте подходящие материалы.")}</li>
									<li>
										{t("Помощник применит подтверждённые правила и источники.")}
									</li>
									<li>{t("Проверьте результат перед отправкой.")}</li>
								</ol>
							</div>
						)}
					</div>
					<Button
						type="button"
						size="small"
						onClick={() => {
							requestVersion.current++;
							setInput("");
							setSelectedSourceIds([]);
							setOutput("");
							setIssues([]);
							setAnswerSources([]);
							setError("");
							setChecked(false);
							setBusy(false);
							setLiveTranslate(false);
						}}
					>
						{t("Новый кейс")}
					</Button>
				</div>
			</header>
			<nav
				className="flex overflow-auto px-2"
				aria-label={t("Режим помощника")}
			>
				{modes.map(([id, label]) => (
					<button
						type="button"
						key={id}
						disabled={id === "translate" && !can(access, "translator.use")}
						className="space-tab"
						aria-pressed={activeMode === id}
						onClick={() => {
							setMode(id);
							if (requested)
								void navigate({ to: "/assistant", hash: `composer-${id}` });
						}}
					>
						{label}
					</button>
				))}
			</nav>
			<div className="supportos-scroll min-h-0 min-w-0 flex-1 overflow-auto p-4 space-y-3 [overflow-wrap:anywhere]">
				<label
					htmlFor={`${controlId}-project`}
					className="composer-setting block text-sm"
				>
					{t("Проект")}
					<Select
						id={`${controlId}-project`}
						className="max-w-full bg-background"
						value={projectId ?? ""}
						onChange={(e) =>
							useBonusStore
								.getState()
								.setActiveProject(e.target.value || undefined)
						}
					>
						<option value="">{t("Все проекты")}</option>
						{projects.map((p) => (
							<option key={p.id} value={p.id}>
								{p.name}
							</option>
						))}
					</Select>
				</label>
				<AssistantSettingsPanel
					language={language}
					onLanguageChange={setLanguage}
					tone={tone}
					onToneChange={setTone}
					intent={intent}
					onIntentChange={setIntent}
					aiEnabled={aiEnabled}
					onAIEnabledChange={updateAIEnabled}
					showIntegrationSettings={can(access, "technical")}
				/>
				<p className="text-xs text-muted">
					{project?.name ?? t("Проект не выбран")}{" "}
					{t("· выбранных материалов:")} {selectedSources.length}
				</p>
				{activeMode === "sources" ? (
					<div>
						<div className="ui-actions">
							<Button
								type="button"
								disabled={
									!activeTab ||
									selectedSourceIds.includes(activeTab) ||
									selectedSourceIds.length >= 5
								}
								className="w-full"
								onClick={() => activeTab && addSource(activeTab)}
							>
								{t("Использовать открытый материал")}
							</Button>
						</div>
						<div className="mt-3 rounded-lg border border-border p-3">
							<div className="ui-actions justify-between">
								<h3 className="min-w-0 flex-1 text-sm font-semibold">
									{t("Выбранные материалы (")}
									{selectedSources.length}/5)
								</h3>
								<Button
									type="button"
									size="small"
									variant="ghost"
									disabled={!selectedSources.length}
									onClick={() => setSelectedSourceIds([])}
								>
									{t("Очистить")}
								</Button>
							</div>
							{selectedSources.length ? (
								<ul className="mt-2 space-y-2">
									{selectedSources.map((bind) => (
										<li
											key={bind.id}
											className="ui-actions justify-between text-sm"
										>
											<span className="min-w-0 flex-1 truncate">
												{getBindTitle(bind, bindLanguage)}
											</span>
											<Button
												type="button"
												size="small"
												variant="ghost"
												aria-label={t("Убрать {getBindTitle}", {
													getBindTitle: getBindTitle(bind, bindLanguage),
												})}
												onClick={() => removeSource(bind.id)}
											>
												{t("Убрать")}
											</Button>
										</li>
									))}
								</ul>
							) : (
								<p className="mt-2 text-sm text-muted">
									{t(
										"Добавьте до пяти материалов. Открытый материал и рекомендации не используются автоматически.",
									)}
								</p>
							)}
						</div>
						<h3 className="mt-4 text-sm font-semibold">
							{t("Подходящие материалы")}
						</h3>
						{suggestions.length ? (
							suggestions.map((b) => (
								<div
									key={b.id}
									className="ui-actions justify-between border-b border-border py-3 text-sm"
								>
									<div className="min-w-0 flex-1">
										<p className="break-words font-medium">
											{getBindTitle(b, bindLanguage)}
										</p>
										<p className="break-words text-xs text-muted">
											{getBindLocation(b, categories, folders) ||
												t("Без папки")}
										</p>
									</div>
									<Button
										type="button"
										size="small"
										aria-label={t("Использовать {getBindTitle}", {
											getBindTitle: getBindTitle(b, bindLanguage),
										})}
										disabled={
											selectedSourceIds.includes(b.id) ||
											selectedSourceIds.length >= 5
										}
										onClick={() => addSource(b.id)}
									>
										{t("Использовать")}
									</Button>
								</div>
							))
						) : (
							<p className="py-3 text-sm text-muted">
								{t("Введите вопрос клиента для поиска источников.")}
							</p>
						)}
					</div>
				) : (
					<>
						<label
							htmlFor={`${controlId}-input`}
							className="composer-setting block text-sm"
						>
							{activeMode === "answer"
								? t("Сообщение клиента")
								: t("Исходный текст")}
							<Textarea
								id={`${controlId}-input`}
								className="mt-2 w-full min-h-32 bg-background"
								value={input}
								onChange={(e) => setInput(e.target.value)}
							/>
						</label>
						{activeMode === "translate" && (
							<div className="space-y-2">
								<label
									htmlFor={`${controlId}-source-language`}
									className="flex min-w-0 items-center justify-between gap-2 text-sm"
								>
									{t("Исходный язык")}
									<Input
										id={`${controlId}-source-language`}
										aria-label={t("Исходный язык")}
										className="w-24 shrink-0 bg-background"
										value={fromLanguage}
										onChange={(e) => setFromLanguage(e.target.value)}
										list={controlId + "-source-languages"}
									/>
									<datalist id={controlId + "-source-languages"}>
										<option value="auto" />
										{answerLanguageCodes.map((code) => (
											<option key={code} value={code} />
										))}
									</datalist>
								</label>
								<label className="flex items-center gap-2 text-sm">
									<input
										type="checkbox"
										checked={liveTranslate}
										onChange={(e) => setLiveTranslate(e.target.checked)}
									/>
									{t("Автоперевод")}
								</label>
								<div className="ui-actions">
									<Button
										type="button"
										variant="secondary"
										disabled={!output}
										onClick={() => {
											setInput(output);
											setOutput(input);
											setFromLanguage(language);
											setLanguage(
												fromLanguage === "auto" ? "ru" : fromLanguage,
											);
										}}
									>
										{t("Поменять местами")}
									</Button>
								</div>
							</div>
						)}

						{error && (
							<p role="alert" className="text-sm text-danger">
								{error}
							</p>
						)}
						<section
							className="rounded-xl border border-border"
							aria-labelledby={controlId + "-answer-label"}
						>
							<div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
								<label
									id={controlId + "-answer-label"}
									htmlFor={controlId + "-output"}
									className="font-semibold"
								>
									{t("Готовый ответ")}
								</label>
								<Button
									type="button"
									variant="primary"
									size="small"
									disabled={!output.trim()}
									onClick={() => void copyAnswer()}
									title={t("Копировать (Alt+Shift+C)")}
									aria-keyshortcuts="Alt+Shift+C"
								>
									<Copy size={15} aria-hidden="true" /> {t("Копировать")}
								</Button>
							</div>
							<div className="p-3">
								<Textarea
									id={controlId + "-output"}
									value={output}
									onChange={(e) => setOutput(e.target.value)}
									className="w-full min-h-40 bg-background"
								/>
							</div>
						</section>
						{answerSources.length > 0 && (
							<section
								className="rounded-lg border border-border p-3"
								aria-label={t("Источники ответа")}
							>
								<h3 className="text-sm font-semibold">
									{t("Источники ответа")}
								</h3>
								<ul className="mt-2 space-y-2 text-sm">
									{answerSources.map((source) => (
										<li key={`${source.type}:${source.id}`}>
											<strong>{source.title}</strong>
											<p className="text-xs text-muted">
												{sourceTypeLabel[source.type]}
												{source.project ? ` · ${source.project}` : ""}
												{source.version
													? t(" · Версия публикации: {version}", {
															version: source.version,
														})
													: ""}
												{source.ref ? ` · ${source.ref}` : ""}
											</p>
										</li>
									))}
								</ul>
							</section>
						)}

						{checked && (
							<section
								className="space-y-3"
								aria-label={t("Результат проверки")}
							>
								{checkGroups.map((group) => {
									const grouped = issues.filter(
										(issue) => issue.severity === group.severity,
									);
									if (!grouped.length) return null;
									return (
										<div key={group.severity}>
											<h3 className="mb-2 text-sm font-semibold">
												{group.title}
											</h3>
											{grouped.map((issue) => (
												<div
													key={issue.id}
													className={`border-l-2 pl-3 text-sm ${group.className}`}
												>
													<strong>{issue.title}</strong>
													<p>{issue.detail}</p>
												</div>
											))}
										</div>
									);
								})}
							</section>
						)}
						{output && (
							<AIFeedback
								key={`${output}:${projectId}`}
								project={projectId}
								language={language}
								answer={output}
								sourceIds={answerSources.map((source) => source.id)}
							/>
						)}

						{!checked &&
							issues.map((i) => (
								<div
									className="border-l-2 border-accent pl-3 text-sm"
									key={i.id}
								>
									<strong>{i.title}</strong>
									<p>{i.detail}</p>
								</div>
							))}
					</>
				)}
			</div>
			{activeMode !== "sources" && (
				<div className="shrink-0 border-t border-border bg-surface px-4 py-3">
					<Button
						type="button"
						disabled={
							busy ||
							!(input.trim() || (activeMode === "check" && output.trim()))
						}
						loading={busy}
						onClick={() => void run()}
						variant="primary"
						className="w-full"
					>
						{busy
							? t("Подготовка…")
							: activeMode === "check"
								? t("Проверить ответ")
								: activeMode === "translate"
									? t("Перевести")
									: activeMode === "rewrite"
										? t("Переписать")
										: t("Подготовить ответ")}
					</Button>
				</div>
			)}
		</section>
	);
}
