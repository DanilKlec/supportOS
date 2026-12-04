import { useQuery } from "@tanstack/react-query";
import {
	ArrowDown,
	ArrowDownUp,
	ArrowUp,
	Building2,
	CheckCheck,
	Columns3,
	Eye,
	EyeOff,
	Flag,
	Inbox,
	LoaderCircle,
	RefreshCw,
	Tag,
	UserRound,
	UsersRound,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import {
	type ActiveChatFilters,
	type ActiveChatMode,
	type ActiveChatRow,
	type ActiveChatSort,
	type ChatwootAgent,
	type ChatwootConversationCounts,
	type ChatwootInbox,
	type ChatwootTeam,
	chatwootService,
} from "@/services/chatwoot.service";
import { localeTag, t } from "@/shared/i18n";
import { useChatClock, WaitingTime } from "./ChatClock";
import {
	ChatFilterPanel,
	ChatFilterSelect,
	ChatFilterSummary,
	ChatFilterToggle,
	ChatSearch,
} from "./ChatFilters";
import { ChatSavedViews, readViewFields } from "./ChatSavedViews";
import { projectTagScope, searchProjectTags, tagsForProject } from "./chat-tags";
import { useChatPolling } from "./useChatPolling";
import { useChatPopover } from "./useChatPopover";

const filtersDefault: ActiveChatFilters = {
	mode: "all",
	sort: "last_activity_at_desc",
	page: 1,
	inbox: "",
	agent: "",
	team: "",
	label: "",
	priority: "",
	search: "",
};
const tabs: { id: ActiveChatMode; title: string }[] = [
	{ id: "all", title: t("Все активные") },
	{ id: "open", title: t("Открытые") },
	{ id: "pending", title: t("Ожидают") },
	{ id: "watching", title: t("Наблюдаемые") },
];
const priorities = {
	low: t("Низкий"),
	medium: t("Средний"),
	high: t("Высокий"),
	urgent: t("Срочный"),
};
const viewFields = [
	"mode",
	"sort",
	"inbox",
	"agent",
	"team",
	"label",
	"priority",
] as const;
const viewSorts: readonly string[] = [
	"last_activity_at_desc",
	"last_activity_at_asc",
	"created_at_asc",
	"created_at_desc",
	"waiting_since_asc",
	"priority_desc",
];
type ActiveView = Omit<ActiveChatFilters, "page" | "search">;
function decodeActiveView(input: unknown): ActiveView | null {
	const fields = readViewFields(input, viewFields);
	if (
		!fields ||
		!tabs.some((tab) => tab.id === fields.mode) ||
		!viewSorts.includes(fields.sort) ||
		![fields.inbox, fields.agent, fields.team].every(
			(value) => !value || /^\d+$/.test(value),
		) ||
		(fields.priority && !Object.hasOwn(priorities, fields.priority))
	)
		return null;
	return {
		...fields,
		mode: fields.mode as ActiveChatMode,
		sort: fields.sort as ActiveChatSort,
	};
}
const dateFormat = new Intl.DateTimeFormat(localeTag(), {
	day: "2-digit",
	month: "short",
	hour: "2-digit",
	minute: "2-digit",
});
const countries = new Intl.DisplayNames("ru", { type: "region" });
const action =
	"inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium hover:border-accent/40 hover:bg-accent/10 disabled:opacity-50";

function ActiveChatDuration({ timestamp }: { timestamp?: number }) {
	const now = useChatClock();
	if (!timestamp) return "—";
	const minutes = Math.floor(Math.max(0, now - timestamp) / 60000);
	if (!minutes) return t("< 1 мин");
	if (minutes < 60) return t("{minutes} мин", { minutes });
	const hours = Math.floor(minutes / 60);
	return hours < 24
		? t("{hours} ч {value} мин", { hours, value: minutes % 60 })
		: t("{floor} д {value} ч", { floor: Math.floor(hours / 24), value: hours % 24 });
}

function location(row: ActiveChatRow) {
	const code = row.country;
	const country =
		code && /^[A-Z]{2}$/i.test(code) ? countries.of(code.toUpperCase()) : code;
	return [country, row.region, row.city].filter(Boolean).join(" · ");
}

function activity(row: ActiveChatRow) {
	if (row.status === "resolved")
		return { label: t("Завершён"), color: "bg-zinc-500" };
	if (row.status === "snoozed")
		return { label: t("Отложен"), color: "bg-violet-400" };
	if (!row.agent) return { label: t("Без агента"), color: "bg-amber-400" };
	if (row.status === "pending")
		return { label: t("Ожидает"), color: "bg-amber-400" };
	return { label: t("Открыт"), color: "bg-emerald-400" };
}

const optionalColumns = [
	{ key: "location", title: t("Локация") },
	{ key: "device", title: t("Устройство") },
	{ key: "referrer", title: t("Откуда пришёл") },
	{ key: "lastPage", title: t("Последняя страница") },
	{ key: "visits", title: t("Визиты") },
	{ key: "tags", title: t("Теги") },
] as const;
type Extra = (typeof optionalColumns)[number]["key"];
const primaryColumns = [
	["player", t("Игрок")],
	["email", "Email"],
	["actions", t("Действие")],
	["status", t("Статус")],
	["agent", t("Агент")],
	["project", t("Проект")],
] as const;

export function ActiveChatsTable({
	userId,
	agents,
	inboxes,
	teams,
	labels,
	realtime,
	selectedId,
	watched,
	counts,
	onRefreshCounts,
	watchingError,
	changingId,
	onOpen,
	onPreview,
	onStop,
	onResolve,
	resolvingId,
	resolveError,
}: {
	userId?: string;
	agents: ChatwootAgent[];
	inboxes: ChatwootInbox[];
	teams: ChatwootTeam[];
	labels: string[];
	realtime: boolean;
	selectedId: number | null;
	watched: ReadonlySet<number>;
	counts?: ChatwootConversationCounts;
	onRefreshCounts: () => void;
	watchingError?: string;
	changingId?: number;
	onOpen: (id: number) => void;
	onPreview: (id: number) => void;
	onStop: (id: number) => void;
	onResolve?: (id: number) => void;
	resolvingId?: number;
	resolveError?: string;
}) {
	const poll = useChatPolling(realtime);
	const [filters, setFilters] = useState(filtersDefault);
	const [search, setSearch] = useState("");
	const [filterOpen, setFilterOpen] = useState(false);
	const [tagSearch, setTagSearch] = useState("");
	const filterPanelId = useId();
	const [columnsOpen, setColumnsOpen] = useState(false);
	const columns = useChatPopover<HTMLDivElement>(columnsOpen, () =>
		setColumnsOpen(false),
	);
	const [extra, setExtra] = useState<Set<Extra>>(
		() => new Set(["location", "device", "tags"]),
	);
	useEffect(() => {
		const timer = window.setTimeout(
			() =>
				setFilters((current) =>
					current.search === search.trim()
						? current
						: { ...current, search: search.trim(), page: 1 },
				),
			300,
		);
		return () => window.clearTimeout(timer);
	}, [search]);
	const query = useQuery({
		queryKey: ["chatwoot", "active-overview", filters],
		queryFn: ({ signal }) => chatwootService.activeOverview(filters, signal),
		refetchInterval: poll,
	});
	const update = <Key extends keyof ActiveChatFilters>(
		key: Key,
		value: ActiveChatFilters[Key],
	) =>
		setFilters((current) => ({
			...current,
			[key]: value,
			...(key === "inbox" ? { label: tagsForProject([current.label], projectTagScope(inboxes.find(({ id }) => String(id) === value)))[0] ?? "" } : {}),
			page: key === "page" ? Number(value) : 1,
		}));
	const toggleColumn = (key: Extra) =>
		setExtra((current) => {
			const next = new Set(current);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	const projects = new Map(inboxes.map((item) => [item.id, item]));
	const matchingTags = searchProjectTags(labels, projectTagScope(projects.get(Number(filters.inbox))), tagSearch, filters.label);
	const rows = query.data?.rows ?? [];
	const tabCounts = {
		all: counts?.activeCount,
		open: counts?.openCount,
		pending: counts?.pendingCount,
		watching: watched.size,
	};
	const showPagination = filters.page > 1 || query.data?.hasMore === true;
	useEffect(() => {
		if (query.data && query.data.rows.length === 0 && filters.page > 1)
			setFilters((current) => ({
				...current,
				page: Math.max(1, current.page - 1),
			}));
	}, [query.data, filters.page]);
	const visibleExtras = optionalColumns.filter((column) =>
		extra.has(column.key),
	);
	const filterFields = [
		{
			key: "inbox",
			label: t("Проект"),
			icon: Building2,
			empty: t("Все проекты"),
			options: inboxes.map(({ id, name }) => ({
				value: String(id),
				label: name,
			})),
		},
		{
			key: "agent",
			label: t("Агент"),
			icon: UserRound,
			empty: t("Все агенты"),
			options: agents.map(({ id, name }) => ({
				value: String(id),
				label: name,
			})),
		},
		{
			key: "team",
			label: t("Команда"),
			icon: UsersRound,
			empty: t("Все команды"),
			options: teams.map(({ id, name }) => ({
				value: String(id),
				label: name,
			})),
		},
		{
			key: "label",
			label: t("Тег"),
			icon: Tag,
			empty: t("Все теги"),
			options: matchingTags.map((label) => ({ value: label, label })),
		},
		{
			key: "priority",
			label: t("Приоритет"),
			icon: Flag,
			empty: t("Все приоритеты"),
			options: Object.entries(priorities).map(([value, label]) => ({
				value,
				label,
			})),
		},
	] as const;
	const chips = filterFields.flatMap(({ key, label, options }) =>
		filters[key]
			? [
					{
						key,
						label,
						value:
							options.find((option) => option.value === filters[key])?.label ??
							filters[key],
						remove: () => update(key, ""),
					},
				]
			: [],
	);
	const resetFilters = () =>
		setFilters((current) => ({
			...current,
			inbox: "",
			agent: "",
			team: "",
			label: "",
			priority: "",
			page: 1,
		}));
	const filterCount = chips.length;
	const activeView: ActiveView = {
		mode: filters.mode,
		sort: filters.sort,
		inbox: filters.inbox,
		agent: filters.agent,
		team: filters.team,
		label: filters.label,
		priority: filters.priority,
	};
	const header = (
		title: string,
		ascending: ActiveChatSort,
		descending: ActiveChatSort,
	) => (
		<button
			type="button"
			className="inline-flex items-center gap-1 hover:text-foreground"
			onClick={() =>
				update("sort", filters.sort === descending ? ascending : descending)
			}
		>
			{title}{" "}
			{filters.sort === ascending ? (
				<ArrowUp size={11} />
			) : filters.sort === descending ? (
				<ArrowDown size={11} />
			) : null}
		</button>
	);
	const cell = (field: string, value?: ReactNode, title?: string) => (
		<td
			data-field={field}
			className="max-w-48 truncate px-3 py-2 text-muted"
			title={title}
		>
			{value ?? "—"}
		</td>
	);
	return (
		<section
			aria-label={t("Активные чаты команды")}
			data-observing={selectedId !== null}
			className="chat-active flex min-h-0 min-w-0 flex-1 flex-col bg-background"
		>
			<div className="chat-active-tabs flex shrink-0 items-center gap-1 border-b border-border px-3">
				{tabs.map((tab) => (
					<button
						key={tab.id}
						type="button"
						onClick={() => update("mode", tab.id)}
						aria-pressed={filters.mode === tab.id}
						className="chat-active-collection"
					>
						{tab.id === "watching" && <Eye size={13} />}
						{tab.id === "all" ? (
							<>
								<span className="chat-active-all-wide">{tab.title}</span>
								<span className="chat-active-all-compact">{t("Все")}</span>
							</>
						) : (
							tab.title
						)}
						<span
							className="chat-scope-count"
							title={tab.id === "watching" ? t("Под вашим наблюдением") : t("По всем проектам")}
						>
							{tabCounts[tab.id] ?? "—"}
						</span>
					</button>
				))}
			</div>
			<div className="chat-active-tools relative z-20 flex shrink-0 flex-wrap items-center gap-2 border-b border-border p-2 sm:p-3">
				<div className="chat-active-search">
					<ChatSearch
						label={t("Поиск игрока, почты или номера")}
						placeholder={t("Игрок, email или №")}
						value={search}
						maxLength={120}
						onChange={setSearch}
					/>
				</div>
				<ChatFilterToggle
					open={filterOpen}
					panel={filterPanelId}
					count={filterCount}
					onToggle={() => setFilterOpen(!filterOpen)}
				/>
				<div className="chat-active-sort">
					<ArrowDownUp size={13} aria-hidden="true" />
					<span className="chat-active-sort-caption" aria-hidden="true">
						{t("Порядок")}
					</span>
					<select
						aria-label={t("Сортировка активных чатов")}
						value={filters.sort}
						onChange={(event) =>
							update("sort", event.target.value as ActiveChatSort)
						}
					>
						<option value="last_activity_at_desc">{t("Недавняя активность")}</option>
						<option value="last_activity_at_asc">{t("Давняя активность")}</option>
						<option value="created_at_asc">{t("Старые диалоги")}</option>
						<option value="created_at_desc">{t("Новые диалоги")}</option>
						<option value="waiting_since_asc">{t("Дольше ждут ответа")}</option>
						<option value="priority_desc">{t("По приоритету")}</option>
					</select>
				</div>
				<div className="chat-active-tool-actions ml-auto flex items-center gap-1.5">
					<div ref={columns} className="chat-active-columns relative">
						<button
							type="button"
							aria-expanded={columnsOpen}
							onClick={() => setColumnsOpen(!columnsOpen)}
							className={action}
						>
							<Columns3 size={14} /> {t("Колонки")}
						</button>
						{columnsOpen && (
							<div className="absolute right-0 top-9 z-30 min-w-44 space-y-1 rounded-xl border border-border bg-surface p-2 shadow-xl">
								{optionalColumns.map((column) => (
									<label
										key={column.key}
										className="flex items-center gap-2 rounded px-2 py-1 text-xs hover:bg-surface-elevated"
									>
										<input
											type="checkbox"
											checked={extra.has(column.key)}
											onChange={() => toggleColumn(column.key)}
										/>
										{column.title}
									</label>
								))}
							</div>
						)}
					</div>
					<button
						type="button"
						aria-label={t("Обновить активные чаты")}
						disabled={query.isFetching}
						onClick={() => {
							void query.refetch();
							onRefreshCounts();
						}}
						className={action}
					>
						<RefreshCw size={13} />
					</button>
				</div>
			</div>
			{userId && (
				<div className="chat-active-saved">
					<ChatSavedViews
						storageKey={`supportos:chats:views:${userId}:active`}
						value={activeView}
						canSave={
							filterCount > 0 ||
							filters.mode !== filtersDefault.mode ||
							filters.sort !== filtersDefault.sort
						}
						decode={decodeActiveView}
						onApply={(view) => {
							setSearch("");
							setFilters({ ...view, page: 1, search: "" });
							setFilterOpen(false);
						}}
					/>
				</div>
			)}
			<div
				className="chat-active-refinements"
				hidden={!filterOpen && filterCount === 0}
			>
				<ChatFilterSummary chips={chips} onReset={resetFilters} />
				<ChatFilterPanel
					id={filterPanelId}
					open={filterOpen}
					onClose={() => setFilterOpen(false)}
				>
					{filterFields.map((item) => (
						<div key={item.key} className="min-w-0 space-y-1.5">
						<ChatFilterSelect
							key={item.key}
							icon={item.icon}
							label={item.label}
							options={item.options}
							value={filters[item.key]}
							empty={item.empty}
							onChange={(value) => update(item.key, value)}
						/>
						{item.key === "label" && labels.length > 0 && <ChatSearch label={t("Найти тег для фильтра")} placeholder={t("Найти тег…")} value={tagSearch} onChange={setTagSearch} />}
						</div>
					))}
				</ChatFilterPanel>
			</div>
			{(watchingError || resolveError) && (
				<p
					role="alert"
					className="shrink-0 border-b border-red-500/20 px-3 py-2 text-xs chat-text-danger"
				>
					{resolveError || watchingError}
				</p>
			)}
			{query.data?.searchTruncated && (
				<p className="shrink-0 border-b border-border px-3 py-1.5 text-xs text-muted">
					{t("Найдено много совпадений. Уточните имя или email.")}
				</p>
			)}
			<div className="chat-active-scroll supportos-scroll min-h-0 flex-1 overflow-auto">
				<table
					aria-label={t("Список активных диалогов")}
					className="w-full min-w-[880px] border-separate border-spacing-0 text-left text-xs"
				>
					<thead className="sticky top-0 z-10 bg-surface text-[11px] font-medium text-muted">
						<tr>
							{primaryColumns.map(([key, title]) => (
								<th
									key={key}
									data-field={key}
									scope="col"
									className="border-b border-border px-3 py-2 font-medium"
								>
									{title}
								</th>
							))}
							<th
								scope="col"
								data-field="duration"
								aria-sort={
									filters.sort === "created_at_desc"
										? "ascending"
										: filters.sort === "created_at_asc"
											? "descending"
											: undefined
								}
								className="border-b border-border px-3 py-2 font-medium"
							>
								{header(t("В чате"), "created_at_desc", "created_at_asc")}
							</th>
							<th
								scope="col"
								data-field="updated"
								aria-sort={
									filters.sort === "last_activity_at_asc"
										? "ascending"
										: filters.sort === "last_activity_at_desc"
											? "descending"
											: undefined
								}
								className="border-b border-border px-3 py-2 font-medium"
							>
								{header(
									t("Активность"),
									"last_activity_at_asc",
									"last_activity_at_desc",
								)}
							</th>
							{visibleExtras.map((column) => (
								<th
									key={column.key}
									data-field="extra"
									scope="col"
									className="border-b border-border px-3 py-2 font-medium"
								>
									{column.title}
								</th>
							))}
						</tr>
					</thead>
					<tbody className="[&>tr>td]:border-b [&>tr>td]:border-border/65">
						{query.isPending ? (
							<tr>
								<td
									colSpan={8 + visibleExtras.length}
									className="p-10 text-center text-muted"
								>
									<LoaderCircle
										size={15}
										className="mr-2 inline animate-spin"
									/>
									{t("Загружаем чаты…")}
								</td>
							</tr>
						) : query.isError && !rows.length ? (
							<tr>
								<td
									colSpan={8 + visibleExtras.length}
									className="p-8 text-center chat-text-danger"
								>
									<div role="alert" className="space-y-2">
										<p>{query.error.message}</p>
										<button
											type="button"
											className={action}
											onClick={() => void query.refetch()}
										>
											{t("Повторить")}
										</button>
									</div>
								</td>
							</tr>
						) : !rows.length ? (
							<tr>
								<td
									colSpan={8 + visibleExtras.length}
									className="p-10 text-center text-muted"
								>
									<div className="chat-list-empty">
										<Inbox
											size={22}
											className="chat-empty-icon"
											aria-hidden="true"
										/>
										<p>
											{filters.mode === "watching"
												? t("Нет наблюдаемых диалогов по выбранным условиям")
												: filterCount || search.trim()
													? t("Чатов по выбранным условиям не найдено")
													: t("В этом списке пока нет чатов")}
										</p>
										{(filterCount > 0 || search.trim()) && (
											<button
												type="button"
												className={action}
												onClick={() => {
													resetFilters();
													setSearch("");
												}}
											>
												{t("Очистить поиск и фильтры")}
											</button>
										)}
									</div>
								</td>
							</tr>
						) : (
							rows.map((row) => {
								const state = activity(row);
								const player = row.player || t("Диалог #{id}", { id: row.id });
								const source = projects.get(row.inboxId ?? 0);
								const project = row.project ?? source?.name ?? "—";
								const tags = tagsForProject(row.tags, projectTagScope(source, project));
								const alreadyWatched = watched.has(row.id);
								return (
									<tr
										key={row.id}
										data-chat-row
										data-active={selectedId === row.id}
										className="chat-active-row"
									>
										<td data-field="player" className="px-3 py-2">
											<button type="button" className="flex max-w-full items-center gap-2 rounded-md text-left hover:text-accent"
												title={t("Просмотреть диалог")} aria-label={t("Просмотреть диалог #{id} · {player}", { id: row.id, player })} onClick={() => onPreview(row.id)}>
												<span
													className="chat-avatar chat-avatar-small"
													data-tone={row.id % 4}
												>
													{player.trim().slice(0, 1).toUpperCase()}
												</span>
												<span className="min-w-0 leading-tight">
													<span
														className="block max-w-36 truncate font-medium"
														title={player}
													>
														{player}
													</span>
													<span className="text-[10px] text-muted">
														#{row.id}
													</span>
												</span>
											</button>
										</td>
										{cell("email", row.email, row.email)}
										<td
											data-field="actions"
											className="whitespace-nowrap px-3 py-2"
										>
											<button
												type="button"
												aria-label={
													alreadyWatched ? t("Открыть наблюдение") : t("Наблюдать")
												}
												disabled={!alreadyWatched && changingId !== undefined}
												className={`${action} chat-watch-action`}
												onClick={() => onOpen(row.id)}
											>
												{changingId === row.id && !alreadyWatched ? (
													<LoaderCircle size={13} className="animate-spin" />
												) : (
													<Eye size={13} />
												)}
												{alreadyWatched ? t("Наблюдение") : t("Наблюдать")}
											</button>
											{alreadyWatched && (
												<button
													type="button"
													disabled={changingId !== undefined}
													title={t("Прекратить наблюдение")}
													aria-label={t("Прекратить наблюдение за #{id}", { id: row.id })}
													className={`${action} ml-1 px-1.5`}
													onClick={() => onStop(row.id)}
												>
													<EyeOff size={13} />
												</button>
											)}
											{onResolve && row.status !== "resolved" && (
												<button
													type="button"
													disabled={resolvingId !== undefined}
													title={t("Завершить диалог")}
													aria-label={t("Завершить диалог #{id}", { id: row.id })}
													className={`${action} ml-1 px-1.5`}
													onClick={() => onResolve(row.id)}
												>
													{resolvingId === row.id ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : <CheckCheck size={13} aria-hidden="true" />}
												</button>
											)}
										</td>
										<td
											data-field="status"
											className="whitespace-nowrap px-3 py-2"
										>
											<span
												className="chat-table-status"
												data-status={row.agent ? row.status : "unassigned"}
											>
												<span
													className={`size-1.5 rounded-full ${state.color}`}
												/>
												{state.label}
											</span>
											{row.priority && (
												<div className="pl-3 text-[10px] text-muted">
													{priorities[row.priority]}
												</div>
											)}
										</td>
										<td
											data-field="agent"
											className="max-w-36 truncate px-3 py-2"
											title={[row.agent, row.team].filter(Boolean).join(" · ")}
										>
											{row.agent ?? "—"}
											{row.team && (
												<div className="truncate text-[10px] text-muted">
													{row.team}
												</div>
											)}
										</td>
										{cell("project", project, project)}
										{cell(
											"duration",
											row.status === "resolved"
												? "—"
												: <ActiveChatDuration timestamp={row.startedAt} />,
										)}
										<td
											data-field="updated"
											className="whitespace-nowrap px-3 py-2 text-muted"
										>
											{row.activityAt ? dateFormat.format(row.activityAt) : "—"}
											{row.waitingSince && row.status !== "resolved" && (
												<WaitingTime timestamp={row.waitingSince} className="block text-[10px] chat-text-warning" />
											)}
										</td>
										{visibleExtras.map(({ key }) => {
											const value =
												key === "location"
													? location(row)
													: key === "tags"
																? tags.join(", ")
														: row[key];
											return (
												<td
													key={key}
													data-field="extra"
													className="max-w-48 truncate px-3 py-2 text-muted"
													title={String(value ?? "")}
												>
													{value === "" || value == null ? "—" : value}
												</td>
											);
										})}
									</tr>
								);
							})
						)}
					</tbody>
				</table>
			</div>
			{(showPagination || query.data?.total != null) && (
				<footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs text-muted">
					<span>
						{showPagination && t("Страница {page}", { page: filters.page })}
						{showPagination && query.data?.total != null && " · "}
						{query.data?.total != null && t("Найдено {total}", { total: query.data.total })}
					</span>
					{showPagination && (
						<div className="flex gap-1.5">
							<button
								type="button"
								className={action}
								disabled={filters.page <= 1 || query.isFetching}
								onClick={() => update("page", filters.page - 1)}
							>
								{t("Назад")}
							</button>
							<button
								type="button"
								className={action}
								disabled={!query.data?.hasMore || query.isFetching}
								onClick={() => update("page", filters.page + 1)}
							>
								{t("Дальше")}
							</button>
						</div>
					)}
				</footer>
			)}
		</section>
	);
}
