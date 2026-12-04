import type { CurrencyRates } from "@/services/currency.service";

type CurrencyContext = {
	source: string;
	rule?: { site?: string };
	table: { name: string };
};

/** Rate source, rate errors and the active project's currency group. */
export function DepositBonusNotices({
	rates,
	ratesError,
	activeCurrencyContext,
	projectName,
	selectedCurrency,
}: {
	rates?: CurrencyRates;
	ratesError: string;
	activeCurrencyContext?: CurrencyContext | null;
	projectName?: string;
	selectedCurrency: string;
}) {
	return (
		<>
			{ratesError && (
				<div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
					{ratesError}
				</div>
			)}

			{rates && (
				<div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs text-muted">
					Источник курсов: {rates.source}. Дата: {rates.date}. Базовая валюта:{" "}
					{rates.base}.
				</div>
			)}

			{activeCurrencyContext && (
				<div className="min-w-0 rounded-lg border border-border bg-surface px-3 py-2 text-xs text-muted [overflow-wrap:anywhere]">
					Группа валют:{" "}
					{activeCurrencyContext.source === "manual"
						? "Вручную"
						: "Автоматически"}{" "}
					- {activeCurrencyContext.rule?.site ?? projectName} -{" "}
					{activeCurrencyContext.table.name}. Суммы из текста в EUR копируются в{" "}
					{selectedCurrency} при наличии подходящей строки.
				</div>
			)}
		</>
	);
}
