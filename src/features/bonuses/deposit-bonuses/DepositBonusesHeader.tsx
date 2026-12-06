import { Copy, Loader2, RefreshCw, Upload } from "lucide-react";
import type { ReactNode } from "react";
import { t } from "@/shared/i18n";
import { pluralRu } from "@/shared/lib/plural";
import { BONUS_LANGUAGES } from "./bonus-presentation";

/** Page title with language, currency, rates, import and copy actions. */
export function DepositBonusesHeader({
	projectCount,
	totalBonuses,
	selectedLanguage,
	onSelectLanguage,
	selectedCurrency,
	onSelectCurrency,
	currencies,
	ratesLoading,
	onRefreshRates,
	showImport,
	canEdit,
	onToggleImport,
	onCopyPackage,
	headerAction,
}: {
	projectCount: number;
	totalBonuses: number;
	selectedLanguage: string;
	onSelectLanguage: (language: string) => void;
	selectedCurrency: string;
	onSelectCurrency: (currency: string) => void;
	currencies: string[];
	ratesLoading: boolean;
	onRefreshRates: () => void;
	showImport: boolean;
	canEdit: boolean;
	onToggleImport: () => void;
	onCopyPackage?: () => void;
	headerAction?: ReactNode;
}) {
	return (
		<div className="flex flex-wrap items-start justify-between gap-4">
			<div>
				<div className="text-xs font-semibold uppercase text-muted">
					{t("База бонусов")}
				</div>
				<h1 className="page-title mt-1">{t("Приветственные бонусы")}</h1>
				<p className="mt-1 text-sm text-muted">
					{pluralRu(projectCount, "проект", "проекта", "проектов")} /{" "}
					{pluralRu(totalBonuses, "бонус", "бонуса", "бонусов")}{" "}
					{t("готовы к копированию.")}
				</p>
			</div>

			<div className="ui-actions items-center flex flex-wrap  gap-2">
				<div className="flex rounded-md border border-border bg-surface p-1">
					{BONUS_LANGUAGES.map((language) => (
						<button
							key={language.code}
							type="button"
							onClick={() => onSelectLanguage(language.code)}
							className={`h-8 rounded px-3 text-xs font-semibold transition max-sm:h-[44px] max-sm:min-w-[44px] ${
								selectedLanguage === language.code
									? "bg-accent text-accent-foreground"
									: "text-muted hover:bg-surface-elevated hover:text-foreground"
							}`}
						>
							{language.label}
						</button>
					))}
				</div>

				<select
					aria-label={t("Валюта бонусов")}
					value={selectedCurrency}
					onChange={(event) => onSelectCurrency(event.target.value)}
					className="ui-input border border-border bg-surface outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
				>
					{currencies.map((currency) => (
						<option key={currency} value={currency}>
							{currency}
						</option>
					))}
				</select>

				<button
					type="button"
					onClick={onRefreshRates}
					disabled={ratesLoading}
					className="ui-button ui-button--secondary inline-flex items-center gap-2 border border-border bg-surface font-medium text-muted hover:bg-surface-elevated hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
				>
					{ratesLoading ? (
						<Loader2 size={16} className="animate-spin" />
					) : (
						<RefreshCw size={16} />
					)}
					{t("Курсы валют")}
				</button>

				<button
					type="button"
					disabled={!canEdit}
					style={!showImport ? { display: "none" } : undefined}
					onClick={onToggleImport}
					className="ui-button ui-button--secondary inline-flex items-center gap-2 border border-border bg-surface font-medium text-muted hover:bg-surface-elevated hover:text-foreground"
				>
					<Upload size={16} />
					{t("Импорт")}
				</button>

				{onCopyPackage && (
					<button
						type="button"
						onClick={onCopyPackage}
						className="ui-button ui-button--primary inline-flex items-center gap-2 bg-accent font-semibold text-accent-foreground hover:bg-accent/90"
					>
						<Copy size={16} />
						{t("Скопировать пакет")}
					</button>
				)}
				{headerAction}
			</div>
		</div>
	);
}
