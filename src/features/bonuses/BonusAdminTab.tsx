import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Power, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
	Button,
	confirmAction,
	EmptyState,
	ErrorState,
	Input,
	LoadingState,
	Tabs,
	Textarea,
} from "@/components/ui";
import {
	type BonusCheckIssue,
	type BonusCheckProblem,
	getBonusAdminSettings,
	getBonusChecks,
	purgeExpiredBonuses,
	restoreBonusRules,
	saveBonusRules,
	setBonusBotEnabled,
} from "@/services/bonus-catalog.service";
import { localeTag, t } from "@/shared/i18n";
import { BonusHistoryList } from "./BonusCatalogHistory";

type AdminView = "bot" | "checks" | "rules" | "log";
const settingsKey = ["bonus-catalog", "admin", "settings"];
const panel = "rounded-xl border border-border bg-surface p-4";

const formatTime = (value: string) =>
	new Intl.DateTimeFormat(localeTag(), {
		dateStyle: "short",
		timeStyle: "short",
	}).format(new Date(value));

function BotSettings() {
	const client = useQueryClient();
	const query = useQuery({
		queryKey: settingsKey,
		queryFn: ({ signal }) => getBonusAdminSettings(signal),
	});
	const toggle = useMutation({
		mutationFn: (enabled: boolean) => setBonusBotEnabled(enabled),
		meta: { actionFeedback: { success: t("Настройка бота сохранена") } },
		onSuccess: () => void client.invalidateQueries({ queryKey: settingsKey }),
	});
	if (query.isPending)
		return <LoadingState message={t("Загружаю настройки…")} />;
	if (query.isError)
		return (
			<ErrorState
				title={t("Не удалось загрузить настройки бота")}
				description={query.error.message}
				onRetry={() => void query.refetch()}
			/>
		);
	const { settings } = query.data;
	const enabled = settings.bot_enabled;
	return (
		<div className="grid max-w-2xl gap-4">
			<div className={`${panel} flex flex-wrap items-center gap-4`}>
				<div className="min-w-0 flex-1">
					<p className="font-medium">
						{t("Бот в Slack:")}{" "}
						<span className={enabled ? "text-success" : "text-danger"}>
							{enabled ? t("включён") : t("выключен")}
						</span>
					</p>
					<p className="mt-1 text-xs text-muted">
						{t(
							"Пока бот выключен, сообщения в канале не разбираются, и после включения бот к ним не возвращается.",
						)}
					</p>
					{settings.updated_by_name && settings.updated_at && (
						<p className="mt-1 text-xs text-muted">
							{t("Изменил: {name}, {time}", {
								name: settings.updated_by_name,
								time: formatTime(settings.updated_at),
							})}
						</p>
					)}
				</div>
				<Button
					variant={enabled ? "secondary" : "primary"}
					disabled={toggle.isPending}
					onClick={async () => {
						if (
							!enabled ||
							(await confirmAction({
								title: t("Выключить бота в Slack?"),
								description: t(
									"Новые #бонус в канале не попадут в справочник, пока бот выключен.",
								),
								confirmLabel: t("Выключить бота"),
							}))
						)
							toggle.mutate(!enabled);
					}}
				>
					<Power size={16} aria-hidden="true" />
					{enabled ? t("Выключить бота") : t("Включить бота")}
				</Button>
			</div>
			<div className={`${panel} text-sm`}>
				<p className="mb-1 font-medium">{t("Как работает бот")}</p>
				<p className="text-xs leading-relaxed text-muted">
					{t(
						"Раз в минуту бот читает канал бонусов в Slack и сразу записывает бонусы в справочник. Команды: #бонус (текст анонса или ссылка на Google-таблицу), #статс, #отмена (убрать в архив свою последнюю пачку), #диагностика. Включение и выключение действует в течение минуты.",
					)}
				</p>
			</div>
		</div>
	);
}

function problemLabel(problem: BonusCheckProblem, project: string) {
	switch (problem) {
		case "unknown_project":
			return t("Неизвестный код проекта «{code}»", { code: project });
		case "archived_project":
			return t("Проект в архиве");
		case "no_dates":
			return t("Нет даты начала или окончания");
		case "no_wager":
			return t("Депозитный бонус без вейджера");
		case "fs_no_wager":
			return t("Есть фриспины, но нет вейджера");
		case "pct_no_min_deposit":
			return t("Есть бонус (%), но нет мин. депозита");
	}
}

