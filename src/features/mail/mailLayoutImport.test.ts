// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { defaultMailLayout } from "../../../shared/mail-layout.js";
import { editMailHtmlBlock, importMailLayout } from "./mailLayoutImport";

describe("importMailLayout", () => {
	it("turns plain headings, paragraphs and rules into editable blocks", () => {
		const layout = importMailLayout(
			"<h1>Привет</h1><p>Первая строка<br>Вторая</p><hr>",
		);
		expect({ ...layout, blocks: [] }).toEqual({
			...defaultMailLayout,
			frame: "source",
			blocks: [],
		});
		expect(layout.blocks.map(({ type, text }) => ({ type, text }))).toEqual([
			{ type: "heading", text: "Привет" },
			{ type: "text", text: "Первая строка\nВторая" },
			{ type: "divider", text: "" },
		]);
		const ids = layout.blocks.map((block) => block.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it("keeps styled or nested sections as HTML blocks with a text summary", () => {
		const layout = importMailLayout(
			'<p style="color:red">Красный</p><table><tr><td>  Ячейка   один </td></tr></table>',
		);
		expect(layout.blocks).toHaveLength(2);
		expect(layout.blocks[0]).toMatchObject({
			type: "html",
			text: "Красный",
			html: '<p style="color:red">Красный</p>',
		});
		expect(layout.blocks[1]).toMatchObject({
			type: "html",
			text: "Ячейка один",
		});
		expect(layout.blocks[1].html).toContain("<table>");
	});

	it("treats a paragraph with inline markup as HTML", () => {
		const [block] = importMailLayout("<p>Жирный <b>текст</b></p>").blocks;
		expect(block).toMatchObject({ type: "html", text: "Жирный текст" });
	});

	it("groups inline content between sections and drops comments", () => {
		const layout = importMailLayout(
			"<!-- шапка -->Начало <a href='https://example.com'>ссылка</a><p>Абзац</p>хвост",
		);
		expect(layout.blocks.map((block) => block.type)).toEqual([
			"html",
			"text",
			"html",
		]);
		expect(layout.blocks[0].html).toBe(
			'Начало <a href="https://example.com">ссылка</a>',
		);
		expect(layout.blocks[0].html).not.toContain("шапка");
		expect(layout.blocks[2].html).toBe("хвост");
	});

	it("rejects code without content", () => {
		expect(() => importMailLayout("   <!-- только комментарий -->  ")).toThrow(
			"В коде нет содержимого письма.",
		);
	});

	it("limits the summary to 120 characters", () => {
		const [block] = importMailLayout(`<div>${"а".repeat(200)}</div>`).blocks;
		expect(block.text).toHaveLength(120);
	});
});

describe("editMailHtmlBlock", () => {
	it("lists text, links, images and alt text with numbered labels", () => {
		const editor = editMailHtmlBlock(
			'<p>  Первый  </p><a href="https://a.example/">Ссылка</a><img src="https://img.example/1.png" alt="Лого"><p>Второй</p>',
		);
		expect(
			editor.fields.map(({ kind, label, value }) => [kind, label, value]),
		).toEqual([
			["text", "Текст 1", "Первый"],
			["link", "Адрес ссылки 1", "https://a.example/"],
			["text", "Текст 2", "Ссылка"],
			["image", "Адрес изображения 1", "https://img.example/1.png"],
			["alt", "Описание изображения 1", "Лого"],
			["text", "Текст 3", "Второй"],
		]);
	});

	it("keeps surrounding whitespace when text changes, except inside pre", () => {
		const editor = editMailHtmlBlock("<p>  Старый  </p><pre>  код  </pre>");
		expect(editor.fields[1].value).toBe("  код  ");
		expect(editor.change(0, "Новый")).toEqual({
			html: "<p>  Новый  </p><pre>  код  </pre>",
			text: "Новый код",
		});
		expect(editor.change(1, "x").html).toBe("<p>  Новый  </p><pre>x</pre>");
		expect(editor.fields[0].value).toBe("Новый");
	});

	it("removes an emptied link but keeps an empty alt attribute", () => {
		const editor = editMailHtmlBlock(
			'<a href="https://a.example/">a</a><img src="https://i.example/x.png" alt="x">',
		);
		const link = editor.fields.findIndex((field) => field.kind === "link");
		const alt = editor.fields.findIndex((field) => field.kind === "alt");
		editor.change(link, "");
		const { html } = editor.change(alt, "");
		expect(html).toBe('<a>a</a><img src="https://i.example/x.png" alt="">');
	});

	it("edits background attributes and CSS background images safely", () => {
		const editor = editMailHtmlBlock(
			'<td background="https://old.example/bg.png" style="color:red; background-image: url(\'https://old.example/bg.png\')">x</td>',
		);
		const index = editor.fields.findIndex(
			(field) => field.kind === "background",
		);
		expect(editor.fields[index]).toMatchObject({
			label: "Адрес фона 1",
			value: "https://old.example/bg.png",
		});

		const updated = editor.change(index, "https://new.example/a(1).png");
		expect(updated.html).toContain(
			'background="https://new.example/a%281%29.png"',
		);
		expect(updated.html).toContain(
			"background-image: url(&quot;https://new.example/a%281%29.png&quot;)",
		);

		const cleared = editor.change(index, "javascript:alert(1)");
		expect(cleared.html).not.toContain("background=");
		expect(cleared.html).not.toContain("javascript");
		expect(cleared.html).toContain("background-image: none");
	});

	it("reads double-quoted and unquoted CSS background URLs", () => {
		for (const declaration of [
			'background-image:url("https://q.example/a.png")',
			"background-image:url(https://q.example/a.png)",
		]) {
			const editor = editMailHtmlBlock(`<div style='${declaration}'>x</div>`);
			expect(
				editor.fields.find((field) => field.kind === "background")?.value,
			).toBe("https://q.example/a.png");
		}
	});
});
