// Variable names may use Latin or Cyrillic letters, digits, spaces, dots, dashes and underscores.
const NAME = "[\\p{L}\\p{N}_. -]+";
const BRACED_VARIABLE_PATTERN = new RegExp(`\\{(${NAME})\\}`, "gu");
const HASH_VARIABLE_PATTERN = new RegExp(`##(${NAME})##`, "gu");
const VARIABLE_PATTERN = new RegExp(`\\{(${NAME})\\}|##(${NAME})##`, "gu");

export function extractTemplateVariables(content: string) {
	return Array.from(content.matchAll(VARIABLE_PATTERN), (match) =>
		(match[1] ?? match[2] ?? "").trim(),
	).filter((value, index, values) => value && values.indexOf(value) === index);
}

/** Every variable occurrence in order, with its position in the text. */
export function findTemplateVariables(content: string) {
	return Array.from(content.matchAll(VARIABLE_PATTERN), (match) => ({
		name: (match[1] ?? match[2] ?? "").trim(),
		start: match.index,
		end: match.index + match[0].length,
	})).filter(({ name }) => name);
}

export function applyTemplateVariables(
	content: string,
	values: Record<string, string>,
) {
	return content
		.replace(BRACED_VARIABLE_PATTERN, (match, variableName: string) => {
			const value = values[variableName.trim()];

			return value === undefined || value === "" ? match : value;
		})
		.replace(HASH_VARIABLE_PATTERN, (match, variableName: string) => {
			const value = values[variableName.trim()];

			return value === undefined || value === "" ? match : value;
		});
}
