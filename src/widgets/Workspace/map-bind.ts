/**
 * "Мапа" binds hold a deposit instruction with one bonus block. The viewer
 * lets an agent swap that block for another bonus and convert EUR amounts
 * into the player's currency using the bonus currency table.
 */
import type { Bind, BindTranslation } from "@/entities/bind";
import type { CurrencyTable } from "@/services/bonus-tools.service";

export const MAP_FALLBACK_CURRENCIES = [
	"EUR",
	"USD",
	"CAD",
	"AUD",
	"BRL",
	"TRY",
];
const EUR_AMOUNT_PATTERN =
	/(\u20ac\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*(?:\u20ac|EUR))/giu;
const EUR_AMOUNT_TEST_PATTERN =
	/(\u20ac\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*(?:\u20ac|EUR))/iu;

function normalizeMapBindName(value: string) {
	return value
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/\u0451/g, "\u0435")
		.replace(/[^a-zа-я0-9]+/g, "");
}

export function isMapBindMaterial(bind: Bind, translation: BindTranslation) {
	const values = [
		bind.slug,
		translation.title,
		...bind.translations.map((item) => item.title),
		...bind.tags,
	].map(normalizeMapBindName);

	return values.some((value) => value === "мапа" || value === "mapa");
}

function isDepositInstructionLine(value: string) {
	const text = value.toLowerCase();

	return [
		"депозит",
		"deposit",
		"einzahl",
		"depósito",
		"deposito",
		"κατάθεση",
	].some((marker) => text.includes(marker));
}

function isLikelyBonusBlockLine(value: string) {
	const text = value.toLowerCase();

	return (
		!isDepositInstructionLine(value) &&
		(/bonus|free spins|\bfs\b|фрисп|спин|%/.test(text) ||
			EUR_AMOUNT_TEST_PATTERN.test(value))
	);
}

export function detectMapBonusBlock(content: string) {
	const lines = content.split(/\r?\n/);
	const start =
		lines.findIndex(
			(line, index) => index > 0 && isLikelyBonusBlockLine(line),
		) ?? -1;

	if (start >= 0) {
		let end = start;

		while (
			end + 1 < lines.length &&
			lines[end + 1]?.trim() &&
			!isDepositInstructionLine(lines[end + 1] ?? "")
		) {
			end += 1;
		}

		return {
			start,
			end,
			text: lines
				.slice(start, end + 1)
				.join("\n")
				.trim(),
		};
	}

	const nonEmptyIndexes = lines
		.map((line, index) => ({ line, index }))
		.filter((item) => item.line.trim());
	const fallback = nonEmptyIndexes[1];

	return fallback
		? {
				start: fallback.index,
				end: fallback.index,
				text: fallback.line.trim(),
			}
		: undefined;
}

function parseMapAmount(value: string) {
	const match = value.replace(/\s+/g, "").match(/\d+(?:[.,]\d+)?/);
	const amount = match ? Number(match[0].replace(",", ".")) : undefined;

	return Number.isFinite(amount) ? amount : undefined;
}

function findExactCurrencyValue(
	table: CurrencyTable | undefined,
	value: string,
	currency: string,
) {
	const amount = parseMapAmount(value);
	const code = currency.toUpperCase();

	if (amount === undefined || !table?.currencies.includes(code)) return "";

	const row = table.rows.find(
		(item) =>
			item.baseAmount !== undefined &&
			Math.abs(item.baseAmount - amount) < 0.001,
	);

	return row?.values[code] ?? "";
}

function replaceMapCurrencyText(
	text: string,
	table: CurrencyTable | undefined,
	currency: string,
) {
	const code = currency.toUpperCase();

	if (!table || code === "EUR") return text;

	return text.replace(EUR_AMOUNT_PATTERN, (match) => {
		return findExactCurrencyValue(table, match, code) || match;
	});
}

export function buildMapBindContent({
	content,
	bonusBlock,
	table,
	currency,
}: {
	content: string;
	bonusBlock: string;
	table?: CurrencyTable;
	currency: string;
}) {
	const detectedBlock = detectMapBonusBlock(content);
	const cleanBonusBlock = bonusBlock.trim();

	if (!detectedBlock || !cleanBonusBlock) {
		return replaceMapCurrencyText(content, table, currency);
	}

	const lines = content.split(/\r?\n/);

	lines.splice(
		detectedBlock.start,
		detectedBlock.end - detectedBlock.start + 1,
		...cleanBonusBlock.split(/\r?\n/),
	);

	return replaceMapCurrencyText(lines.join("\n"), table, currency);
}
