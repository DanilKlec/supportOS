import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Archive,
	ArchiveRestore,
	BookOpen,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	Copy,
	History,
	Pencil,
	Plus,
	RefreshCw,
	Search,
	Trash2,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import {
	Badge,
	Button,
	confirmAction,
	EmptyState,
	ErrorState,
	Field,
	Input,
	LoadingState,
	Panel,
	Select,
	Tabs,
} from "@/components/ui";
import {
	type BonusCatalogPageData,
	type BonusCatalogRecord,
	type BonusCatalogStatus,
	type BonusCatalogView,
	type BonusDirection,
	type BonusSection,
	deleteBonus,
	getBonusCatalog,
	purgeBonusArchive,
	setBonusArchived,
} from "@/services/bonus-catalog.service";
import { showActionToast } from "@/shared/errors/error-toasts";
import { localeTag, t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { can } from "../../../shared/access.js";
import { BonusCatalogForm, type BonusFormMode } from "./BonusCatalogForm";
import { BonusCatalogHistory } from "./BonusCatalogHistory";
import { BonusDialog } from "./BonusDialog";
import { conditionFields } from "./bonus-catalog-fields";
import "./bonus-catalog.css";

const limit = 30;
const statusClasses: Record<BonusCatalogStatus, string> = {
	active: "text-success",
	upcoming: "text-accent",
	expired: "text-muted",
	archived: "text-muted",
};

function statusLabel(status: BonusCatalogStatus) {
	switch (status) {
		case "active":
			return t("Действует");
		case "upcoming":
			return t("Предстоит");
		case "expired":
			return t("Завершён");
		case "archived":
			return t("В архиве");
	}
}

function sourceLabel(source: BonusCatalogRecord["source"]) {
	if (source === "manual") return t("Добавлен вручную");
	if (source === "import") return t("Перенесён из BonusHub");
	return t("Добавлен Slack-ботом");
}

function displayDate(value: string) {
	const date = new Date(`${value}T00:00:00Z`);
	return Number.isNaN(date.getTime())
		? value
		: new Intl.DateTimeFormat(localeTag(), {
				dateStyle: "medium",
				timeZone: "UTC",
			}).format(date);
}

function displayPeriod(start: string | null, end: string | null) {
	if (start && end) return `${displayDate(start)} – ${displayDate(end)}`;
	if (start) return t("С {date}", { date: displayDate(start) });
	if (end) return t("До {date}", { date: displayDate(end) });
	return t("Бессрочно");
}

function daysLeft(record: BonusCatalogRecord) {
	if (record.status !== "active" || !record.date_end) return null;
	const today = new Date().toISOString().slice(0, 10);
	const days = Math.round(
		(Date.parse(record.date_end) - Date.parse(today)) / 86_400_000,
	);
	return days <= 3 ? days : null;
}

function BonusRow({
	record,
	canWrite,
	onEdit,
	onDuplicate,
	onHistory,
	onChanged,
}: {
	record: BonusCatalogRecord;
	canWrite: boolean;
	onEdit: () => void;
	onDuplicate: () => void;
	onHistory: () => void;
	onChanged: () => void;
}) {
	const labels = conditionFields();
	const fields = (Object.keys(labels) as (keyof typeof labels)[]).flatMap(
		(key) =>
			record.fields[key]?.trim()
				? [
						{
							key,
							label: labels[key],
							value: record.fields[key] ?? "",
							detail: record.details?.[key],
						},
					]
				: [],
	);
	if (record.segment.trim())
		fields.unshift({
			key: "segment" as never,
			label: t("Сегмент"),
			value: record.segment,
			detail: record.details?.segment,
		});
	const archived = record.status === "archived";
	const archive = useMutation({
		mutationFn: () => setBonusArchived(record.id, !archived),
		meta: {
			actionFeedback: {
				success: archived
					? t("Бонус возвращён из архива")
					: t("Бонус в архиве"),
			},
		},
		onSuccess: onChanged,
	});
	const remove = useMutation({
		mutationFn: () => deleteBonus(record.id),
		meta: { actionFeedback: { success: t("Бонус удалён") } },
		onSuccess: onChanged,
	});
	const left = daysLeft(record);
	const author = record.updated_by_name || record.created_by_name;
	return (
		<li className="min-w-0 border-t border-border first:border-t-0">
			<details className="group">
				<summary className="grid min-w-0 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-lg px-4 py-3 text-sm outline-offset-[-2px] hover:bg-surface-elevated focus-visible:outline-2 focus-visible:outline-accent sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.2fr)_7.5rem] [&::-webkit-details-marker]:hidden">
					<span className="min-w-0 break-words">
						<span className="block font-medium text-foreground">
							{record.name}
						</span>
						<span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
							{record.project}
							{record.is_vip && <Badge className="py-0 text-accent">VIP</Badge>}
							{record.is_nodep && <Badge className="py-0">{t("Бездеп")}</Badge>}
						</span>
					</span>
					<span className="col-start-1 row-start-2 min-w-0 break-words text-muted sm:col-start-2 sm:row-start-1">
						{record.bonus_type || t("Тип не указан")}
					</span>
					<span className="col-start-1 row-start-3 text-xs text-muted sm:col-start-3 sm:row-start-1">
						{displayPeriod(record.date_start, record.date_end)}
						{left !== null && (
							<span className="ml-1 text-amber-400">
								{left === 0
									? t("· последний день")
									: t("· ещё {days} дн.", { days: left })}
							</span>
						)}
					</span>
					<span className="col-start-2 row-start-1 flex items-center justify-end gap-2 sm:col-start-4">
						<Badge className={statusClasses[record.status]}>
							{statusLabel(record.status)}
						</Badge>
						<ChevronDown
							size={14}
							aria-hidden="true"
							className="shrink-0 text-muted transition-transform group-open:rotate-180"
						/>
					</span>
				</summary>
				<div className="mx-4 mb-3 grid gap-3 rounded-lg bg-background px-4 py-3">
					{fields.length ? (
						<dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3 text-sm">
							{fields.map(({ label, value, detail }) => (
								<div key={label} className="min-w-0">
									<dt className="text-xs text-muted">{label}</dt>
									<dd className="mt-1 whitespace-pre-wrap break-words text-foreground">
										{value}
									</dd>
									{detail && detail !== value && (
										<dd className="mt-1 whitespace-pre-wrap break-words text-xs text-muted">
											{detail}
										</dd>
									)}
								</div>
							))}
						</dl>
					) : (
						<p className="text-sm text-muted">
							{t("Дополнительные условия не указаны.")}
						</p>
					)}
					<div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
						<span className="mr-auto text-xs text-muted">
							{sourceLabel(record.source)}
							{author ? ` · ${author}` : ""}
						</span>
						<Button variant="ghost" size="small" onClick={onHistory}>
							<History size={14} aria-hidden="true" />
							{t("История")}
						</Button>
						{canWrite && (
							<>
								<Button variant="ghost" size="small" onClick={onDuplicate}>
									<Copy size={14} aria-hidden="true" />
									{t("Дублировать")}
								</Button>
								<Button variant="secondary" size="small" onClick={onEdit}>
									<Pencil size={14} aria-hidden="true" />
									{t("Изменить")}
								</Button>
								<Button
									variant="secondary"
									size="small"
									disabled={archive.isPending}
									onClick={() => archive.mutate()}
								>
									{archived ? (
										<ArchiveRestore size={14} aria-hidden="true" />
									) : (
										<Archive size={14} aria-hidden="true" />
									)}
									{archived ? t("Вернуть из архива") : t("В архив")}
								</Button>
								<Button
									variant="danger-quiet"
									size="small"
									disabled={remove.isPending}
									onClick={async () => {
										if (
											await confirmAction({
												title: t("Удалить бонус «{name}»?", {
													name: record.name,
												}),
												description: t(
													"Запись пропадёт из справочника. В журнале останется её последняя версия.",
												),
												confirmLabel: t("Удалить бонус"),
												danger: true,
											})
										)
											remove.mutate();
									}}
								>
									<Trash2 size={14} aria-hidden="true" />
									{t("Удалить")}
								</Button>
							</>
						)}
					</div>
				</div>
			</details>
		</li>
	);
}

function PurgeArchiveDialog({
	onClose,
	onDone,
}: {
	onClose: () => void;
	onDone: () => void;
}) {
	const [before, setBefore] = useState(() => {
		const date = new Date();
		date.setUTCMonth(date.getUTCMonth() - 3);
		return date.toISOString().slice(0, 10);
	});
	const purge = useMutation({
		mutationFn: () => purgeBonusArchive(before),
		meta: { actionFeedback: false },
		onSuccess: ({ deleted }) => {
			onDone();
			onClose();
			showActionToast(t("Удалено из архива: {count}", { count: deleted }));
		},
	});
	return (
		<BonusDialog
			title={t("Очистить архив")}
			onClose={onClose}
			footer={
				<>
					<Button variant="secondary" onClick={onClose}>
						{t("Отмена")}
					</Button>
					<Button
						variant="danger"
						disabled={!before || purge.isPending}
						onClick={() => purge.mutate()}
					>
						{t("Удалить старые бонусы")}
					</Button>
				</>
			}
		>
			<div className="grid gap-3 text-sm">
				<p className="text-muted">
					{t(
						"Удалятся бонусы, которые закончились или попали в архив раньше выбранной даты. В журнале останутся их последние версии.",
					)}
				</p>
				<Field label={t("Удалить всё, что раньше")}>
					<Input
						type="date"
						value={before}
						onChange={(event) => setBefore(event.target.value)}
					/>
				</Field>
			</div>
		</BonusDialog>
	);
}

export function BonusCatalogPage() {
	const user = useAuthStore((state) => state.session?.user);
	const client = useQueryClient();
	const [draft, setDraft] = useState("");
	const [search, setSearch] = useState("");
	const [project, setProject] = useState("");
	const [type, setType] = useState("");
	const [status, setStatus] = useState<BonusCatalogView>("");
	const [direction, setDirection] = useState<BonusDirection>("");
	const [section, setSection] = useState<BonusSection>("");
	const [sort, setSort] = useState<"" | "oldest">("");
	const [page, setPage] = useState(0);
	const [form, setForm] = useState<BonusFormMode | null>(null);
	const [history, setHistory] = useState<{
		bonus?: string;
		title?: string;
	} | null>(null);
	const [purging, setPurging] = useState(false);
	const permitted = can(user?.access, "bonuses.read");
	const canWrite = can(user?.access, "bonuses.write");
	const archiveView = status === "archive";
	const query = useQuery({
		queryKey: [
			"bonus-catalog",
			user?.id,
			project,
			type,
			status,
			search,
			direction,
			section,
			archiveView ? sort : "",
			page,
		],
		queryFn: ({ signal }) =>
			getBonusCatalog(
				{
					project,
					type,
					status,
					search,
					direction,
					section,
					sort: archiveView ? sort : "",
					limit,
					offset: page * limit,
				},
				signal,
			),
		enabled: Boolean(user?.id) && permitted,
		staleTime: 30_000,
		refetchOnWindowFocus: true,
		placeholderData: (previous) => previous,
	});
	const facets = client.getQueryData<BonusCatalogPageData>([
		"bonus-catalog",
		user?.id,
		"",
		"",
		"",
		"",
		"",
		"",
		"",
		0,
	]);
	const refresh = () =>
		void client.invalidateQueries({ queryKey: ["bonus-catalog"] });
	const reset =
		<T,>(setter: (value: T) => void) =>
		(value: T) => {
			setter(value);
			setPage(0);
		};
	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setPage(0);
		setSearch(draft.trim());
	};
	const clearFilters = () => {
		setDraft("");
		setSearch("");
		setProject("");
		setType("");
		setStatus("");
		setDirection("");
		setSection("");
		setPage(0);
	};
	const filtered = Boolean(
		search || project || type || status || direction || section,
	);
	const projects =
		query.data?.projects ?? facets?.projects ?? (project ? [project] : []);
	const types = query.data?.types ?? facets?.types ?? (type ? [type] : []);
	const counts = query.data?.counts;
	const withCount = (label: string, count?: number) =>
		count === undefined ? label : `${label} · ${count}`;
	const label = "grid min-w-0 gap-1.5 text-xs font-medium text-muted";
	return (
		<div className="min-h-0 overflow-y-auto">
			<section
				aria-labelledby="bonus-catalog-title"
				className="mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-5 px-4 py-6 md:px-6 md:py-8"
			>
				<header className="flex flex-wrap items-start gap-3">
					<span className="grid size-11 shrink-0 place-items-center rounded-xl border border-border bg-surface-elevated text-accent">
						<BookOpen size={20} aria-hidden="true" />
					</span>
					<div className="min-w-0 flex-1">
						<h1
							id="bonus-catalog-title"
							className="text-xl font-semibold text-foreground"
						>
							{t("Справочник бонусов")}
						</h1>
						<p className="mt-1 text-sm text-muted">
							{t(
								"Условия по проектам. Записи добавляет Slack-бот или сотрудники.",
							)}
						</p>
					</div>
					{permitted && (
						<div className="flex basis-full gap-2 sm:basis-auto sm:shrink-0">
							<Button
								variant="secondary"
								aria-label={t("Журнал изменений")}
								title={t("Журнал изменений")}
								onClick={() => setHistory({})}
							>
								<History size={16} aria-hidden="true" />
							</Button>
							<Button
								variant="secondary"
								aria-label={t("Обновить справочник бонусов")}
								title={t("Обновить справочник бонусов")}
								disabled={query.isFetching}
								onClick={() => void query.refetch()}
							>
								<RefreshCw size={16} aria-hidden="true" />
							</Button>
							{canWrite && (
								<Button
									variant="primary"
									className="ml-auto sm:ml-0"
									onClick={() => setForm({ kind: "create" })}
								>
									<Plus size={16} aria-hidden="true" />
									{t("Добавить бонус")}
								</Button>
							)}
						</div>
					)}
				</header>
				{!permitted ? (
					<ErrorState
						title={t("Нет доступа к справочнику бонусов")}
						description=""
					/>
				) : (
					<>
						<div className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:[&>*+*]:border-l sm:[&>*+*]:border-border sm:[&>*+*]:pl-3">
							<Tabs
								className="bonus-catalog-tabs"
								ariaLabel={t("Направление")}
								value={direction}
								onValueChange={(value) =>
									reset(setDirection)(value as BonusDirection)
								}
								items={[
									{ value: "", label: t("Казино и спорт") },
									{ value: "casino", label: t("Казино") },
									{ value: "sport", label: t("Спорт") },
								]}
							/>
							<Tabs
								className="bonus-catalog-tabs"
								ariaLabel={t("Раздел")}
								value={section}
								onValueChange={(value) =>
									reset(setSection)(value as BonusSection)
								}
								items={[
									{ value: "", label: t("Все бонусы") },
									{ value: "vip", label: "VIP" },
									{ value: "nodep", label: t("Бездеп") },
								]}
							/>
						</div>
						<Tabs
							className="bonus-catalog-tabs"
							ariaLabel={t("Статус")}
							value={status}
							onValueChange={(value) =>
								reset(setStatus)(value as BonusCatalogView)
							}
							items={[
								{ value: "", label: t("Текущие") },
								{
									value: "active",
									label: withCount(t("Активные"), counts?.active),
								},
								{
									value: "upcoming",
									label: withCount(t("Скоро начнутся"), counts?.upcoming),
								},
								{
									value: "ending",
									label: withCount(t("Скоро закончатся"), counts?.ending),
								},
								{
									value: "archive",
									label: withCount(t("Архив"), counts?.archive),
								},
							]}
						/>
						<Panel
							aria-label={t("Фильтры справочника бонусов")}
							className="p-4"
						>
							<form
								onSubmit={submit}
								className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(13rem,2fr)_repeat(3,minmax(0,1fr))]"
							>
								<div className={label}>
									<label htmlFor="bonus-catalog-search">
										{t("Поиск бонусов")}
									</label>
									<div className="flex min-w-0 gap-2">
										<Input
											id="bonus-catalog-search"
											type="search"
											maxLength={120}
											className="min-w-0 flex-1"
											placeholder={t("Название или условия")}
											value={draft}
											onChange={(event) => setDraft(event.target.value)}
										/>
										<Button
											type="submit"
											variant="secondary"
											aria-label={t("Найти бонусы")}
										>
											<Search size={16} aria-hidden="true" />
										</Button>
									</div>
								</div>
								<label className={label}>
									<span>{t("Проект")}</span>
									<Select
										value={project}
										onChange={(event) => reset(setProject)(event.target.value)}
									>
										<option value="">{t("Все проекты")}</option>
										{projects.map((value) => (
											<option key={value} value={value}>
												{value}
											</option>
										))}
									</Select>
								</label>
								<label className={label}>
									<span>{t("Тип бонуса")}</span>
									<Select
										value={type}
										onChange={(event) => reset(setType)(event.target.value)}
									>
										<option value="">{t("Все типы")}</option>
										{types.map((value) => (
											<option key={value} value={value}>
												{value}
											</option>
										))}
									</Select>
								</label>
								{archiveView ? (
									<label className={label}>
										<span>{t("Порядок")}</span>
										<Select
											value={sort}
											onChange={(event) =>
												reset(setSort)(event.target.value as "" | "oldest")
											}
										>
											<option value="">
												{t("Недавно закончились сверху")}
											</option>
											<option value="oldest">
												{t("Давно закончились сверху")}
											</option>
										</Select>
									</label>
								) : (
									<span aria-hidden="true" className="hidden lg:block" />
								)}
							</form>
							{archiveView && canWrite && (
								<div className="mt-3 flex justify-end">
									<Button
										variant="danger-quiet"
										size="small"
										onClick={() => setPurging(true)}
									>
										<Trash2 size={14} aria-hidden="true" />
										{t("Очистить архив")}
									</Button>
								</div>
							)}
						</Panel>
						{query.isPending ? (
							<LoadingState message={t("Загружаем справочник бонусов…")} />
						) : query.isError ? (
							<ErrorState
								title={t("Не удалось загрузить справочник бонусов")}
								description={query.error.message}
								retrying={query.isFetching}
								onRetry={() => void query.refetch()}
							/>
						) : query.data.items.length ? (
							<Panel
								aria-label={t("Записи справочника бонусов")}
								className="overflow-hidden"
							>
								<div
									className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.2fr)_7.5rem] gap-3 bg-surface-elevated px-4 py-2 text-xs font-medium text-muted sm:grid"
									aria-hidden="true"
								>
									<span>{t("Бонус и проект")}</span>
									<span>{t("Тип бонуса")}</span>
									<span>{t("Период")}</span>
									<span className="text-right">{t("Статус")}</span>
								</div>
								<ul>
									{query.data.items.map((record) => (
										<BonusRow
											key={record.id}
											record={record}
											canWrite={canWrite}
											onEdit={() => setForm({ kind: "edit", record })}
											onDuplicate={() => setForm({ kind: "duplicate", record })}
											onHistory={() =>
												setHistory({
													bonus: record.id,
													title: t("История: {name}", { name: record.name }),
												})
											}
											onChanged={refresh}
										/>
									))}
								</ul>
							</Panel>
						) : (
							<EmptyState
								icon={<BookOpen size={20} />}
								title={
									filtered
										? t("По этим фильтрам ничего не найдено")
										: t("В справочнике пока нет бонусов")
								}
								description={
									filtered
										? undefined
										: t("Здесь появятся бонусы из Slack и добавленные вручную.")
								}
								action={
									filtered ? (
										<Button variant="secondary" onClick={clearFilters}>
											{t("Сбросить фильтры")}
										</Button>
									) : canWrite ? (
										<Button
											variant="primary"
											onClick={() => setForm({ kind: "create" })}
										>
											{t("Добавить бонус")}
										</Button>
									) : undefined
								}
							/>
						)}
						{query.data && (query.data.items.length > 0 || page > 0) && (
							<footer className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
								<span>
									{t("Всего записей: {total}", { total: query.data.total })}
								</span>
								{(page > 0 || query.data.total > limit) && (
									<nav
										aria-label={t("Страницы справочника бонусов")}
										className="flex items-center gap-2"
									>
										<Button
											type="button"
											variant="secondary"
											disabled={page === 0}
											onClick={() => setPage((value) => value - 1)}
											aria-label={t("Предыдущая страница")}
										>
											<ChevronLeft size={16} aria-hidden="true" />
										</Button>
										<span aria-current="page">{page + 1}</span>
										<Button
											type="button"
											variant="secondary"
											disabled={(page + 1) * limit >= query.data.total}
											onClick={() => setPage((value) => value + 1)}
											aria-label={t("Следующая страница")}
										>
											<ChevronRight size={16} aria-hidden="true" />
										</Button>
									</nav>
								)}
							</footer>
						)}
					</>
				)}
			</section>
			{form && (
				<BonusCatalogForm
					mode={form}
					types={types}
					onClose={() => setForm(null)}
					onSaved={() => {
						setForm(null);
						refresh();
					}}
				/>
			)}
			{history && (
				<BonusCatalogHistory
					bonus={history.bonus}
					title={history.title}
					onClose={() => setHistory(null)}
				/>
			)}
			{purging && (
				<PurgeArchiveDialog
					onClose={() => setPurging(false)}
					onDone={refresh}
				/>
			)}
		</div>
	);
}
