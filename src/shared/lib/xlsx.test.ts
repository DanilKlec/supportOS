import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { isZipWorkbook, parseXlsxWorkbook } from "./xlsx";

interface ZipEntry {
	text: string;
	deflate?: boolean;
}

function writeUint16(target: Uint8Array, offset: number, value: number) {
	new DataView(target.buffer).setUint16(offset, value, true);
}

function writeUint32(target: Uint8Array, offset: number, value: number) {
	new DataView(target.buffer).setUint32(offset, value, true);
}

function concat(parts: Uint8Array[]) {
	const output = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
	let offset = 0;
	for (const part of parts) {
		output.set(part, offset);
		offset += part.length;
	}
	return output;
}

/** Builds a ZIP archive; entries marked `deflate` use method 8. */
function zip(entries: Record<string, string | ZipEntry>): ArrayBuffer {
	const encoder = new TextEncoder();
	const local: Uint8Array[] = [];
	const central: Uint8Array[] = [];
	let offset = 0;

	for (const [name, value] of Object.entries(entries)) {
		const entry = typeof value === "string" ? { text: value } : value;
		const nameBytes = encoder.encode(name);
		const raw = encoder.encode(entry.text);
		const data = entry.deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
		const method = entry.deflate ? 8 : 0;

		const header = new Uint8Array(30 + nameBytes.length);
		writeUint32(header, 0, 0x04034b50);
		writeUint16(header, 8, method);
		writeUint32(header, 18, data.length);
		writeUint32(header, 22, raw.length);
		writeUint16(header, 26, nameBytes.length);
		header.set(nameBytes, 30);

		const record = new Uint8Array(46 + nameBytes.length);
		writeUint32(record, 0, 0x02014b50);
		writeUint16(record, 10, method);
		writeUint32(record, 20, data.length);
		writeUint32(record, 24, raw.length);
		writeUint16(record, 28, nameBytes.length);
		writeUint32(record, 42, offset);
		record.set(nameBytes, 46);

		local.push(header, data);
		central.push(record);
		offset += header.length + data.length;
	}

	const directory = concat(central);
	const end = new Uint8Array(22);
	writeUint32(end, 0, 0x06054b50);
	writeUint16(end, 8, central.length);
	writeUint16(end, 10, central.length);
	writeUint32(end, 12, directory.length);
	writeUint32(end, 16, offset);

	const bytes = concat([...local, directory, end]);
	return bytes.buffer as ArrayBuffer;
}

const RELS_TYPE =
	"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet";

function workbook(
	sheets: { name: string; id: string; target: string; state?: string }[],
	options: { deflate?: boolean; sharedStrings?: string[] } = {},
	extra: Record<string, string | ZipEntry> = {},
) {
	const wrap = (text: string) => ({ text, deflate: options.deflate });
	const files: Record<string, string | ZipEntry> = {
		"xl/workbook.xml": wrap(
			`<workbook xmlns:r="r"><sheets>${sheets
				.map(
					(sheet, index) =>
						`<sheet name="${sheet.name}" sheetId="${index + 1}" r:id="${sheet.id}"${
							sheet.state ? ` state="${sheet.state}"` : ""
						}/>`,
				)
				.join("")}</sheets></workbook>`,
		),
		"xl/_rels/workbook.xml.rels": wrap(
			`<Relationships>${sheets
				.map(
					(sheet) =>
						`<Relationship Id="${sheet.id}" Type="${RELS_TYPE}" Target="${sheet.target}"/>`,
				)
				.join(
					"",
				)}<Relationship Id="rStyles" Type="http://x/styles" Target="styles.xml"/></Relationships>`,
		),
		...extra,
	};

	if (options.sharedStrings) {
		files["xl/sharedStrings.xml"] = wrap(
			`<sst>${options.sharedStrings.map((s) => `<si>${s}</si>`).join("")}</sst>`,
		);
	}

	return zip(files);
}

describe("isZipWorkbook", () => {
	it("recognises the ZIP signature and rejects other content", () => {
		expect(isZipWorkbook(zip({ "a.txt": "a" }))).toBe(true);
		expect(isZipWorkbook(new TextEncoder().encode("a,b\n1,2").buffer)).toBe(
			false,
		);
		expect(isZipWorkbook(new ArrayBuffer(2))).toBe(false);
	});
});

