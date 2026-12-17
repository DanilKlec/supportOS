import type { CurrencyRates } from "@/services/currency.service";
import { t } from "@/shared/i18n";

type CurrencyContext = {
	source: string;
	rule?: { site?: string };
	table: { name: string };
};

/**
 * Rate errors (part "warnings", above the bonuses) or the rate source and the
 * active project's currency group (part "info", under them). The info lines
 * arrive after the rates load, so above the bonuses they would push the whole
 * page down a moment after it opens.
 */
export function DepositBonusNotices({
	part = "all",
	rates,
	ratesError,
	activeCurrencyContext,
	currencyTablesMissing,
	projectName,
	selectedCurrency,
}: {
	rates?: CurrencyRates;
	ratesError: string;
	activeCurrencyContext?: CurrencyContext | null;
	/** true: no currency tables saved; false: saved; undefined: still loading. */
	currencyTablesMissing?: boolean;
	projectName?: string;
	selectedCurrency: string;
	part?: "warnings" | "info" | "all";
}) {
	const warnings = part !== "info";
	const info = part !== "warnings";
	const convertsFromEuro = selectedCurrency.trim().toUpperCase() !== "EUR";
	const missingNotice =
		!convertsFromEuro || currencyTablesMissing === undefined
			? ""
			: currencyTablesMissing
				? t(
						"Таблицы валют не загружены, поэтому суммы в тексте бонусов остаются в EUR. Загрузите их в разделе «Калькулятор» кнопкой «Обновить» и опубликуйте.",
					)
				: !activeCurrencyContext && projectName
					? t(
							"Для проекта {projectName} не найдена таблица валют, поэтому суммы в тексте остаются в EUR. Выберите группу валют в настройках проекта.",
							{ projectName },
						)
					: "";

	return (
		<>
			{warnings && missingNotice && (
				<div
					role="status"
					className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-200"
				>
					{missingNotice}
				</div>
			)}

			{warnings && ratesError && (
				<div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
					{ratesError}
				</div>
			)}

			{info && rates && (
				<div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs text-muted">
					{t("Источник курсов:")} {rates.source}
					{t(". Дата:")} {rates.date}
					{t(". Базовая валюта:")} {rates.base}.
				</div>
			)}

			{info && activeCurrencyContext && (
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
