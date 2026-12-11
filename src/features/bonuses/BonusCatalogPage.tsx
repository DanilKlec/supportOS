import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	BookOpen,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	RefreshCw,
	Search,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import {
	Badge,
	Button,
	EmptyState,
	ErrorState,
	Input,
	LoadingState,
	Panel,
	Select,
} from "@/components/ui";
import {
	type BonusCatalogPageData,
	type BonusCatalogRecord,
	type BonusCatalogStatus,
	getBonusCatalog,
} from "@/services/bonus-catalog.service";
import { localeTag, t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { can } from "../../../shared/access.js";

const limit = 30;
const statuses: BonusCatalogStatus[] = [
	"active",
	"upcoming",
	"expired",
	"archived",
];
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

function conditionFields() {
	return {
		review_warning: t("Проверить условия"),
		accrual: t("Тип начисления"),
		bonus_pct: t("Бонус (%)"),
		free_spins: t("Фриспины"),
		min_deposit: t("Мин. депозит"),
		wager_bonus: t("Вейджер бонуса"),
		wager_fs: t("Вейджер фриспинов"),
		max_bonus: t("Макс. сумма бонуса"),
		max_release_bonus: t("Макс. вывод с бонуса"),
		max_win_fs: t("Макс. выигрыш с фриспинов"),
		max_release_fs: t("Макс. вывод с фриспинов"),
		slot: t("Слот"),
		bet_size: t("Размер ставки"),
		extra: t("Доп. условия"),
		notes: t("Примечания"),
	};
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
	return t("Период не указан");
}

function BonusRow({ record }: { record: BonusCatalogRecord }) {
	const labels = conditionFields();
	const fields = (Object.keys(labels) as (keyof typeof labels)[]).flatMap(
		(key) =>
			record.fields[key]?.trim()
				? [{ label: labels[key], value: record.fields[key] }]
				: [],
	);
	if (record.segment.trim())
		fields.unshift({ label: t("Сегмент"), value: record.segment });
	return (
		<li className="min-w-0 border-t border-border first:border-t-0">
			<details className="group">
				<summary className="grid min-w-0 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-lg px-4 py-3 text-sm outline-offset-[-2px] hover:bg-surface-elevated focus-visible:outline-2 focus-visible:outline-accent sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.2fr)_6.5rem] [&::-webkit-details-marker]:hidden">
					<span className="min-w-0 break-words">
						<span className="block font-medium text-foreground">
							{record.name}
						</span>
						<span className="mt-0.5 block text-xs text-muted">
							{record.project}
						</span>
					</span>
					<span className="col-start-1 row-start-2 min-w-0 break-words text-muted sm:col-start-2 sm:row-start-1">
						{record.bonus_type || t("Тип не указан")}
					</span>
					<span className="col-start-1 row-start-3 text-xs text-muted sm:col-start-3 sm:row-start-1">
						{displayPeriod(record.date_start, record.date_end)}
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
				<div className="mx-4 mb-3 rounded-lg bg-background px-4 py-3">
					{fields.length ? (
						<dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3 text-sm">
							{fields.map(({ label, value }) => (
								<div key={label} className="min-w-0">
									<dt className="text-xs text-muted">{label}</dt>
									<dd className="mt-1 whitespace-pre-wrap break-words text-foreground">
										{value}
									</dd>
								</div>
							))}
						</dl>
					) : (
						<p className="text-sm text-muted">
							{t("Дополнительные условия не указаны.")}
						</p>
					)}
				</div>
			</details>
		</li>
	);
}

export function BonusCatalogPage() {
	const user = useAuthStore((state) => state.session?.user);
	const client = useQueryClient();
	const [draft, setDraft] = useState("");
	const [search, setSearch] = useState("");
	const [project, setProject] = useState("");
	const [type, setType] = useState("");
	const [status, setStatus] = useState<BonusCatalogStatus | "">("");
	const [page, setPage] = useState(0);
	const permitted = can(user?.access, "bonuses.read");
	const query = useQuery({
		queryKey: ["bonus-catalog", user?.id, project, type, status, search, page],
		queryFn: ({ signal }) =>
			getBonusCatalog(
				{ project, type, status, search, limit, offset: page * limit },
				signal,
			),
		enabled: Boolean(user?.id) && permitted,
		staleTime: 30_000,
		refetchOnWindowFocus: true,
	});
	const facets = client.getQueryData<BonusCatalogPageData>([
		"bonus-catalog",
		user?.id,
		"",
		"",
		"",
		"",
		0,
	]);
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
		setPage(0);
	};
	const filtered = Boolean(search || project || type || status);
	const projects =
		query.data?.projects ?? facets?.projects ?? (project ? [project] : []);
	const types = query.data?.types ?? facets?.types ?? (type ? [type] : []);
	const label = "grid min-w-0 gap-1.5 text-xs font-medium text-muted";
	return (
		<div className="min-h-0 overflow-y-auto">
			<section
				aria-labelledby="bonus-catalog-title"
				className="mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-5 px-4 py-6 md:px-6 md:py-8"
			>
				<header className="flex items-start gap-3">
					<span className="grid size-11 shrink-0 place-items-center rounded-xl border border-border bg-surface-elevated text-accent">
						<BookOpen size={20} aria-hidden="true" />
					</span>
					<div className="min-w-0">
						<h1
							id="bonus-catalog-title"
							className="text-xl font-semibold text-foreground"
						>
							{t("Справочник бонусов")}
						</h1>
						<p className="mt-1 text-sm text-muted">
							{t("Условия по проектам. Записи добавляет Slack-бот.")}
						</p>
					</div>
					{permitted && (
						<Button
							variant="secondary"
							className="ml-auto shrink-0"
							aria-label={t("Обновить справочник бонусов")}
							title={t("Обновить справочник бонусов")}
							disabled={query.isFetching}
							onClick={() => void query.refetch()}
						>
							<RefreshCw size={16} aria-hidden="true" />
						</Button>
					)}
				</header>
				{!permitted ? (
					<ErrorState
						title={t("Нет доступа к справочнику бонусов")}
						description=""
					/>
				) : (
					<>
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
										onChange={(event) => {
											setProject(event.target.value);
											setPage(0);
										}}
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
										onChange={(event) => {
											setType(event.target.value);
											setPage(0);
										}}
									>
										<option value="">{t("Все типы")}</option>
										{types.map((value) => (
											<option key={value} value={value}>
												{value}
											</option>
										))}
									</Select>
								</label>
								<label className={label}>
									<span>{t("Статус")}</span>
									<Select
										value={status}
										onChange={(event) => {
											setStatus(event.target.value as BonusCatalogStatus | "");
											setPage(0);
										}}
									>
										<option value="">{t("Кроме архива")}</option>
										{statuses.map((value) => (
											<option key={value} value={value}>
												{statusLabel(value)}
											</option>
										))}
									</Select>
								</label>
							</form>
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
									className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.2fr)_6.5rem] gap-3 bg-surface-elevated px-4 py-2 text-xs font-medium text-muted sm:grid"
									aria-hidden="true"
								>
									<span>{t("Бонус и проект")}</span>
									<span>{t("Тип бонуса")}</span>
									<span>{t("Период")}</span>
									<span className="text-right">{t("Статус")}</span>
								</div>
								<ul>
									{query.data.items.map((record) => (
										<BonusRow key={record.id} record={record} />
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
										: t("Здесь появятся записи, добавленные Slack-ботом.")
								}
								action={
									filtered ? (
										<Button variant="secondary" onClick={clearFilters}>
											{t("Сбросить фильтры")}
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
		</div>
	);
}