function BonusChecks({ onOpen }: { onOpen: (issue: BonusCheckIssue) => void }) {
	const client = useQueryClient();
	const query = useQuery({
		queryKey: ["bonus-catalog", "admin", "checks"],
		queryFn: ({ signal }) => getBonusChecks(signal),
	});
	const purge = useMutation({
		mutationFn: purgeExpiredBonuses,
		meta: { actionFeedback: { success: t("Старые бонусы удалены") } },
		onSuccess: () =>
			void client.invalidateQueries({ queryKey: ["bonus-catalog"] }),
	});
	if (query.isPending) return <LoadingState message={t("Проверяю бонусы…")} />;
	if (query.isError)
		return (
			<ErrorState
				title={t("Не удалось проверить бонусы")}
				description={query.error.message}
				onRetry={() => void query.refetch()}
			/>
		);
	const { issues, old } = query.data;
	return (
		<div className="grid gap-6">
			<section className="grid gap-2">
				<h3 className="text-sm font-semibold">
					{t("Неполные и подозрительные бонусы")}{" "}
					<span className="font-normal text-muted">({issues.length})</span>
				</h3>
				<p className="text-xs text-muted">
					{t(
						"Проверяются действующие и будущие бонусы. Нажмите на строку, чтобы открыть бонус в справочнике.",
					)}
				</p>
				{issues.length ? (
					<ul className="overflow-hidden rounded-xl border border-border">
						{issues.map((issue, index) => (
							<li
								key={`${issue.id}-${issue.problem}`}
								className={index ? "border-t border-border" : undefined}
							>
								<button
									type="button"
									className="flex w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 py-2.5 text-left text-sm hover:bg-surface-elevated"
									onClick={() => onOpen(issue)}
								>
									<span className="min-w-0">
										<span className="font-medium">{issue.name}</span>{" "}
										<span className="text-muted">· {issue.project}</span>
									</span>
									<span className="text-xs text-warning">
										{problemLabel(issue.problem, issue.project)}
									</span>
								</button>
							</li>
						))}
					</ul>
				) : (
					<EmptyState title={t("Замечаний нет")} />
				)}
			</section>
			<section className="grid gap-2">
				<h3 className="text-sm font-semibold">
					{t("Закончились больше 30 дней назад")}{" "}
					<span className="font-normal text-muted">({old})</span>
				</h3>
				<div
					className={`${panel} flex flex-wrap items-center justify-between gap-3 text-sm`}
				>
					{old ? (
						<>
							<span>
								{t(
									"Их можно удалить: в работе они не нужны. Удаление записывается в журнал, оттуда бонус можно вернуть.",
								)}
							</span>
							<Button
								variant="danger-quiet"
								disabled={purge.isPending}
								onClick={async () => {
									if (
										await confirmAction({
											title: t("Удалить {count} старых бонусов?", {
												count: old,
											}),
											description: t(
												"Бонусы, которые закончились больше 30 дней назад и не в архиве.",
											),
											confirmLabel: t("Удалить старые"),
											danger: true,
										})
									)
										purge.mutate();
								}}
							>
								<Trash2 size={14} aria-hidden="true" />
								{t("Удалить старые")}
							</Button>
						</>
					) : (
						<span className="text-muted">{t("Таких нет")}</span>
					)}
				</div>
			</section>
		</div>
	);
}

