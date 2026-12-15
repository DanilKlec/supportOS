import type { CurrencyTable } from "@/services/bonus-tools.service";

const EUR_AMOUNT =
	/(?:€\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*(?:€|EUR\b))/giu;

export interface CurrencyAmount {
	/** The EUR amount as written, e.g. "100 EUR". */
	eur: string;
	/** Values from the calculator's table, one per currency; empty when the amount is not in the table. */
	values: { code: string; value: string }[];
}

/**
 * EUR amounts in a bonus condition with their fixed values from the calculator's currency table.
 * Only an exact row is used: an amount the table does not list gets no values rather than a guess.
 */
export function currencyAmounts(
	table: CurrencyTable | undefined,
	text: string,
): CurrencyAmount[] {
	if (!table || !text) return [];
	const seen = new Set<number>();
	const result: CurrencyAmount[] = [];
	for (const match of text.matchAll(EUR_AMOUNT)) {
		const amount = Number((match[1] ?? match[2] ?? "").replace(",", "."));
		if (!Number.isFinite(amount) || seen.has(amount)) continue;
		seen.add(amount);
		const row = table.rows.find(
			(item) =>
				item.baseAmount !== undefined &&
				Math.abs(item.baseAmount - amount) < 0.001,
		);
		const values = row
			? table.currencies
					.filter((code) => code !== "EUR" && row.values[code]?.trim())
					.map((code) => ({ code, value: row.values[code].trim() }))
			: [];
		result.push({ eur: `${amount} EUR`, values });
	}
	return result;
}
