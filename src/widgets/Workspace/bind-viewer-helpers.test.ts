import { describe, expect, it } from "vitest";
import type { Bind, BindTranslation } from "@/entities/bind";
import type { CheckIssue } from "@/services/answer-assistant.service";
import {
	getCopyWarnings,
	getLanguageName,
	getQualityIssues,
	getTranslation,
} from "./bind-viewer-helpers";

function translation(language: string, content = "Текст"): BindTranslation {
	return {
		language,
		title: `${language} title`,
		content,
		updatedAt: "2026-01-01T00:00:00.000Z",
	};
}

function bind(patch: Partial<Bind> = {}): Bind {
	return {
		id: "b1",
		slug: "welcome",
		categoryId: "c1",
		tags: ["bonus"],
		translations: ["ru", "en", "de", "pt", "el"].map((code) =>
			translation(code, `Текст ${code}`),
		),
		favorite: false,
		archived: false,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...patch,
	};
}

describe("getTranslation", () => {
	it("prefers the asked language, then Russian, English and the first one", () => {
		const item = bind({
			translations: [translation("de"), translation("en"), translation("ru")],
		});

		expect(getTranslation(item, "en").language).toBe("en");
		expect(getTranslation(item, "pt").language).toBe("ru");
		expect(
			getTranslation(
				bind({ translations: [translation("de"), translation("en")] }),
				"pt",
			).language,
		).toBe("en");
		expect(
			getTranslation(bind({ translations: [translation("el")] }), "pt")
				.language,
		).toBe("el");
	});

	it("returns an empty translation titled by the slug when there are none", () => {
		expect(getTranslation(bind({ translations: [] }), "de")).toMatchObject({
			language: "de",
			title: "welcome",
			content: "",
		});
	});
});

describe("getLanguageName", () => {
	it("names the supported languages and echoes unknown codes", () => {
		expect(getLanguageName("el")).toBe("Греческий");
		expect(getLanguageName("tr")).toBe("tr");
	});
});

describe("getQualityIssues", () => {
	it("reports nothing for a complete, unique bind", () => {
		expect(getQualityIssues(bind(), [bind()])).toEqual([]);
	});

	it("lists missing languages, missing tags and long text", () => {
		const item = bind({
			tags: [],
			translations: [
				translation("ru", "x".repeat(1201)),
				translation("en", "   "),
			],
		});

		expect(getQualityIssues(item, [item])).toEqual([
			"Нет переводов: EN, DE, PT, EL",
			"Нет тегов",
			"Длинный текст",
		]);
	});

	it("flags a duplicate of another active bind, ignoring case and spacing", () => {
		const item = bind();
		const twin = bind({
			id: "b2",
			translations: [translation("en", "  ТЕКСТ   ru ")],
		});

		expect(getQualityIssues(item, [item, twin])).toEqual([
			"Возможный дубликат",
		]);
		expect(getQualityIssues(item, [item, { ...twin, archived: true }])).toEqual(
			[],
		);
	});
});

describe("getCopyWarnings", () => {
	it("keeps errors and the warnings that matter before copying", () => {
		const issues: CheckIssue[] = [
			{ id: "tone", severity: "error", title: "", detail: "" },
			{ id: "placeholders", severity: "warning", title: "", detail: "" },
			{ id: "style", severity: "warning", title: "", detail: "" },
			{ id: "length", severity: "ok", title: "", detail: "" },
		];

		expect(getCopyWarnings(issues).map((issue) => issue.id)).toEqual([
			"tone",
			"placeholders",
			"length",
		]);
	});
});
