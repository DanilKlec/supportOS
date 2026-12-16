import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
	ArrowDown,
	ArrowDownRight,
	ArrowUp,
	ArrowUpRight,
	BarChart3,
	Minus,
	RefreshCcw,
} from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import { Button, EmptyState, ErrorState, LoadingState } from "@/components/ui";
import {
	type Figures,
	type ProductivityStats,
	zammadService,
} from "@/services/zammad.service";
import { localeTag, t, tv } from "@/shared/i18n";
import { ago } from "./ZammadPage";

const QualityReviews = lazy(() =>
	import("@/features/quality/QualityReviews").then((module) => ({
		default: module.QualityReviews,
	})),
);
const MailCaseStats = lazy(() =>
	import("@/features/mail-cases/MailCaseStats").then((module) => ({
		default: module.MailCaseStats,
	})),
);
const periodDays: Record<Period, number> = {
	today: 1,
	"7d": 7,
	"30d": 30,
	"90d": 90,
};
import "../tickets/tickets.css";
import "./zammad.css";
import "./productivity.css";

type Period = "today" | "7d" | "30d" | "90d";
const periods: { id: Period; label: string }[] = [
	{ id: "today", label: t("Сегодня") },
	{ id: "7d", label: t("7 дней") },
	{ id: "30d", label: t("30 дней") },
	{ id: "90d", label: t("90 дней") },
];

function range(period: Period, now = new Date()) {
	const to = new Date(now);
	if (period === "today") {
		const from = new Date(now);
		from.setHours(0, 0, 0, 0);
		return { from, to };
	}
	const days = { "7d": 7, "30d": 30, "90d": 90 }[period];
	const from = new Date(now);
	from.setHours(0, 0, 0, 0);
	from.setDate(from.getDate() - days + 1);
	return { from, to };
}

/** Minutes as "35 мин", "4,5 ч" or "2,1 д". */
export function duration(minutes: number | null) {
	if (minutes === null) return "—";
	const number = (value: number) =>
		value.toLocaleString(localeTag(), { maximumFractionDigits: 1 });
	if (minutes < 60) return t("{count} мин", { count: Math.round(minutes) });
	if (minutes < 48 * 60) return t("{value} ч", { value: number(minutes / 60) });
	return t("{value} д", { value: number(minutes / 1440) });
}

const lowerIsBetter = new Set<keyof Figures>([
	"frtMedianMin",
	"resolutionMedianMin",
	"slaBreaches",
	"reopened",
]);

function Trend({
	now,
	before,
	field,
}: {
	now: number | null;
	before: number | null;
	field: keyof Figures;
}) {
	if (now === null || before === null || (before === 0 && now === 0))
		return <span className="stats-trend">&nbsp;</span>;
	if (before === 0)
		return (
			<span className="stats-trend" data-tone="neutral">
				{t("в прошлом периоде 0")}
			</span>
		);
	const change = Math.round(((now - before) / before) * 100);
	if (change === 0)
		return (
			<span className="stats-trend" data-tone="neutral">
				<Minus size={12} aria-hidden="true" /> {t("как раньше")}
			</span>
		);
	const better = lowerIsBetter.has(field) ? change < 0 : change > 0;
	const Icon = change > 0 ? ArrowUpRight : ArrowDownRight;
	return (
		<span
			className="stats-trend"
			data-tone={better ? "good" : "bad"}
			title={t("Прошлый период: {value}", {
				value: field.endsWith("Min") ? duration(before) : before,
			})}
		>
			<Icon size={12} aria-hidden="true" />
			{change > 0 ? "+" : "−"}
			{Math.abs(change)}%
		</span>
	);
}

