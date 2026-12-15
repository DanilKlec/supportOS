import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { BarChart3 } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/ui";
import { LoadingState } from "@/components/ui/LoadingState";
import { mailCasesService } from "@/services/mail-cases.service";
import { localeTag, t } from "@/shared/i18n";
import { TagChip } from "./MailCaseTags";
import "./mail-cases.css";

const periods = [
	{ days: 1, label: t("Сутки") },
	{ days: 7, label: t("7 дней") },
	{ days: 30, label: t("30 дней") },
	{ days: 90, label: t("90 дней") },
];

/** Minutes as "45 мин", "3 ч 10 мин" or "2 д 4 ч". */
export function duration(minutes: number | null) {
	if (minutes === null) return "—";
	if (minutes < 60)
		return t("{count} мин", { count: Math.max(0, Math.round(minutes)) });
	const hours = Math.floor(minutes / 60);
	if (hours < 24) {
		const rest = Math.round(minutes - hours * 60);
		return rest
			? t("{hours} ч {minutes} мин", { hours, minutes: rest })
			: t("{count} ч", { count: hours });
	}
	const days = Math.floor(hours / 24);
	const rest = hours - days * 24;
	return rest
		? t("{days} д {hours} ч", { days, hours: rest })
		: t("{count} д", { count: days });
}

const dayLabel = new Intl.DateTimeFormat(localeTag(), {
	day: "numeric",
	month: "short",
	timeZone: "UTC",
});

