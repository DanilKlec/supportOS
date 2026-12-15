import type { CurrencyTable } from "@/services/bonus-tools.service";

const EUR_AMOUNT =
	/(?:€\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*(?:€|EUR\b))/giu;

export interface CurrencyAmount {
	/** The EUR amount as written, e.g. "100 EUR". */
	eur: string;
	/** False when the table has no row for this amount and the values are worked out from nearby rows. */
	exact: boolean;
	/** One value per currency of the table, EUR left out. */
	values: { code: string; value: string }[];
}

const number = (value: string | undefined) => {
	const match = (value ?? "")
		.replace(/\s/g, "")
		.replace(",", ".")
		.match(/\d+(?:\.\d+)?/);
	return match ? Number(match[0]) : undefined;
};

const round = (value: number) =>
	value >= 100
		? String(Math.round(value))
		: value >= 10
			? String(Math.round(value * 10) / 10)
			: String(Math.round(value * 100) / 100);

/** An amount the table lacks, as BonusHub did: linear between the nearest rows, by rate past the edges. */
function estimate(table: CurrencyTable, code: string, amount: number) {
	const points = table.rows
		.map((row) => [row.baseAmount, number(row.values[code])] as const)
		.filter(
			(point): point is readonly [number, number] =>
				point[0] !== undefined && point[0] > 0 && point[1] !== undefined,
		)
		.sort((a, b) => a[0] - b[0]);
	if (!points.length) return "";
	const low = [...points].reverse().find((point) => point[0] < amount);
	const high = points.find((point) => point[0] > amount);
	const value =
		low && high
			? low[1] + ((high[1] - low[1]) * (amount - low[0])) / (high[0] - low[0])
			: (((low ?? high) as readonly [number, number])[1] /
					((low ?? high) as readonly [number, number])[0]) *
				amount;
	return `${round(value)} ${code}`;
}

/** EUR amounts in a bonus condition with their values from the calculator's currency table. */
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
		const values = table.currencies
			.filter((code) => code !== "EUR")
			.map((code) => ({
				code,
				value: row
					? (row.values[code] ?? "").trim()
					: estimate(table, code, amount),
			}))
			.filter((item) => item.value);
		result.push({ eur: `${amount} EUR`, exact: Boolean(row), values });
	}
	return result;
}
