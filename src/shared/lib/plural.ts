import { plural } from "@/shared/i18n";

/**
 * Noun form for a count: one (1, 21), few (2–4, 22–24) or many
 * (0, 5–20, 25…). Returns "<count> <form>". In English the "one" and "many"
 * forms are translated and picked by the English rule.
 */
export function pluralRu(
	count: number,
	one: string,
	few: string,
	many: string,
): string {
	return plural(count, one, few, many);
}
