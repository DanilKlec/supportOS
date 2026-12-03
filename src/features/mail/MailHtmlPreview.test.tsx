// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MailHtmlPreview, plainFromMailPreview } from "./MailHtmlPreview";

afterEach(cleanup);

function previewDocument(html: string) {
	render(<MailHtmlPreview html={html} />);
	const frame = screen.getByTitle("Предпросмотр HTML-письма");
	return { frame, srcDoc: frame.getAttribute("srcdoc") ?? "" };
}

describe("MailHtmlPreview", () => {
	it("removes active content, event handlers and links", () => {
		const { frame, srcDoc } = previewDocument(
			'<p onclick="steal()">Текст</p><script>alert(1)</script><iframe src="https://x.example"></iframe><form><input></form><svg><a href="javascript:1"></a></svg><a href="https://site.example/" ping="https://t.example">Ссылка</a><style>p{}</style>',
		);
		expect(srcDoc).toContain("<p>Текст</p>");
		expect(srcDoc).toContain("<a>Ссылка</a>");
		for (const forbidden of [
			"onclick",
			"alert(1)",
			"x.example",
			"<form",
			"<input",
			"<svg",
			"javascript:",
			"href=",
			"ping=",
			"p{}",
		])
			expect(srcDoc).not.toContain(forbidden);
		expect(frame.getAttribute("sandbox")).toBe("");
		expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
	});

	it("keeps only HTTPS images and blocks them until the reader asks", () => {
		const { frame, srcDoc } = previewDocument(
			'<img src="https://img.example/a.png" srcset="https://img.example/b.png 2x"><img src="http://plain.example/b.png"><div background="data:image/png;base64,AAAA">x</div><div background="https://img.example/bg.png">y</div>',
		);
		expect(srcDoc).toContain('<img src="https://img.example/a.png">');
		expect(srcDoc).not.toContain("srcset");
		expect(srcDoc).not.toContain("plain.example");
		expect(srcDoc).not.toContain("data:image");
		expect(srcDoc).toContain(
			'<div background="https://img.example/bg.png">y</div>',
		);
		expect(srcDoc).toContain("img-src 'none'");

		const toggle = screen.getByRole("button", { name: "Показать изображения" });
		expect(toggle.getAttribute("aria-pressed")).toBe("false");
		fireEvent.click(toggle);
		expect(frame.getAttribute("srcdoc")).toContain("img-src https:");
		expect(
			screen
				.getByRole("button", { name: "Скрыть изображения" })
				.getAttribute("aria-pressed"),
		).toBe("true");
	});

	it("hides the image toggle for text-only mail", () => {
		previewDocument("<p>Только текст</p>");
		expect(screen.queryByRole("button")).toBeNull();
	});

	it("locks the preview document with a restrictive CSP", () => {
		const { srcDoc } = previewDocument("<p>x</p>");
		expect(srcDoc).toContain("default-src 'none'");
		expect(srcDoc).toContain("script-src 'none'");
		expect(srcDoc).toContain("form-action 'none'");
		expect(srcDoc).toContain("base-uri 'none'");
	});
});

describe("plainFromMailPreview", () => {
	it("returns visible text and spells out safe link targets", () => {
		expect(
			plainFromMailPreview(
				'<p>Привет</p><a href="https://site.example/">сайт</a> <a href="mailto:help@example.com">почта</a> <a href="javascript:alert(1)">плохая</a><script>secret()</script>',
			),
		).toBe(
			"Приветсайт (https://site.example/) почта (mailto:help@example.com) плохая",
		);
	});
});