describe("parseXlsxWorkbook", () => {
	it("reads shared, inline, boolean and numeric cells from deflated parts", async () => {
		const bytes = workbook(
			[{ name: "Bonuses", id: "rId1", target: "worksheets/sheet1.xml" }],
			{
				deflate: true,
				sharedStrings: [
					"<t>Project</t>",
					'<r><t xml:space="preserve">Welcome </t></r><r><t>&amp; more</t></r>',
				],
			},
			{
				"xl/worksheets/sheet1.xml": {
					deflate: true,
					text: `<worksheet><sheetData>
						<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Min &lt;deposit&gt;</t></is></c></row>
						<row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>25.5</v></c><c r="C2" t="b"><v>1</v></c><c r="D2" t="b"><v>0</v></c></row>
					</sheetData></worksheet>`,
				},
			},
		);

		await expect(parseXlsxWorkbook(bytes)).resolves.toEqual([
			{
				sheetId: "1",
				title: "Bonuses",
				rows: [
					["Project", "Min <deposit>"],
					["Welcome & more", "25.5", "TRUE", "FALSE"],
				],
			},
		]);
	});

	it("places cells by their column reference and trims blank cells and rows", async () => {
		const bytes = workbook(
			[
				{
					name: "Gaps",
					id: "rId1",
					target: "/xl/worksheets/../worksheets/gaps.xml",
				},
			],
			{},
			{
				"xl/worksheets/gaps.xml": `<worksheet><sheetData>
					<row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="C1" t="inlineStr"><is><t>c</t></is></c><c r="D1" t="inlineStr"><is><t>  </t></is></c></row>
					<row r="2"><c r="A2" t="inlineStr"><is><t>#NAME?</t></is></c><c r="B2"/></row>
					<row r="3"><c r="AA3"><v>7</v></c></row>
				</sheetData></worksheet>`,
			},
		);

		const [sheet] = await parseXlsxWorkbook(bytes);
		const [first, third] = sheet?.rows ?? [];

		expect(sheet?.rows).toHaveLength(2);
		expect(first).toHaveLength(3);
		expect(first?.[0]).toBe("a");
		expect(first?.[1]).toBeUndefined();
		expect(first?.[2]).toBe("c");
		expect(third).toHaveLength(27);
		expect(third?.[26]).toBe("7");
	});

	it("lets the caller decide what counts as a blank cell", async () => {
		const bytes = workbook(
			[{ name: "Emoji", id: "rId1", target: "worksheets/sheet1.xml" }],
			{},
			{
				"xl/worksheets/sheet1.xml": `<worksheet><sheetData>
					<row r="1"><c r="A1" t="inlineStr"><is><t>x</t></is></c><c r="B1" t="inlineStr"><is><t>🔥</t></is></c></row>
					<row r="2"><c r="A2" t="inlineStr"><is><t>🔥</t></is></c></row>
				</sheetData></worksheet>`,
			},
		);
		const emojiIsBlank = (value: string | undefined) =>
			!(value ?? "").replace(/\p{Extended_Pictographic}/gu, "").trim();

		const [byDefault] = await parseXlsxWorkbook(bytes);
		const [custom] = await parseXlsxWorkbook(bytes, emojiIsBlank);

		expect(byDefault?.rows).toEqual([["x", "🔥"], ["🔥"]]);
		expect(custom?.rows).toEqual([["x"]]);
	});

	it("skips hidden sheets and sheets whose part is missing", async () => {
		const bytes = workbook(
			[
				{ name: "Visible", id: "rId1", target: "worksheets/a.xml" },
				{
					name: "Hidden",
					id: "rId2",
					target: "worksheets/b.xml",
					state: "hidden",
				},
				{ name: "Missing", id: "rId3", target: "worksheets/none.xml" },
			],
			{},
			{
				"xl/worksheets/a.xml": "<worksheet><sheetData/></worksheet>",
				"xl/worksheets/b.xml": "<worksheet><sheetData/></worksheet>",
			},
		);

		const sheets = await parseXlsxWorkbook(bytes);

		expect(sheets.map((sheet) => sheet.title)).toEqual(["Visible"]);
		expect(sheets[0]?.rows).toEqual([]);
	});

	it("rejects archives that are not workbooks or are damaged", async () => {
		await expect(parseXlsxWorkbook(zip({ "a.txt": "a" }))).rejects.toThrow(
			"В XLSX нет сведений о книге",
		);
		await expect(
			parseXlsxWorkbook(new TextEncoder().encode("not a zip").buffer),
		).rejects.toThrow("Некорректный архив XLSX");

		const stored = new Uint8Array(zip({ "xl/workbook.xml": "<workbook/>" }));
		const centralStart = stored.length - 22 - (46 + "xl/workbook.xml".length);
		const broken = stored.slice();
		broken[centralStart + 10] = 12;
		await expect(parseXlsxWorkbook(broken.buffer)).rejects.toThrow(
			"Неподдерживаемый метод сжатия XLSX 12",
		);
	});
});
