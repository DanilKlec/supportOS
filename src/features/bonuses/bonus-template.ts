import type {
	BonusCatalogRecord,
	BonusTemplate,
	TemplateKind,
} from "@/services/bonus-catalog.service";
import type { CurrencyTable } from "@/services/bonus-tools.service";
import { currencyAmounts } from "./bonus-catalog-currency";
import { displayDate } from "./bonus-catalog-format";

export type { BonusTemplate, TemplateKind };
export const templateKinds: TemplateKind[] = [
	"casino",
	"vip",
	"nodep",
	"sport",
];

/** Placeholders a template understands, with what each one is filled with. */
export const placeholders: { key: string; help: string }[] = [
	{ key: "название", help: "название бонуса (как в кассе)" },
	{ key: "процент", help: "процент бонуса, без знака %" },
	{ key: "макс", help: "максимальная сумма бонуса (в выбранной валюте)" },
	{ key: "мин_деп", help: "минимальный депозит (в выбранной валюте)" },
	{ key: "фс", help: "количество фриспинов" },
	{ key: "вейджер", help: "вейджер на бонус (число)" },
	{ key: "игра", help: "слот для фриспинов" },
	{ key: "срок", help: "дата окончания бонуса" },
	{ key: "макс_ставка", help: "размер ставки (в выбранной валюте)" },
];

const sportWords = ["freebet", "free money", "no risk", "sport", "спорт"];

/** Template section for a bonus: any sport bonus (VIP too) is sport, then VIP, no-deposit, casino. */
export function kindOf(bonus: BonusCatalogRecord): TemplateKind {
	const type = bonus.bonus_type.toLowerCase();
	if (bonus.direction === "sport" || sportWords.some((w) => type.includes(w)))
		return "sport";
	if (bonus.is_vip || bonus.vip) return "vip";
	if (bonus.is_nodep) return "nodep";
	return "casino";
}

type SportKind = "freebet" | "norisk" | "fmb";
function sportKind(text: string): SportKind | null {
	const value = text.toLowerCase();
	if (/no ?risk|без риска/.test(value)) return "norisk";
	if (/free money|fmb/.test(value)) return "fmb";
	if (/free ?bet|фрибет/.test(value)) return "freebet";
	return null;
}

/** Whether a template suits the bonus: a Freebet bonus is not offered the No Risk Bet text and so on. */
export function templateFits(
	bonus: BonusCatalogRecord,
	template: BonusTemplate,
) {
	if (template.project && template.project !== bonus.project) return false;
	if (template.kind !== kindOf(bonus)) return false;
	if (template.kind !== "sport") return true;
	const want = sportKind(`${bonus.bonus_type} ${bonus.name}`);
	const have = sportKind(template.name);
	return !want || !have || want === have;
}

const amountOf = (raw: string) => {
	const match = raw
		.replace(/\s/g, "")
		.replace(",", ".")
		.match(/^(\d+(?:\.\d+)?)(?:EUR|€)?$/i);
	return match ? Number(match[1]) : null;
};

function money(
	table: CurrencyTable | undefined,
	raw: string,
	currency: string,
) {
	const text = raw.trim();
	if (!text) return "";
	const amount = amountOf(text);
	if (amount === null) return text;
	if (currency === "EUR" || !table) return `${amount}€`;
	const value = currencyAmounts(table, `${amount} EUR`)[0]?.values.find(
		(item) => item.code === currency,
	)?.value;
	return value || `${amount}€`;
}

const numberOnly = (raw = "") => {
	const match = raw
		.replace(/^[xXхХ×]/, "")
		.replace(/\s/g, "")
		.replace(",", ".")
		.match(/^\d+(?:\.\d+)?/);
	return match ? String(Number(match[0])) : "";
};

/** Values of the placeholders for one bonus, with sums in the chosen currency. */
export function templateValues(
	bonus: BonusCatalogRecord,
	table: CurrencyTable | undefined,
	currency: string,
): Record<string, string> {
	const f = bonus.fields;
	return {
		название: bonus.name.trim(),
		процент: numberOnly(f.bonus_pct),
		макс: money(table, f.max_bonus ?? "", currency),
		мин_деп: money(table, f.min_deposit ?? "", currency),
		фс: numberOnly(f.free_spins),
		вейджер: numberOnly(f.wager_bonus),
		игра: (f.slot ?? "").trim(),
		срок: bonus.date_end ? displayDate(bonus.date_end) : "",
		макс_ставка: money(table, f.bet_size ?? "", currency),
	};
}

/**
 * Builds the text. An optional [piece with {x}] disappears when {x} is empty;
 * a line with an empty placeholder outside brackets is dropped whole.
 */
export function renderTemplate(body: string, values: Record<string, string>) {
	const empty = (text: string) =>
		[...text.matchAll(/\{([^{}]+)\}/g)].some(
			(match) => !(values[match[1]] ?? "").trim(),
		);
	const fill = (text: string) =>
		text.replace(/\{([^{}]+)\}/g, (_, key: string) => values[key] ?? "");
	const lines: string[] = [];
	for (const line of body.split("\n")) {
		const kept = line.replace(/\[([^[\]]*)\]/g, (_, piece: string) =>
			empty(piece) ? "" : piece,
		);
		if (kept.trim() === "" && line.trim() !== "") continue;
		if (empty(kept)) continue;
		lines.push(
			fill(kept)
				.replace(/ +([.,!?])/g, "$1")
				.replace(/[ \t]{2,}/g, " ")
				.trimEnd(),
		);
	}
	return lines
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}