function Tile({
	label,
	field,
	data,
	hint,
}: {
	label: string;
	field: keyof Figures;
	data: ProductivityStats;
	hint?: string;
}) {
	const value = data.totals[field];
	const shown = field.endsWith("Min")
		? duration(value)
		: (value ?? 0).toLocaleString(localeTag());
	return (
		<div className="stats-tile">
			<span className="stats-tile-label">{label}</span>
			<strong className="stats-tile-value">{shown}</strong>
			{hint ? (
				<span className="stats-trend" data-tone="neutral">
					{hint}
				</span>
			) : (
				<Trend now={value} before={data.before[field]} field={field} />
			)}
		</div>
	);
}

/** Created and closed tickets per day: two thin bars side by side. */
function DailyChart({ days }: { days: ProductivityStats["daily"] }) {
	const [hover, setHover] = useState<number>();
	const max = Math.max(1, ...days.flatMap((day) => [day.created, day.closed]));
	const height = 160;
	const slot = 100 / days.length;
	const format = new Intl.DateTimeFormat(localeTag(), {
		day: "numeric",
		month: "short",
	});
	const label = (date: string) => format.format(new Date(`${date}T12:00:00`));
	const every = Math.max(1, Math.ceil(days.length / 8));
	const active = hover === undefined ? undefined : days[hover];
	return (
		<figure className="stats-chart">
			<figcaption className="stats-legend">
				<span>
					<i data-series="created" aria-hidden="true" /> {t("Создано")}
				</span>
				<span>
					<i data-series="closed" aria-hidden="true" /> {t("Закрыто")}
				</span>
				{active && (
					<span className="stats-hover" aria-live="polite">
						{label(active.date)}:{" "}
						{t("создано {created}, закрыто {closed}, ответов {replies}", {
							created: active.created,
							closed: active.closed,
							replies: active.replies,
						})}
					</span>
				)}
			</figcaption>
			<div className="stats-plot" style={{ height }}>
				<svg
					viewBox={`0 0 100 ${height}`}
					preserveAspectRatio="none"
					role="img"
					aria-label={t("Создано и закрыто тикетов по дням")}
				>
					{[0.5, 1].map((share) => (
						<line
							key={share}
							className="stats-grid"
							x1={0}
							x2={100}
							y1={height - share * (height - 8)}
							y2={height - share * (height - 8)}
						/>
					))}
					{days.map((day, index) => {
						const bar = Math.max(0.4, Math.min(3, slot * 0.32));
						const center = slot * index + slot / 2;
						const h = (value: number) =>
							value ? Math.max(2, (value / max) * (height - 8)) : 0;
						return (
							<g key={day.date} data-active={hover === index}>
								{/* biome-ignore lint/a11y/noStaticElementInteractions: pointer hover only; the same numbers are in the tables below */}
								<rect
									className="stats-hit"
									x={slot * index}
									y={0}
									width={slot}
									height={height}
									onMouseEnter={() => setHover(index)}
									onMouseLeave={() => setHover(undefined)}
								/>
								<rect
									data-series="created"
									x={center - bar - 0.15}
									y={height - h(day.created)}
									width={bar}
									height={h(day.created)}
									rx={0.6}
								/>
								<rect
									data-series="closed"
									x={center + 0.15}
									y={height - h(day.closed)}
									width={bar}
									height={h(day.closed)}
									rx={0.6}
								/>
							</g>
						);
					})}
				</svg>
				<span className="stats-max">{max}</span>
			</div>
			<div className="stats-axis">
				{days.map((day, index) => (
					<span key={day.date} style={{ width: `${slot}%` }}>
						{index % every === 0 ? label(day.date) : ""}
					</span>
				))}
			</div>
		</figure>
	);
}

const weekdays = [
	t("Пн"),
	t("Вт"),
	t("Ср"),
	t("Чт"),
	t("Пт"),
	t("Сб"),
	t("Вс"),
];

const hours = Array.from({ length: 24 }, (_, hour) => hour);

