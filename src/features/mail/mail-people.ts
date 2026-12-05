/**
 * Short form of an address header for lists: "Google <no-reply@x>" becomes
 * "Google", several recipients become their names joined by commas. An
 * address without a name stays as the address.
 */
export function mailPeople(value: string): string {
	const parts: string[] = [];
	let current = "";
	let quoted = false;
	let angle = false;
	for (const char of value) {
		if (char === '"') quoted = !quoted;
		else if (char === "<" && !quoted) angle = true;
		else if (char === ">" && !quoted) angle = false;
		if (char === "," && !quoted && !angle) {
			parts.push(current);
			current = "";
		} else current += char;
	}
	parts.push(current);
	return parts
		.map((part) => {
			const trimmed = part.trim();
			const match = /^(.*?)\s*<([^>]*)>$/.exec(trimmed);
			if (!match) return trimmed;
			const name = match[1]
				.trim()
				.replace(/^"(.*)"$/, "$1")
				.trim();
			return name || match[2].trim();
		})
		.filter(Boolean)
		.join(", ");
}
