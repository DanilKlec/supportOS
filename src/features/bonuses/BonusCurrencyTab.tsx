import { Link } from "@tanstack/react-router";
import { Coins } from "lucide-react";
import { useState } from "react";
import { Button, EmptyState, Field, Input } from "@/components/ui";
import type { BonusToolsData } from "@/services/bonus-tools.service";
import { t } from "@/shared/i18n";
import { projectCurrencyTable } from "./BonusCurrencyHint";
import { currencyAmounts } from "./bonus-catalog-currency";
import { useBonusProjects } from "./useBonusProjects";

/** The calculator's currency tables: which projects use each one, a quick EUR conversion and the rows. */
export function BonusCurrencyTab({
	currencyData,
}: {
	currencyData?: BonusToolsData;
}) {
	const tables = currencyData?.currencyTables ?? [];
	const [chosen, setChosen] = useState("");
	const [amount, setAmount] = useState("");
	const projects = useBonusProjects();
	const table = tables.find((item) => item.name === chosen) ?? tables[0];
	if (!table)
		return (
			<EmptyState
				icon={<Coins size={20} aria-hidden="true" />}
				title={t("Таблиц валют пока нет")}
				description={t(
					"Загрузите их в Калькуляторе: «Обновить» и публикация. Тогда они появятся здесь и в подсказках к суммам.",
				)}
				action={
					<Link to="/bonus-tools" className="text-sm text-accent underline">
						{t("Открыть калькулятор")}
					</Link>
				}
			/>
		);
	const linked = (projects.data ?? [])
		.filter(
			(project) =>
				!project.archived &&
				projectCurrencyTable(
					project.code,
					currencyData,
					project.currency_table,
				) === table,
		)
		.map((project) => project.code);
	const converted = amount.trim()
		? currencyAmounts(table, `${amount.replace(",", ".")} EUR`)[0]
		: undefined;
	const codes = table.currencies.filter((code) => code !== "EUR");
	return (
		<div className="grid gap-4">
			<div
				className="flex flex-wrap gap-1.5"
				role="radiogroup"
				aria-label={t("Таблица валют")}
			>
				{tables.map((item) => (
					<Button
						key={item.name}
						size="small"
						variant={item === table ? "secondary" : "ghost"}
						role="radio"
						aria-checked={item === table}
						onClick={() => setChosen(item.name)}
					>
						{item.name}
					</Button>
				))}
			</div>
			<div className="grid gap-3 rounded-xl border border-border bg-surface-elevated p-4">
				<div className="flex flex-wrap items-end gap-3">
					<div className="mr-auto min-w-0">
						<h2 className="font-semibold text-foreground">{table.name}</h2>
						<p className="mt-1 text-xs text-muted">
							{t("Проекты")}:{" "}
							{linked.length ? linked.join(", ") : t("не найдены")}
						</p>
					</div>
					<Field label={t("Сумма в EUR")}>
						<Input
							inputMode="decimal"
							value={amount}
							placeholder="50"
							onChange={(event) =>
								setAmount(event.target.value.replace(/[^\d.,]/g, ""))
							}
						/>
					</Field>
				</div>
				{converted && (
					<div className="text-sm">
						{!converted.exact && (
							<p className="text-xs text-amber-400">
								{t("≈ расчёт по курсу: точной суммы в таблице нет")}
							</p>
						)}
						<ul className="bonus-currency-list">
							{converted.values.map(({ code, value }) => (
								<li key={code}>
									<span className="text-muted">{code}</span>{" "}
									{converted.exact ? "" : "≈ "}
									{value}
								</li>
							))}
						</ul>
					</div>
				)}
				<p className="text-xs text-muted">
					{t("Таблицы правятся в Калькуляторе.")}{" "}
					<Link to="/bonus-tools" className="text-accent underline">
						{t("Открыть калькулятор")}
					</Link>
				</p>
			</div>
			<div className="overflow-x-auto rounded-xl border border-border">
				<table className="w-full text-sm">
					<thead className="bg-surface-elevated text-left text-xs text-muted">
						<tr>
							<th className="px-3 py-2 font-semibold">EUR</th>
							{codes.map((code) => (
								<th key={code} className="px-3 py-2 font-semibold">
									{code}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{table.rows.map((row) => (
							<tr key={row.base} className="border-t border-border">
								<td className="px-3 py-1.5 font-semibold">
									{row.baseAmount ?? row.base}
								</td>
								{codes.map((code) => (
									<td key={code} className="whitespace-nowrap px-3 py-1.5">
										{row.values[code] ?? ""}
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</div>
	);
}
