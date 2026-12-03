import { describe, expect, it } from "vitest";
import { cleanSheetCell, parseDelimited } from "./delimited";

describe("parseDelimited", () => {
	it("parses CSV with quoted delimiters, escaped quotes and line breaks", () => {
		expect(
			parseDelimited('a,"b, c","say ""hi""","line 1\nline 2"\r\nd,e,f,g\n'),
		).toEqual([
			["a", "b, c", 'say "hi"', "line 1\nline 2"],
			["d", "e", "f", "g"],
		]);
	});

	it("switches to TSV when the first line has a tab", () => {
		expect(parseDelimited("a\tb,c\n1\t2")).toEqual([
			["a", "b,c"],
			["1", "2"],
		]);
	});

	it("keeps a stray quote inside an unquoted cell as text", () => {
		expect(parseDelimited('Monitor 27" 4K\tyes\nnext\trow')).toEqual([
			['Monitor 27" 4K', "yes"],
			["next", "row"],
		]);
		expect(parseDelimited('5" screen,ok\nb,c')).toEqual([
			['5" screen', "ok"],
			["b", "c"],
		]);
	});

	it("keeps empty cells and drops a blank last row", () => {
		expect(parseDelimited(",x,\n\n")).toEqual([["", "x", ""], [""]]);
		expect(parseDelimited("")).toEqual([]);
	});
});

describe("cleanSheetCell", () => {
	it("trims values and drops the #NAME? formula error", () => {
		expect(cleanSheetCell("  text ")).toBe("text");
		expect(cleanSheetCell("#NAME?")).toBe("");
		expect(cleanSheetCell(undefined)).toBe("");
	});
});
