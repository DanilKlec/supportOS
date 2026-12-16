/**
 * The first note of a ticket created in SupportOS, read back into its parts:
 * the ticket's fields, the player's attached messages and the details.
 */
export type SourceQuote = {
	from: string;
	at: string;
	where: string;
	text: string;
};
export type SourceNote = {
	fields: [string, string][];
	quotes: SourceQuote[];
	details: string;
	sourceUrl: string | null;
};

const marker =
	/^(Идентификатор запроса SupportOS|Создал в SupportOS|Источник в SupportOS):/m;
const quoteHead = /^— (.+?)(?: · (.+?))? \((чат|письмо)\):$/;
const hidden = new Set(["Идентификатор запроса SupportOS"]);

export function parseSourceNote(body: string): SourceNote | null {
	// Messages added to an existing ticket start right with the player's messages.
	if (!marker.test(body) && !/^Обращение игрока:\n— /.test(body)) return null;
	const lines = body.replaceAll("\r", "").split("\n");
	const note: SourceNote = {
		fields: [],
		quotes: [],
		details: "",
		sourceUrl: null,
	};
	let index = 0;
	for (; index < lines.length; index += 1) {
		const line = lines[index];
		if (line === "Обращение игрока:" || line === "Подробности:") break;
		const match = /^([^:]{1,80}):\s?(.*)$/.exec(line);
		if (!match) continue;
		const [, label, value] = match;
		if (label === "Источник в SupportOS") note.sourceUrl = value.trim();
		else if (!hidden.has(label) && value.trim())
			note.fields.push([label, value.trim()]);
	}
	if (lines[index] === "Обращение игрока:") {
		index += 1;
		for (; index < lines.length; index += 1) {
			const line = lines[index];
			const head = quoteHead.exec(line);
			if (head) {
				note.quotes.push({
					from: head[1],
					at: head[2] ?? "",
					where: head[3],
					text: "",
				});
				continue;
			}
			const current = note.quotes.at(-1);
			if (current && (line.startsWith("> ") || line === ">")) {
				current.text += `${current.text ? "\n" : ""}${line.slice(2)}`;
				continue;
			}
			break;
		}
	}
	if (lines[index] === "Подробности:")
		note.details = lines
			.slice(index + 1)
			.join("\n")
			.trim();
	return note;
}
