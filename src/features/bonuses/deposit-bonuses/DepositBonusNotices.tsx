import type { CurrencyRates } from "@/services/currency.service";
import { t } from "@/shared/i18n";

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
					{t("Источник курсов:")} {rates.source}
					{t(". Дата:")} {rates.date}
					{t(". Базовая валюта:")} {rates.base}.
				</div>
			)}

			{activeCurrencyContext && (
				<div className="min-w-0 rounded-lg border border-border bg-surface px-3 py-2 text-xs text-muted [overflow-wrap:anywhere]">
					{t("Группа валют:")}{" "}
					{activeCurrencyContext.source === "manual"
						? t("Вручную")
						: t("Автоматически")}{" "}
					- {activeCurrencyContext.rule?.site ?? projectName} -{" "}
					{activeCurrencyContext.table.name}
					{t(". Суммы из текста в EUR копируются в")} {selectedCurrency}{" "}
					{t("при наличии подходящей строки.")}
				</div>
			)}
		</>
	);
}