export function MailCaseStats() {
	const [days, setDays] = useState(7);
	const [box, setBox] = useState("");
	const boxes = useQuery({
		queryKey: ["mail-cases", "list", "all", "", "", "", 0],
		queryFn: ({ signal }) => mailCasesService.list({ status: "all" }, signal),
		staleTime: 60_000,
	});
	const stats = useQuery({
		queryKey: ["mail-cases", "stats", days, box],
		queryFn: ({ signal }) =>
			mailCasesService.stats(days, box || undefined, signal),
		placeholderData: keepPreviousData,
		refetchInterval: 60_000,
	});
	const data = stats.data;
	if (data?.ready === false)
		return (
			<EmptyState
				icon={<BarChart3 size={22} aria-hidden="true" />}
				title={t("Аналитика ещё не включена")}
				description={data.error}
			/>
		);
	const peak = Math.max(
		1,
		...(data?.days ?? []).map((item) => Math.max(item.received, item.replies)),
	);
	const answeredShare = data?.totals.received
		? Math.round((data.totals.answered / data.totals.received) * 100)
		: null;
	return (
		<div className="mail-stats">
			<header className="mail-stats-head">
				<div className="tickets-tabs" role="tablist" aria-label={t("Период")}>
					{periods.map((item) => (
						<button
							key={item.days}
							type="button"
							role="tab"
							aria-selected={days === item.days}
							onClick={() => setDays(item.days)}
						>
							{item.label}
						</button>
					))}
				</div>
				<select
					className="ui-input"
					aria-label={t("Ящик")}
					value={box}
					onChange={(event) => setBox(event.target.value)}
				>
					<option value="">{t("Все ящики")}</option>
					{(boxes.data?.mailboxes ?? []).map((item) => (
						<option key={item.id} value={item.id}>
							{item.address}
						</option>
					))}
				</select>
			</header>
			{stats.isPending ? (
				<LoadingState message={t("Считаем аналитику…")} />
			) : stats.error && !data ? (
				<p className="ticket-error" role="alert">
					{stats.error.message}
				</p>
			) : data ? (
				<>
					<section className="mail-stats-cards" aria-label={t("Итоги")}>
						<Card
							label={t("Пришло обращений")}
							value={String(data.totals.received)}
						/>
						<Card
							label={t("С ответом")}
							value={answeredShare === null ? "—" : `${answeredShare}%`}
							hint={t("{count} обращений", { count: data.totals.answered })}
						/>
						<Card
							label={t("Первый ответ, медиана")}
							value={duration(data.firstResponse.median)}
							hint={t("90% быстрее {time}", {
								time: duration(data.firstResponse.p90),
							})}
						/>
						<Card
							label={t("Ответов отправлено")}
							value={String(data.totals.replies)}
						/>
						<Card label={t("Закрыто")} value={String(data.totals.closed)} />
						<Card
							label={t("Ждут ответа сейчас")}
							value={String(data.waiting.new + data.waiting.open)}
							hint={
								data.waiting.oldestNew
									? t("Самое старое без ответа: {time}", {
											time: duration(
												(Date.now() - Date.parse(data.waiting.oldestNew)) /
													60_000,
											),
										})
									: undefined
							}
							alert={data.waiting.new > 0}
						/>
					</section>
					<section className="mail-stats-panel" aria-label={t("По дням")}>
						<h3>{t("По дням")}</h3>
						<div className="mail-stats-legend">
							<span data-series="received">{t("Пришло")}</span>
							<span data-series="replies">{t("Ответов")}</span>
						</div>
						<div
							className="mail-stats-bars"
							role="img"
							aria-label={t("Письма и ответы по дням")}
						>
							{data.days.map((item) => (
								<div
									key={item.day}
									className="mail-stats-day"
									title={t(
										"{day}: пришло {received}, ответов {replies}, закрыто {closed}",
										{
											day: dayLabel.format(new Date(item.day)),
											received: item.received,
											replies: item.replies,
											closed: item.closed,
										},
									)}
								>
									<div className="mail-stats-columns">
										<span
											data-series="received"
											style={{ height: `${(item.received / peak) * 100}%` }}
										/>
										<span
											data-series="replies"
											style={{ height: `${(item.replies / peak) * 100}%` }}
										/>
									</div>
									<span className="mail-stats-day-label">
										{dayLabel.format(new Date(item.day))}
									</span>
								</div>
							))}
						</div>
					</section>
					<div className="mail-stats-grid">
						<section className="mail-stats-panel">
							<h3>{t("Сотрудники")}</h3>
							<Table
								head={[
									t("Сотрудник"),
									t("Ответов"),
									t("Первых ответов"),
									t("Закрыл"),
								]}
								rows={data.agents.map((item) => [
									item.name,
									item.replies,
									item.firstReplies,
									item.closed,
								])}
								empty={t("За период ответов не было.")}
							/>
						</section>
						<section className="mail-stats-panel">
							<h3>{t("Теги")}</h3>
							<Table
								head={[t("Тег"), t("Обращений"), t("Не закрыто")]}
								rows={data.tags
									.filter((item) => item.cases > 0)
									.map((item) => [
										<TagChip key={item.id} tag={item} />,
										item.cases,
										item.open,
									])}
								empty={t("За период теги не ставили.")}
							/>
						</section>
						<section className="mail-stats-panel">
							<h3>{t("Ящики")}</h3>
							<Table
								head={[
									t("Ящик"),
									t("Пришло"),
									t("С ответом"),
									t("Первый ответ"),
								]}
								rows={data.mailboxes.map((item) => [
									item.address,
									item.received,
									item.answered,
									duration(item.firstResponse),
								])}
								empty={t("За период писем не было.")}
							/>
						</section>
					</div>
				</>
			) : null}
		</div>
	);
}

function Card({
	label,
	value,
	hint,
	alert,
}: {
	label: string;
	value: string;
	hint?: string;
	alert?: boolean;
}) {
	return (
		<div className="mail-stats-card" data-alert={alert || undefined}>
			<span className="ticket-muted">{label}</span>
			<strong>{value}</strong>
			{hint && <span className="ticket-muted">{hint}</span>}
		</div>
	);
}

function Table({
	head,
	rows,
	empty,
}: {
	head: string[];
	rows: React.ReactNode[][];
	empty: string;
}) {
	if (!rows.length) return <p className="ticket-muted">{empty}</p>;
	return (
		<table className="mail-stats-table">
			<thead>
				<tr>
					{head.map((cell) => (
						<th key={cell} scope="col">
							{cell}
						</th>
					))}
				</tr>
			</thead>
			<tbody>
				{rows.map((row, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: rows have no id of their own
					<tr key={index}>
						{row.map((cell, column) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: columns are fixed
							<td key={column}>{cell}</td>
						))}
					</tr>
				))}
			</tbody>
		</table>
	);
}
