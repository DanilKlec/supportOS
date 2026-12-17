import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui";
import { confirmAction } from "@/components/ui/ConfirmDialog";
import { answerAssistantService } from "@/services/answer-assistant.service";
import { authenticatedFetch } from "@/services/authenticated-fetch";
import { useProjectCatalog } from "@/services/project-catalog.service";
import { t as tr } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { can, canAccessPage } from "../../../shared/access.js";
import { AIWorkflowGuide } from "./AIWorkflowGuide";
import { FeedbackOverview } from "./FeedbackOverview";
import { RegressionPanel } from "./RegressionPanel";
import { sectionDescriptions } from "./section-descriptions";
export type AISection =
	| "knowledge"
	| "rules"
	| "projects"
	| "glossary"
	| "playground"
	| "tests"
	| "feedback";
type Entry = {
	id: string;
	kind: string;
	title: string;
	content: string;
	project: string;
	category: string;
	language: string;
	intent: string;
	priority: number;
	enabled: boolean;
	status: string;
	required: string[];
	forbidden: string[];
	reference: string;
	related: string[];
	author?: string;
	updatedAt?: string;
	published?: Entry | null;
};
type Feedback = {
	rating: string;
	reason: string;
	project: string;
	language: string;
	createdAt: string;
};
type Runtime = {
	content: string;
	version: number;
	document: { global?: string; entries: Entry[]; feedback: Feedback[] };
};
type FeedbackReview = {
	id: string;
	project_id: string;
	source_ids: string[];
	comment: string;
	answer_ref: string;
	actor_id: string;
	created_at: string;
	status: string;
};
const blank = (kind: string): Entry => ({
	id: "",
	kind,
	title: "",
	content: "",
	project: "",
	category: "",
	language: "",
	intent: "general",
	priority: 50,
	enabled: true,
	status: "draft",
	required: [],
	forbidden: [],
	reference: "",
	related: [],
});
async function api<T>(path: string, body?: object): Promise<T> {
	const response = await authenticatedFetch(
		path,
		body
			? {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				}
			: undefined,
	);
	const data: unknown = await response.json();
	if (!response.ok)
		throw new Error((data as { error?: string }).error ?? tr("Ошибка AI"));
	return data as T;
}
const control =
	"rounded-[var(--ui-control-radius)] border border-border bg-background px-[var(--ui-control-padding-x)] py-2 text-sm";
