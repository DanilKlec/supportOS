/** Trims a spreadsheet cell and drops Google Sheets' formula error marker. */
export function cleanSheetCell(value: string | undefined) {
	const text = (value ?? "").trim();

	if (!text || text === "#NAME?") return "";

	return text;
}

function detectDelimiter(text: string) {
	const firstLine = text.split(/\r?\n/, 1)[0] ?? "";

	return firstLine.includes("\t") ? "\t" : ",";
}

/**
 * Parses CSV, or TSV when the first line has a tab. A quote opens a quoted
 * cell only at the start of the cell, as in RFC 4180, so a stray quote such
 * as 5" in an unquoted cell stays text instead of swallowing the rest of the
 * row. Fully blank trailing rows are dropped.
 */
export function parseDelimited(text: string) {
	const delimiter = detectDelimiter(text);
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = "";
	let quoted = false;
	let cellStart = true;

	for (let index = 0; index < text.length; index += 1) {
		const char = text[index];
		const next = text[index + 1];

		if (quoted) {
			if (char === '"' && next === '"') {
				cell += '"';
				index += 1;
			} else if (char === '"') {
				quoted = false;
			} else {
				cell += char;
			}
			continue;
		}

		if (char === '"' && cellStart) {
			quoted = true;
			cellStart = false;
			continue;
		}

		if (char === delimiter) {
			row.push(cell);
			cell = "";
			cellStart = true;
			continue;
		}

		if (char === "\n" || char === "\r") {
			if (char === "\r" && next === "\n") {
				index += 1;
			}

			row.push(cell);
			rows.push(row);
			row = [];
			cell = "";
			cellStart = true;
			continue;
		}

		cell += char;
		cellStart = false;
	}

	row.push(cell);

	if (row.some((item) => item.trim())) {
		rows.push(row);
	}

	return rows;
}
