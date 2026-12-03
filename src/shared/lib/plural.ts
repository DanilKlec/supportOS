const rules = new Intl.PluralRules("ru-RU");

/**
 * Russian noun form for a count: one (1, 21), few (2–4, 22–24) or many
 * (0, 5–20, 25…). Returns "<count> <form>".
 */
export function pluralRu(
	count: number,
	one: string,
	few: string,
	many: string,
): string {
	const rule = rules.select(count);
	const form = rule === "one" ? one : rule === "few" ? few : many;
	return `${count} ${form}`;
}