export function AIControlCenter({
	section,
	onSection,
}: {
	section: AISection;
	onSection: (section: AISection) => void;
}) {
	const user = useAuthStore((s) => s.session?.user),
		client = useQueryClient(),
		canReadSection = canAccessPage(user?.access, "/admin", section),
		projects = useProjectCatalog({ enabled: canReadSection }).data ?? [];
	const query = useQuery({
		queryKey: ["ai-runtime", user?.id],
		queryFn: () => api<Runtime>("/api/ai/knowledge"),
		enabled: canReadSection,
		staleTime: 30000,
	});
	const reviews = useQuery({
		queryKey: ["ai-feedback-reviews", user?.id],
		queryFn: () =>
			api<{ reviews: FeedbackReview[] }>(
				"/api/ai/knowledge?action=feedback-reviews",
			),
		enabled: canReadSection && section === "feedback",
		staleTime: 30000,
	});
	const [entry, setEntry] = useState<Entry>(() => blank(section)),
		[search, setSearch] = useState(""),
		[message, setMessage] = useState(""),
		[busy, setBusy] = useState(false);
	const [request, setRequest] = useState(""),
		[project, setProject] = useState(""),
		[language, setLanguage] = useState("ru"),
		[intent, setIntent] = useState("general"),
		[tone, setTone] = useState("neutral"),
		[preview, setPreview] = useState(false),
		[draftIds, setDraftIds] = useState<string[]>([]),
		[answer, setAnswer] = useState(""),
		[debug, setDebug] = useState<{
			[key: string]: unknown;
			version?: number;
			appliedDraftIds?: string[];
			ruleIds?: string[];
			knowledgeIds?: string[];
			glossaryIds?: string[];
			projectIds?: string[];
			omittedKnowledgeIds?: string[];
		}>();
	const [reviewed, setReviewed] = useState<string[]>([]);
	const [reviewedVersion, setReviewedVersion] = useState<number>();
	useEffect(() => {
		if (!["playground", "feedback"].includes(section) && entry.kind !== section)
			setEntry(blank(section));
	}, [section, entry.kind]);
	if (!canReadSection) return null;
	const entries = query.data?.document.entries ?? [];
	const visibleEntries = entries.filter(
		(e) =>
			e.kind === section &&
			`${e.title} ${e.content} ${projects.find((p) => p.id === e.project)?.name || e.project}`
				.toLowerCase()
				.includes(search.toLowerCase()),
	);
	const editable = can(
		user?.access,
		section === "rules"
			? "ai.rules"
			: section === "tests"
				? "ai.tests"
				: "ai.train",
	);
	const save = async (action: string) => {
		if (!query.data || (!["publish", "archive"].includes(action) && !editable))
			return;
		setBusy(true);
		setMessage("");
		try {
			await api("/api/ai/knowledge", {
				action,
				expected: query.data.version,
				id: entry.id,
				entry,
			});
			await client.invalidateQueries({ queryKey: ["ai-runtime", user?.id] });
			setMessage(action === "publish" ? tr("Опубликовано") : tr("Сохранено"));
			setEntry(blank(section));
			setReviewed([]);
		} catch (error) {
			setMessage((error as Error).message);
		} finally {
			setBusy(false);
		}
	};
	const importLegacyGlossary = async () => {
		if (!query.data || !editable) return;
		const terms = answerAssistantService.readLegacyGlossary();
		if (!terms.length) {
			setMessage(tr("Локальных терминов для импорта нет"));
			return;
		}
		setBusy(true);
		setMessage("");
		try {
			const result = await api<{ added: number; skipped: number }>(
				"/api/ai/knowledge",
				{ action: "import-legacy", expected: query.data.version, terms },
			);
			await client.invalidateQueries({ queryKey: ["ai-runtime", user?.id] });
			setMessage(
				tr(
					"Черновиков добавлено: {added}. Пропущено совпадений: {skipped}. Проверьте и опубликуйте нужные термины.",
					{ added: result.added, skipped: result.skipped },
				),
			);
		} catch (error) {
			setMessage((error as Error).message);
		} finally {
			setBusy(false);
		}
	};
	const generate = async (
		input: string,
		projectValue = project,
		languageValue = language,
		intentValue = intent,
	) => {
		const result = await api<{
			text: string;
			provider: string;
			model: string;
			metadata: {
				version?: number;
				appliedDraftIds?: string[];
				ruleIds?: string[];
				knowledgeIds?: string[];
				glossaryIds?: string[];
				projectIds?: string[];
			};
		}>("/api/ai/generate", {
			purpose: section === "tests" ? "test" : "playground",
			customerMessage: input,
			project: projectValue,
			language: languageValue,
			intent: intentValue,
			tone,
			preview,
			draftIds,
		});
		const guard = answerAssistantService.checkAnswer({
			answer: result.text,
			customerMessage: input,
			glossary: [],
			language: languageValue,
		});
		return { ...result, guard };
	};
	const run = async () => {
		setReviewed([]);
		setAnswer("");
		setDebug(undefined);
		setBusy(true);
		setMessage("");
		try {
			const result = await generate(request);
			setAnswer(result.text);
			setDebug({
				...result.metadata,
				provider: result.provider,
				model: result.model,
				policyGuard: result.guard,
			});
			setReviewed(preview ? (result.metadata.appliedDraftIds ?? []) : []);
			setReviewedVersion(result.metadata.version);
		} catch (error) {
			setMessage((error as Error).message);
		} finally {
			setBusy(false);
		}
	};
	const patch = (key: keyof Entry, value: unknown) => {
		setEntry((current) => ({ ...current, [key]: value }));
		setReviewed([]);
	};
	const choose = (value: Entry) => {
		setEntry(value);
		setProject(value.project);
		setLanguage(value.language || "ru");
		setIntent(value.intent || "general");
	};
	const guide = (
		<AIWorkflowGuide
			available={(Object.keys(sectionDescriptions) as AISection[]).filter(
				(id) => canAccessPage(user?.access, "/admin", id),
			)}
			onSection={onSection}
		/>
	);
	// Only the loader until the knowledge is in: the forms drawn under the
	// loader jumped up when it went away.
	if (query.isPending)
		return (
			<div className="space-y-4">
				{guide}
				<LoadingState message={tr("Загружаем знания и правила Помощника…")} />
			</div>
		);
	return (
		<div className="space-y-4">
			{guide}
			{query.error && (
				<ErrorState
					title={tr("Не удалось загрузить знания и правила Помощника.")}
					description={
						/[а-яё]/i.test(query.error.message)
							? query.error.message
							: undefined
					}
					onRetry={() => void query.refetch()}
					retrying={query.isFetching}
				/>
			)}
			{message && <output className="block text-sm">{message}</output>}
			{section === "feedback" ? (
				<FeedbackOverview
					feedback={query.data?.document.feedback ?? []}
					reviews={reviews.data?.reviews ?? []}
					projects={projects}
					kinds={(["knowledge", "rules", "tests"] as const).filter((kind) =>
						canAccessPage(user?.access, "/admin", kind),
					)}
					onCreate={(kind, feedback) => {
						setEntry({
							...blank(kind),
							title: feedback.reason,
							project: feedback.project,
							language: feedback.language,
						});
						onSection(kind);
					}}
				/>
			) : section === "playground" ? (
				<div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
					<div className="min-w-0 space-y-3">
						<label className="ui-field ">
							{tr("Сообщение")}
							<textarea
								value={request}
								maxLength={8000}
								onChange={(e) => setRequest(e.target.value)}
								className={`ui-input ${`${control} block min-h-36 w-full`}`}
							/>
						</label>
						<div className="grid gap-2 sm:grid-cols-2">
							<select
								aria-label={tr("Проект проверки")}
								className={`ui-input ${control} w-full min-w-0`}
								value={project}
								onChange={(e) => setProject(e.target.value)}
							>
								<option value="">{tr("Все проекты")}</option>
								{projects.map((p) => (
									<option key={p.id} value={p.id}>
										{p.name}
									</option>
								))}
							</select>
							<input
								aria-label={tr("Язык проверки")}
								className={`ui-input ${control} w-full min-w-0`}
								value={language === "auto" ? tr("Автоматически") : language}
								onChange={(e) =>
									setLanguage(
										e.target.value === tr("Автоматически")
											? "auto"
											: e.target.value,
									)
								}
							/>
							<input
								aria-label={tr("Тема проверки")}
								className={`ui-input ${control} w-full min-w-0`}
								value={intent === "general" ? tr("Общая тема") : intent}
								onChange={(e) =>
									setIntent(
										e.target.value === tr("Общая тема")
											? "general"
											: e.target.value,
									)
								}
							/>
							<select
								aria-label={tr("Тон")}
								className={`ui-input ${control} w-full min-w-0`}
								value={tone}
								onChange={(e) => setTone(e.target.value)}
							>
								{["neutral", "friendly", "formal", "concise"].map((t) => (
									<option key={t} value={t}>
										{
											{
												neutral: tr("Нейтральный"),
												friendly: tr("Дружелюбный"),
												formal: tr("Официальный"),
												concise: tr("Краткий"),
											}[t]
										}
									</option>
								))}
							</select>
							<select
								aria-label={tr("Режим проверки")}
								className={`ui-input ${control} w-full min-w-0`}
								value={preview ? "draft" : "production"}
								onChange={(e) => setPreview(e.target.value === "draft")}
							>
								<option value="production">
									{tr("Опубликованная версия")}
								</option>
								<option value="draft">{tr("Проверка черновиков")}</option>
							</select>
						</div>
						{preview && (
							<fieldset>
								<legend>{tr("Черновики для проверки")}</legend>
								{entries
									.filter((e) => e.status !== "archived" && e.kind !== "tests")
									.map((e) => (
										<label
											key={e.id}
											className="flex items-center gap-2 py-1 text-sm"
										>
											<input
												type="checkbox"
												checked={draftIds.includes(e.id)}
												onChange={(event) =>
													setDraftIds(
														event.target.checked
															? [...draftIds, e.id]
															: draftIds.filter((id) => id !== e.id),
													)
												}
											/>
											{e.title}
										</label>
									))}
							</fieldset>
						)}
						<button
							type="button"
							disabled={
								busy || !request.trim() || !can(user?.access, "ai.playground")
							}
							className={`${control} ui-button`}
							onClick={() => void run()}
						>
							{busy ? tr("Проверка…") : tr("Подготовить ответ")}
						</button>
					</div>
					<div className="min-w-0 break-words">
						<h3 className="mb-2 text-sm font-semibold">{tr("Ответ")}</h3>
						{answer ? (
							<p className="my-3 whitespace-pre-wrap">{answer}</p>
						) : (
							<EmptyState
								title={tr("Ответ появится здесь")}
								description={tr(
									"Введите сообщение слева и нажмите «Подготовить ответ». Ниже будут видны использованные источники.",
								)}
							/>
						)}
						{debug && (
							<section className="rounded-xl border border-border bg-surface p-4 space-y-2">
								<h3 className="text-sm font-semibold">
									{tr("Использованные источники · версия")} {debug.version}
								</h3>
								{(
									[
										"projectIds",
										"ruleIds",
										"knowledgeIds",
										"glossaryIds",
									] as const
								).map((key) => (
									<div key={key} className="text-sm">
										<span className="text-muted">
											{key === "projectIds"
												? tr("Инструкции")
												: key === "ruleIds"
													? tr("Правила")
													: key === "knowledgeIds"
														? tr("Знания")
														: tr("Термины")}
											:{" "}
										</span>
										{debug[key]?.length
											? debug[key]
													?.map(
														(id) =>
															entries.find((item) => item.id === id)?.title ??
															id,
													)
													.join(", ")
											: tr("Нет")}
									</div>
								))}
								{preview &&
									draftIds.some(
										(id) => !debug.appliedDraftIds?.includes(id),
									) && (
										<p className="text-xs text-amber-400">
											{tr(
												"Некоторые выбранные черновики не применились. Проверьте проект, язык, тему, включение и соответствие вопросу.",
											)}
										</p>
									)}
								{Boolean(debug.omittedKnowledgeIds?.length) && (
									<p className="text-xs text-amber-400">
										{tr(
											"Часть знаний не вошла в лимит контекста. Сократите материалы или уточните их область действия.",
										)}
									</p>
								)}
							</section>
						)}
						{debug && (
							<details>
								<summary>{tr("Подробности проверки ответа")}</summary>
								<pre className="overflow-auto whitespace-pre-wrap text-xs">
									{JSON.stringify(debug, null, 2)}
								</pre>
							</details>
						)}
						{reviewed.length > 0 && (
							<button
								type="button"
								className={`${control} ui-button`}
								onClick={() => onSection(entry.kind as AISection)}
							>
								{tr("Вернуться к публикации")}
							</button>
						)}
					</div>
				</div>
			) : (
				<>
					{section === "projects" && (
						<p className="text-sm text-muted">
							{tr(
								"Инструкции без выбранного проекта действуют глобально. Инструкции проекта дополняют их. Сохраните черновик и проверьте его в проверке ответа перед публикацией.",
							)}
						</p>
					)}
					{section === "glossary" && editable && (
						<div className="flex flex-wrap items-center gap-2">
							<p className="text-sm text-muted">
								{tr("Термины становятся общими после проверки и публикации.")}
							</p>
							<button
								type="button"
								className="ui-button"
								disabled={busy || !query.data}
								onClick={() => void importLegacyGlossary()}
							>
								{tr("Импортировать локальные термины в черновики")}
							</button>
						</div>
					)}
					<div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
						<div className="min-w-0 space-y-2">
							<input
								aria-label={tr("Поиск AI")}
								className={`ui-input ${`${control} w-full`}`}
								placeholder={tr("Поиск")}
								value={search}
								onChange={(e) => setSearch(e.target.value)}
							/>
							<button
								type="button"
								className={`${control} w-full`}
								onClick={() => setEntry(blank(section))}
							>
								{section === "tests"
									? tr("Создать тест")
									: tr("Создать черновик")}
							</button>
							{!query.isPending && !query.error && !visibleEntries.length && (
								<EmptyState
									title={
										search
											? tr("Ничего не найдено")
											: tr("В этом разделе пока нет записей")
									}
									description={
										search
											? tr("Попробуйте другое название или фразу.")
											: tr("Записи появятся здесь после сохранения.")
									}
								/>
							)}
							{visibleEntries.map((e) => (
								<button
									type="button"
									key={e.id}
									className={`${control} block w-full text-left`}
									aria-pressed={entry.id === e.id}
									onClick={() => choose(e)}
								>
									{e.title}
									<small className="block text-muted">
										{{
											draft: tr("Черновик"),
											published: tr("Опубликовано"),
											archived: tr("В архиве"),
										}[e.status] || tr("Сохранено")}
										{e.status === "draft" && e.published
											? tr(" · предыдущая версия опубликована")
											: ""}
									</small>
								</button>
							))}
						</div>
						<form
							className="min-w-0 space-y-3"
							onSubmit={(e) => {
								e.preventDefault();
								void save("save");
							}}
						>
							<label className="ui-field ">
								{tr("Название / термин")}
								<input
									required
									className={`ui-input ${`${control} block w-full`}`}
									value={entry.title}
									onChange={(e) => patch("title", e.target.value)}
								/>
							</label>
							<label className="ui-field ">
								{section === "tests"
									? tr("Тестовый запрос (без данных клиентов)")
									: section === "glossary"
										? tr("Предпочтительный перевод")
										: tr("Содержание / инструкции")}
								<textarea
									required
									maxLength={8000}
									className={`ui-input ${`${control} block min-h-36 w-full`}`}
									value={entry.content}
									onChange={(e) => patch("content", e.target.value)}
								/>
							</label>
							<div className="grid gap-2 sm:grid-cols-2">
								<label className="ui-field">
									{tr("Проект")}
									<select
										className={`ui-input ${`${control} block w-full`}`}
										value={entry.project}
										onChange={(e) => patch("project", e.target.value)}
									>
										<option value="">{tr("Все проекты")}</option>
										{projects.map((p) => (
											<option key={p.id} value={p.id}>
												{p.name}
											</option>
										))}
									</select>
								</label>
								{(
									[
										["language", tr("Язык")],
										["intent", tr("Тема")],
										["category", tr("Категория / контекст")],
									] as const
								).map(([key, label]) => (
									<label className="ui-field" key={key}>
										{label}
										<input
											className={`ui-input ${`${control} block w-full`}`}
											placeholder={
												key === "language"
													? tr("Например: ru, en, de · пусто — любой")
													: undefined
											}
											value={
												key === "intent" && entry[key] === "general"
													? tr("Общая тема")
													: entry[key]
											}
											onChange={(e) =>
												patch(
													key,
													key === "intent" &&
														e.target.value === tr("Общая тема")
														? "general"
														: e.target.value,
												)
											}
										/>
									</label>
								))}
								<label className="ui-field">
									{tr("Приоритет")}
									<input
										type="number"
										min={0}
										max={100}
										className={`ui-input ${`${control} block w-full`}`}
										value={entry.priority}
										onChange={(e) => patch("priority", Number(e.target.value))}
									/>
								</label>
								<label className="inline-flex items-center gap-2 self-end pb-2 text-sm">
									<input
										type="checkbox"
										checked={entry.enabled}
										onChange={(e) => patch("enabled", e.target.checked)}
									/>
									{tr("Включено")}
								</label>
							</div>
							{section === "tests" && (
								<>
									{(
										[
											["required", tr("Обязательные понятия")],
											["forbidden", tr("Запрещённые понятия")],
										] as const
									).map(([key, label]) => (
										<label key={key} className="ui-field ">
											{label} {tr("· по одному на строку")}
											<textarea
												className={`ui-input ${`${control} block w-full`}`}
												value={entry[key].join("\n")}
												onChange={(e) => patch(key, e.target.value.split("\n"))}
											/>
										</label>
									))}
									<label className="ui-field ">
										{tr("Эталонный ответ")}
										<textarea
											className={`ui-input ${`${control} block w-full`}`}
											value={entry.reference}
											onChange={(e) => patch("reference", e.target.value)}
										/>
									</label>
								</>
							)}
							{section === "rules" && (
								<fieldset>
									<legend>{tr("Связанные знания")}</legend>
									{entries
										.filter((e) => e.kind === "knowledge")
										.map((e) => (
											<label
												className="flex items-center gap-2 py-1 text-sm"
												key={e.id}
											>
												<input
													type="checkbox"
													checked={entry.related.includes(e.id)}
													onChange={(event) =>
														patch(
															"related",
															event.target.checked
																? [...entry.related, e.id]
																: entry.related.filter((id) => id !== e.id),
														)
													}
												/>
												{e.title}
											</label>
										))}
								</fieldset>
							)}
							{entry.author && (
								<p className="text-xs text-muted">
									{tr("Автор:")} {entry.author} · {entry.updatedAt}
								</p>
							)}
							<div className="ui-actions items-center flex flex-wrap gap-2">
								<button
									disabled={busy || !query.data || !editable}
									type="submit"
									className={`${control} ui-button`}
								>
									{entry.kind === "tests"
										? tr("Сохранить тест")
										: tr("Сохранить черновик")}
								</button>
								{entry.id && (
									<>
										<button
											type="button"
											className={`${control} ui-button`}
											disabled={!can(user?.access, "ai.playground")}
											onClick={() => {
												if (!can(user?.access, "ai.playground")) return;
												setPreview(true);
												setDraftIds([entry.id]);
												setRequest(entry.kind === "tests" ? entry.content : "");
												onSection("playground");
											}}
										>
											{can(user?.access, "ai.playground")
												? tr("Проверить черновик")
												: tr("Нет доступа к проверке ответа")}
										</button>
										{entry.kind !== "tests" &&
											can(user?.access, "ai.publish") && (
												<>
													<button
														type="button"
														disabled={
															busy ||
															!reviewed.includes(entry.id) ||
															reviewedVersion !== query.data?.version
														}
														title={tr(
															"Сначала проверьте сохранённый черновик в проверке ответа",
														)}
														className={`${control} ui-button`}
														onClick={async () => {
															if (
																await confirmAction({
																	title: tr(
																		"Опубликовать сохранённый черновик для саппорта?",
																	),
																	description: tr(
																		"Несохранённые изменения не публикуются.",
																	),
																	confirmLabel: tr("Опубликовать"),
																})
															)
																void save("publish");
														}}
													>
														{tr("Опубликовать")}
													</button>
													<button
														type="button"
														disabled={busy}
														className={`${control} ui-button`}
														onClick={() => void save("archive")}
													>
														{tr("Архивировать")}
													</button>
												</>
											)}
										{!entry.published && (
											<button
												type="button"
												disabled={busy}
												className={`${control} ui-button`}
												onClick={() => void save("delete")}
											>
												{tr("Удалить черновик")}
											</button>
										)}
									</>
								)}
							</div>
						</form>
					</div>
					{section === "tests" && query.data && (
						<RegressionPanel
							entries={entries}
							version={query.data.version}
							canPreview={can(user?.access, "ai.playground")}
						/>
					)}
				</>
			)}
		</div>
	);
}
