import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState } from "react";
import { Button, LoadingState, Select } from "@/components/ui";
import {
	type LoginReportRow,
	loadLoginReport,
} from "@/services/login-history.service";
import { formatDateTime, t } from "@/shared/i18n";
import { accessApi } from "./access-api";
import { deviceLabels } from "./LoginHistoryPanel";
import "./login-report.css";

const eventLabels: Record<string, string> = {
	login_approved: t("Вход подтверждён"),
	login_rejected: t("Вход отклонён"),
	password_changed: t("Пароль изменён"),
	sessions_revoked: t("Сессии завершены"),
};

const columns = () => [
	t("Сотрудник"),
	t("Почта"),
	t("Событие"),
	t("Время"),
	t("Устройство"),
	t("Браузер и система"),
	t("IP-адрес"),
	t("Откуда вход"),
];

const cells = (row: LoginReportRow) => [
	row.name ?? "—",
	row.email ?? "—",
	(row.event_type && eventLabels[row.event_type]) ?? row.event_type ?? "—",
	row.created_at
		? formatDateTime(row.created_at, { dateStyle: "short", timeStyle: "short" })
		: "—",
	row.device ? deviceLabels[row.device] : "—",
	[row.browser, row.os].filter(Boolean).join(" · ") || "—",
	row.ip ?? "—",
	row.source ?? "—",
];

/** Spreadsheet-safe CSV: quotes every cell and neutralises formula prefixes. */
function toCsv(rows: LoginReportRow[]) {
	const cell = (value: string) =>
		`"${(/^[=+\-@]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
	return [columns(), ...rows.map(cells)]
		.map((line) => line.map(cell).join(","))
		.join("\r\n");
}

export function LoginReport() {
	const [target, setTarget] = useState("");
	const users = useQuery({
		queryKey: ["accounts", "users", "login-report"],
		queryFn: ({ signal }) =>
			accessApi("users", undefined, { page: "1", search: "" }, signal),
		staleTime: 60_000,
	});
	const report = useInfiniteQuery({
		queryKey: ["accounts", "login-report", target],
		queryFn: ({ pageParam, signal }) =>
			loadLoginReport(
				{ target: target || undefined, before: pageParam },
				signal,
			),
		initialPageParam: undefined as string | undefined,
		getNextPageParam: (page) => page.nextCursor ?? undefined,
	});
	const rows = report.data?.pages.flatMap((page) => page.events) ?? [];
	const download = () => {
		const blob = new Blob([`﻿${toCsv(rows)}`], {
			type: "text/csv;charset=utf-8",
		});
		const link = document.createElement("a");
		link.href = URL.createObjectURL(blob);
		link.download = `logins-${new Date().toISOString().slice(0, 10)}.csv`;
		link.click();
		URL.revokeObjectURL(link.href);
	};

	return (
		<section className="login-report" aria-label={t("Журнал входов")}>
			<div className="login-report-toolbar">
				<label className="login-report-filter">
					<span>{t("Сотрудник")}</span>
					<Select
						value={target}
						onChange={(event) => setTarget(event.target.value)}
					>
						<option value="">{t("Все сотрудники")}</option>
						{users.data?.users.map((user) => (
							<option key={user.id} value={user.id}>
								{user.display_name || user.email}
							</option>
						))}
					</Select>
				</label>
				<span className="login-report-count">
					{t("Записей: {count}", { count: rows.length })}
				</span>
				<Button size="small" disabled={!rows.length} onClick={download}>
					<Download size={14} aria-hidden="true" /> {t("Скачать CSV")}
				</Button>
			</div>
			{report.isPending ? (
				<LoadingState message={t("Загружаем журнал входов…")} />
			) : report.isError ? (
				<div className="login-report-empty" role="alert">
					<p>{report.error.message}</p>
					<Button size="small" onClick={() => void report.refetch()}>
						{t("Повторить")}
					</Button>
				</div>
			) : rows.length === 0 ? (
				<p className="login-report-empty">{t("Входов пока нет.")}</p>
			) : (
				<div className="login-report-scroll">
					<table className="login-report-table">
						<thead>
							<tr>
								{columns()
									.filter((_, index) => index !== 1)
									.map((column) => (
										<th key={column} scope="col">
											{column}
										</th>
									))}
							</tr>
						</thead>
						<tbody>
							{rows.map((row) => {
								const [name, email, event, time, device, client, ip, source] =
									cells(row);
								return (
									<tr key={row.id} data-event={row.event_type ?? undefined}>
										<td data-label={columns()[0]}>
											<span>
												<strong>{name}</strong>
												<small>{email}</small>
											</span>
										</td>
										<td data-label={columns()[2]}>{event}</td>
										<td data-label={columns()[3]} className="login-report-num">
											{time}
										</td>
										<td data-label={columns()[4]}>{device}</td>
										<td data-label={columns()[5]}>{client}</td>
										<td data-label={columns()[6]} className="login-report-num">
											{ip}
										</td>
										<td
											data-label={columns()[7]}
											className="login-report-source"
										>
											{source}
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			)}
			{report.hasNextPage && (
				<Button
					className="login-report-more"
					disabled={report.isFetchingNextPage}
					onClick={() => void report.fetchNextPage()}
				>
					{report.isFetchingNextPage ? t("Загружаем…") : t("Показать ещё")}
				</Button>
			)}
		</section>
	);
}
