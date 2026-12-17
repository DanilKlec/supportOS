// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { translatorService } from "@/services/translator.service";
import {
	needsTranslation,
	translateContent,
	translationTargets,
} from "./content-translation";

afterEach(() => {
	vi.restoreAllMocks();
	localStorage.clear();
});

describe("content translation", () => {
	it("translates only Russian text for agents who chose English", () => {
		expect(needsTranslation("Не пришёл вывод", "en")).toBe(true);
		expect(needsTranslation("Withdrawal missing", "en")).toBe(false);
		expect(needsTranslation("Не пришёл вывод", "ru")).toBe(false);
		expect(needsTranslation("  ", "en")).toBe(false);
	});

	it("asks the translator once and keeps the result", async () => {
		const translate = vi
			.spyOn(translatorService, "translate")
			.mockResolvedValue({
				text: "Withdrawal not received",
				fromLanguage: "ru",
				toLanguage: "en",
				model: "test",
			});
		const [first, second] = await Promise.all([
			translateContent("Не пришёл вывод"),
			translateContent("Не пришёл вывод"),
		]);
		expect(first).toBe("Withdrawal not received");
		expect(second).toBe(first);
		expect(await translateContent("Не пришёл вывод")).toBe(first);
		expect(translate).toHaveBeenCalledTimes(1);
		expect(translate.mock.calls[0][0]).toMatchObject({
			fromLanguage: "ru",
			toLanguage: "en",
		});
	});
});

describe("translationTargets", () => {
	it("offers Russian and English, the interface language first", () => {
		expect(translationTargets("Hola, no me llegó el retiro", "ru")).toEqual([
			"ru",
			"en",
		]);
		expect(translationTargets("Hola, no me llegó el retiro", "en")).toEqual([
			"en",
			"ru",
		]);
	});

	it("does not offer Russian for Russian text", () => {
		expect(translationTargets("Не пришёл вывод", "ru")).toEqual(["en"]);
	});

	it("offers nothing for empty text", () => {
		expect(translationTargets("  ", "ru")).toEqual([]);
		expect(translationTargets(null, "en")).toEqual([]);
	});
});