function ClaudeRules() {
	const client = useQueryClient();
	const query = useQuery({
		queryKey: settingsKey,
		queryFn: ({ signal }) => getBonusAdminSettings(signal),
	});
	const current = query.data?.rules[0];
	const [text, setText] = useState("");
	const [note, setNote] = useState("");
	const [open, setOpen] = useState<number | null>(null);
	useEffect(() => setText(current?.rules ?? ""), [current?.rules]);
	const refresh = () => {
		setNote("");
		void client.invalidateQueries({ queryKey: settingsKey });
	};
	const save = useMutation({
		mutationFn: () => saveBonusRules(text, note),
		meta: { actionFeedback: { success: t("Новая версия правил сохранена") } },
		onSuccess: refresh,
	});
	const restore = useMutation({
		mutationFn: (id: number) => restoreBonusRules(id),
		meta: { actionFeedback: { success: t("Версия правил возвращена") } },
		onSuccess: refresh,
	});
	if (query.isPending) return <LoadingState message={t("Загружаю правила…")} />;
	if (query.isError)
		return (
			<ErrorState
				title={t("Не удалось загрузить правила")}
				description={query.error.message}
				onRetry={() => void query.refetch()}
			/>
		);
	const versions = query.data.rules;
	const dirty = text.trim() !== (current?.rules ?? "");
	return (
		<div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
			<div className="grid content-start gap-3">
				<p className="max-w-3xl text-sm text-muted">
					{t(
						"Дополнительные правила, по которым Claude разбирает анонсы в Slack и в окне «Из текста». Пишите обычными словами, одно правило на строку. Каждое сохранение становится новой версией.",
					)}
				</p>
				<p className="rounded-lg border border-border bg-surface-elevated p-3 text-xs text-muted">
					{t(
						"Примеры: «Если в анонсе есть VIP или вип-промо, ставь отметку VIP». «Если указаны Non VIP и VIP, это два отдельных бонуса».",
					)}
				</p>
				{!versions.length && query.data.env_rules && (
					<p className="text-xs text-muted">
						{t(
							"Сейчас действуют правила из настроек Vercel. Первая сохранённая версия их заменит.",
						)}
					</p>
				)}
				<Textarea
					aria-label={t("Правила для Claude")}
					className="h-72 w-full text-sm leading-relaxed"
					maxLength={6000}
					placeholder={t("Правил пока нет. Добавьте первое…")}
					value={text}
					onChange={(event) => setText(event.target.value)}
				/>
				<div className="flex flex-wrap items-center gap-2">
					<Input
						aria-label={t("Что изменили")}
						placeholder={t("Что изменили (по желанию)")}
						className="min-w-0 max-w-sm flex-1"
						maxLength={200}
						value={note}
						onChange={(event) => setNote(event.target.value)}
					/>
					<Button
						disabled={!dirty || save.isPending}
						onClick={() => save.mutate()}
					>
						{save.isPending ? t("Сохраняю…") : t("Сохранить новую версию")}
					</Button>
					{dirty && (
						<Button
							variant="ghost"
							onClick={() => setText(current?.rules ?? "")}
						>
							{t("Сбросить")}
						</Button>
					)}
				</div>
			</div>
			<section className="grid content-start gap-2">
				<h3 className="text-sm font-semibold">{t("История версий")}</h3>
				{!versions.length && (
					<p className="text-xs text-muted">{t("Версий пока нет.")}</p>
				)}
				{versions.map((version, index) => (
					<div key={version.id} className={`${panel} grid gap-1 p-3 text-xs`}>
						<p className="flex flex-wrap gap-x-2">
							<span className="font-semibold">
								{index === 0
									? t("Текущая")
									: t("Версия {n}", { n: versions.length - index })}
							</span>
							<span className="text-muted">{formatTime(version.at)}</span>
						</p>
						<p className="text-muted">
							{version.actor_name}
							{version.note ? ` · ${version.note}` : ""}
						</p>
						<div className="flex gap-2">
							<Button
								size="small"
								variant="ghost"
								aria-expanded={open === version.id}
								onClick={() => setOpen(open === version.id ? null : version.id)}
							>
								{open === version.id ? t("Скрыть") : t("Показать")}
							</Button>
							{index > 0 && (
								<Button
									size="small"
									variant="ghost"
									disabled={restore.isPending}
									onClick={async () => {
										if (
											await confirmAction({
												title: t("Вернуть эту версию правил?"),
												description: t(
													"Она станет текущей, остальные версии сохранятся.",
												),
												confirmLabel: t("Вернуть версию"),
											})
										)
											restore.mutate(version.id);
									}}
								>
									<RotateCcw size={14} aria-hidden="true" />
									{t("Вернуть")}
								</Button>
							)}
						</div>
						{open === version.id && (
							<pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-surface-elevated p-2 font-sans">
								{version.rules || t("(пусто)")}
							</pre>
						)}
					</div>
				))}
			</section>
		</div>
	);
}

/** BonusHub's admin: bot switch, bonus check, Claude rules and the change log with rollback. */
export function BonusAdminTab({
	onOpenBonus,
}: {
	onOpenBonus: (issue: BonusCheckIssue) => void;
}) {
	const [view, setView] = useState<AdminView>("bot");
	return (
		<div className="grid gap-4">
			<Tabs
				className="bonus-catalog-tabs"
				ariaLabel={t("Раздел админки")}
				value={view}
				onValueChange={(value) => setView(value as AdminView)}
				items={[
					{ value: "bot", label: t("Бот") },
					{ value: "checks", label: t("Проверка бонусов") },
					{ value: "rules", label: t("Правила для Claude") },
					{ value: "log", label: t("Журнал изменений") },
				]}
			/>
			{view === "bot" && <BotSettings />}
			{view === "checks" && <BonusChecks onOpen={onOpenBonus} />}
			{view === "rules" && <ClaudeRules />}
			{view === "log" && <BonusHistoryList canWrite />}
		</div>
	);
}