/** Agent replies by weekday and hour: one hue, darker is busier. */
function Heatmap({ cells }: { cells: number[][] }) {
	const max = Math.max(1, ...cells.flat());
	return (
		<table className="stats-heatmap" aria-label={t("Ответы по часам")}>
			<thead>
				<tr>
					<th scope="col">
						<span className="sr-only">{t("День")}</span>
					</th>
					{hours.map((hour) => (
						<th scope="col" key={hour}>
							{hour % 3 === 0 ? hour : ""}
						</th>
					))}
				</tr>
			</thead>
			<tbody>
				{cells.map((row, day) => (
					<tr key={weekdays[day]}>
						<th scope="row">{weekdays[day]}</th>
						{hours.map((hour) => (
							<td
								key={hour}
								className="stats-cell"
								style={
									{
										"--level": row[hour] ? 0.15 + (row[hour] / max) * 0.85 : 0,
									} as React.CSSProperties
								}
								title={t("{day}, {hour}:00 — ответов: {count}", {
									day: weekdays[day],
									hour,
									count: row[hour],
								})}
							>
								<span className="sr-only">{row[hour]}</span>
							</td>
						))}
					</tr>
				))}
			</tbody>
		</table>
	);
}

type Row = Figures & { before: Figures };

function PeopleTable({
	rows,
	name,
	link,
	onPick,
}: {
	rows: (Row & { key: string; title: string })[];
	name: string;
	link?: (key: string) => string | null | undefined;
	/** Shows this row's own statistics. */
	onPick?: (key: string) => void;
}) {
	const [sort, setSort] = useState<keyof Figures>("closed");
	const sorted = useMemo(
		() =>
			[...rows].sort((a, b) => {
				const left = a[sort] ?? Number.POSITIVE_INFINITY;
				const right = b[sort] ?? Number.POSITIVE_INFINITY;
				return lowerIsBetter.has(sort)
					? Number(left) - Number(right)
					: Number(right) - Number(left);
			}),
		[rows, sort],
	);
	const columns: { field: keyof Figures; label: string; title: string }[] = [
		{
			field: "closed",
			label: t("Закрыто"),
			title: t("Тикетов закрыто за период"),
		},
		{ field: "replies", label: t("Ответы"), title: t("Ответов клиентам") },
		{ field: "notes", label: t("Заметки"), title: t("Внутренних заметок") },
		{
			field: "touched",
			label: t("Тикетов"),
			title: t("Тикетов, где был ответ или заметка"),
		},
		{
			field: "frtMedianMin",
			label: t("Первый ответ"),
			title: t("Медиана времени до первого ответа"),
		},
		{
			field: "resolutionMedianMin",
			label: t("Решение"),
			title: t("Медиана времени от создания до закрытия"),
		},
		{
			field: "slaBreaches",
			label: "SLA",
			title: t("Тикетов с нарушенным SLA"),
		},
		{
			field: "reopened",
			label: t("Переоткрыто"),
			title: t("Тикетов, открытых снова после закрытия"),
		},
		{
			field: "openNow",
			label: t("Открыто"),
			title: t("Открытых тикетов на нём сейчас"),
		},
	];
	return (
		<div className="zammad-table-wrap">
			<table className="zammad-table stats-table">
				<thead>
					<tr>
						<th>{name}</th>
						{columns.map((column) => (
							<th
								key={column.field}
								title={column.title}
								className="stats-number"
							>
								<button
									type="button"
									className="stats-sort"
									aria-pressed={sort === column.field}
									onClick={() => setSort(column.field)}
								>
									{column.label}
									{sort === column.field &&
										(lowerIsBetter.has(column.field) ? (
											<ArrowUp size={12} aria-hidden="true" />
										) : (
											<ArrowDown size={12} aria-hidden="true" />
										))}
								</button>
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{sorted.map((row) => {
						const userId = link?.(row.key);
						return (
							<tr key={row.key}>
								<td>
									{onPick ? (
										<button
											type="button"
											className="stats-person stats-person-pick"
											title={t("Показать статистику сотрудника")}
											onClick={() => onPick(row.key)}
										>
											{row.title}
										</button>
									) : userId ? (
										<Link
											to="/people/$userId"
											params={{ userId }}
											className="stats-person"
										>
											{row.title}
										</Link>
									) : (
										<span className="stats-person">{row.title}</span>
									)}
								</td>
								{columns.map((column) => {
									const value = row[column.field];
									return (
										<td
											key={column.field}
											className="stats-number"
											data-alert={
												(column.field === "slaBreaches" ||
													column.field === "reopened") &&
												Number(value) > 0
											}
										>
											{column.field.endsWith("Min")
												? duration(value)
												: (value ?? 0)}
										</td>
									);
								})}
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}

/** Team productivity: tickets, replies, response and resolution times. */
export function ProductivityPage() {
	const [period, setPeriod] = useState<Period>("7d");
	const [team, setTeam] = useState("");
	const [agent, setAgent] = useState("");
	const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
	const stats = useQuery({
		queryKey: ["zammad", "stats", period, team, agent],
		queryFn: ({ signal }) => {
			const { from, to } = range(period);
			return zammadService.stats(
				{
					from: from.toISOString(),
					to: to.toISOString(),
					tz,
					team: team || undefined,
					agent: agent || undefined,
				},
				signal,
			);
		},
		placeholderData: (previous) => previous,
		refetchInterval: 120_000,
	});
	const data = stats.data;
	const teamList = data?.teamList ?? [];
	const agentList = data?.agentList ?? [];
	const picked = agentList.find((item) => String(item.id) === agent);
	const agents = useMemo(
		() =>
			(data?.agents ?? []).map((agent) => ({
				...agent,
				key: String(agent.id),
				title: agent.name,
			})),
		[data],
	);
	const teams = useMemo(
		() =>
			(data?.teams ?? []).map((team) => ({
				...team,
				key: team.id,
				title: tv(team.name),
			})),
		[data],
	);
	const people = new Map(agents.map((agent) => [agent.key, agent.userId]));
	return (
		<div className="stats-page">
			<header className="stats-header">
				<h1 className="page-title">
					<BarChart3 size={20} aria-hidden="true" />{" "}
					{t("Продуктивность команды")}
				</h1>
				<span className="ticket-muted">
					{data?.lastSyncAt
						? t("Тикеты Zammad · обновлено {when}", {
								// A server clock a little ahead must not read as "in 2 minutes".
								when: ago(
									data.lastSyncAt,
									Math.max(Date.now(), Date.parse(data.lastSyncAt)),
								),
							})
						: t("Тикеты Zammad")}
				</span>
				<div className="zammad-header-spacer" />
				{teamList.length > 0 && (
					<select
						className="ui-input stats-team"
						aria-label={t("Команда")}
						value={team}
						onChange={(event) => setTeam(event.target.value)}
					>
						<option value="">{t("Все команды")}</option>
						{teamList.map((item) => (
							<option key={item.id} value={item.id}>
								{tv(item.name)}
							</option>
						))}
					</select>
				)}
				{agentList.length > 0 && (
					<select
						className="ui-input stats-team"
						aria-label={t("Сотрудник")}
						value={agent}
						onChange={(event) => setAgent(event.target.value)}
					>
						<option value="">{t("Все сотрудники")}</option>
						{agentList.map((item) => (
							<option key={item.id} value={String(item.id)}>
								{item.name}
							</option>
						))}
					</select>
				)}
				<div className="zammad-view" role="tablist" aria-label={t("Период")}>
					{periods.map((item) => (
						<button
							type="button"
							role="tab"
							key={item.id}
							aria-selected={period === item.id}
							onClick={() => setPeriod(item.id)}
						>
							{item.label}
						</button>
					))}
				</div>
				<Button
					size="small"
					variant="secondary"
					aria-label={t("Обновить")}
					loading={stats.isFetching && !stats.isPending}
					onClick={() => void stats.refetch()}
				>
					<RefreshCcw size={14} aria-hidden="true" />
				</Button>
			</header>
			{stats.isPending ? (
				<LoadingState message={t("Считаем статистику…")} />
			) : stats.error || !data ? (
				<ErrorState
					title={t("Не удалось посчитать статистику")}
					description={stats.error?.message ?? ""}
					onRetry={() => void stats.refetch()}
					retrying={stats.isFetching}
				/>
			) : !data.connected && !data.totals.created && !data.agents.length ? (
				<EmptyState
					icon={<BarChart3 size={22} aria-hidden="true" />}
					title={t("Zammad ещё не подключён")}
					description={t(
						"Статистика считается по тикетам Zammad. Подключите его в админке, раздел «Zammad», и данные появятся после первой синхронизации.",
					)}
				/>
			) : (
				<>
					{picked && (
						<p className="stats-person-head">
							{t("Статистика сотрудника: {name}", { name: picked.name })}
							<button
								type="button"
								className="stats-person-reset"
								onClick={() => setAgent("")}
							>
								{t("Вся команда")}
							</button>
						</p>
					)}
					<section className="stats-tiles" aria-label={t("Итоги периода")}>
						<Tile label={t("Закрыто тикетов")} field="closed" data={data} />
						<Tile label={t("Ответов клиентам")} field="replies" data={data} />
						<Tile
							label={t("Первый ответ, медиана")}
							field="frtMedianMin"
							data={data}
						/>
						<Tile
							label={t("Решение, медиана")}
							field="resolutionMedianMin"
							data={data}
						/>
						<Tile label={t("Нарушений SLA")} field="slaBreaches" data={data} />
						<Tile
							label={t("Открыто сейчас")}
							field="openNow"
							data={data}
							hint={
								agent
									? undefined
									: t("без владельца: {count}", {
											count: data.totals.unassignedOpen,
										})
							}
						/>
					</section>
					<div className="stats-grid-2">
						<section className="stats-card" aria-label={t("По дням")}>
							<h2>{t("По дням")}</h2>
							<DailyChart days={data.daily} />
						</section>
						<section className="stats-card" aria-label={t("Когда отвечаем")}>
							<h2>{t("Когда отвечаем")}</h2>
							<Heatmap cells={data.heatmap} />
						</section>
					</div>
					{!agent && (
						<section className="stats-card" aria-label={t("Сотрудники")}>
							<h2>{t("Сотрудники")}</h2>
							{agents.length ? (
								<PeopleTable
									rows={agents}
									name={t("Сотрудник")}
									link={(key) => people.get(key)}
									onPick={setAgent}
								/>
							) : (
								<p className="ticket-muted">
									{t("За этот период работы нет.")}
								</p>
							)}
						</section>
					)}
					{!team && !agent && (
						<section className="stats-card" aria-label={t("Команды")}>
							<h2>{t("Команды")}</h2>
							{teams.length ? (
								<PeopleTable rows={teams} name={t("Команда")} />
							) : (
								<p className="ticket-muted">
									{t(
										"Свяжите группы Zammad с командами в админке, чтобы видеть статистику по командам.",
									)}
								</p>
							)}
						</section>
					)}
				</>
			)}
			{/* Tickets from players' letters count in the same statistics; a team filter has no mailboxes yet. */}
			{!team && (!agent || picked?.userId) && (
				<Suspense fallback={null}>
					<MailCaseStats
						days={periodDays[period]}
						agent={picked?.userId ?? undefined}
					/>
				</Suspense>
			)}
			{!team && (!agent || picked?.userId) && (
				<Suspense fallback={null}>
					<QualityReviews
						days={periodDays[period]}
						agent={picked?.userId ?? undefined}
					/>
				</Suspense>
			)}
		</div>
	);
}
