import { Coins } from "lucide-react";
import type { BonusProject } from "@/entities/bonus";
import { BONUS_PROJECT_ALIASES } from "@/entities/bonus/project-aliases";
import { bonusCurrencyRegistryService } from "@/services/bonus-currency-registry.service";
import type {
	BonusToolsData,
	CurrencyTable,
} from "@/services/bonus-tools.service";
import { t } from "@/shared/i18n";
import { currencyAmounts } from "./bonus-catalog-currency";

// Sites whose currency table the calculator knows by name. Any other B2B site would fall back to
// the first table, so the hint stays hidden for it rather than show a wrong table.
const NAMED_TABLE_SITES = new Set([
	"cosmicslot",
	"egogames",
	"ignibet",
	"gamblezen",
	"rollino",
	"jettbet",
	"casinojoy",
	"casperbets",
]);

const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * The project's currency table from the calculator, found by the catalogue's project code
 * (ST → stelario) or named in the table's title. A code that stands for projects with different
 * tables gets none.
 */
export function projectCurrencyTable(
	project: string,
	data?: BonusToolsData,
	tableName?: string,
) {
	if (!project || !data) return undefined;
	// The table set for the project in its card wins.
	if (tableName) {
		const set = data.currencyTables.find((table) => table.name === tableName);
		if (set) return set;
	}
	const code = project.trim().toUpperCase();
	// A table named after its projects ("Currency GZ, EC") wins.
	const named = data.currencyTables.filter((table) =>
		table.name
			.replace(/^currency\s*/i, "")
			.toUpperCase()
			.split(/[\s,]+/)
			.includes(code),
	);
	if (named.length === 1) return named[0];
	const names = BONUS_PROJECT_ALIASES[code] ?? [project];
	const tables = new Set<CurrencyTable>();
	for (const name of names) {
		const entry: BonusProject = {
			id: name,
			name,
			slug: name,
			bonuses: [],
			updatedAt: "",
		};
		const context = bonusCurrencyRegistryService.getProjectContext(entry, data);
		const site = key(context?.rule?.site ?? "");
		const known =
			context?.rule?.group.toUpperCase() === "B2C" ||
			NAMED_TABLE_SITES.has(site);
		if (context && site === key(name) && known) tables.add(context.table);
	}
	return tables.size === 1 ? [...tables][0] : undefined;
}

/** A collapsed list of a condition's EUR amounts in the project's other currencies. */
export function BonusCurrencyHint({
	project,
	value,
	data,
	tableName,
}: {
	project: string;
	value: string;
	data?: BonusToolsData;
	tableName?: string;
}) {
	const table = projectCurrencyTable(project, data, tableName);
	const amounts = currencyAmounts(table, value);
	if (!table || !amounts.length) return null;
	return (
		<dd className="mt-1">
			<details className="bonus-currency">
				<summary className="inline-flex cursor-pointer items-center gap-1 text-xs text-muted hover:text-foreground">
					<Coins size={12} aria-hidden="true" />
					{t("В валютах · {table}", { table: table.name })}
				</summary>
				{amounts.map(({ eur, exact, values }) => (
					<div key={eur} className="mt-1.5 text-xs">
						{amounts.length > 1 && (
							<div className="font-medium text-foreground">{eur}</div>
						)}
						{!exact && values.length > 0 && (
							<p className="text-amber-400">
								{t("≈ расчёт по курсу: точной суммы в таблице нет")}
							</p>
						)}
						{values.length ? (
							<ul className="bonus-currency-list">
								{values.map(({ code, value: converted }) => (
									<li key={code}>
										<span className="text-muted">{code}</span>{" "}
										{exact ? "" : "≈ "}
										{converted}
									</li>
								))}
							</ul>
						) : (
							<p className="text-muted">
								{t("{amount} нет в таблице валют калькулятора", {
									amount: eur,
								})}
							</p>
						)}
					</div>
				))}
			</details>
		</dd>
	);
}
