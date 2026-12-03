import { describe, expect, it } from "vitest";
import type { Bind, BindTranslation } from "@/entities/bind";
import type { CurrencyTable } from "@/services/bonus-tools.service";
import {
	buildMapBindContent,
	detectMapBonusBlock,
	isMapBindMaterial,
} from "./map-bind";

function translation(patch: Partial<BindTranslation> = {}): BindTranslation {
	return {
		language: "ru",
		title: "Пополнение",
		content: "",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...patch,
	};
}

function bind(patch: Partial<Bind> = {}): Bind {
	return {
		id: "b1",
		slug: "deposit",
		categoryId: "c1",
		tags: [],
		translations: [translation()],
		favorite: false,
		archived: false,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...patch,
	};
}

const table: CurrencyTable = {
	name: "Бонусы",
	currencies: ["EUR", "USD", "CAD"],
	rows: [
		{
			base: "€20",
			baseAmount: 20,
			values: { EUR: "€20", USD: "$22", CAD: "C$30" },
		},
		{ base: "€500", baseAmount: 500, values: { EUR: "€500", USD: "$550" } },
	],
};

const content = [
	"Здравствуйте!",
	"Бонус 100% до €500 и 50 FS",
	"Минимальный депозит 20 EUR",
	"",
	"Удачной игры",
].join("\n");

describe("isMapBindMaterial", () => {
	it("matches «мапа» in the slug, any title or a tag, ignoring case, ё and accents", () => {
		expect(isMapBindMaterial(bind({ slug: "МАПА" }), translation())).toBe(true);
		expect(isMapBindMaterial(bind(), translation({ title: "  Mapá " }))).toBe(
			true,
		);
		expect(isMapBindMaterial(bind({ tags: ["мапа"] }), translation())).toBe(
			true,
		);
		expect(
			isMapBindMaterial(
				bind({ translations: [translation(), translation({ title: "Мапа" })] }),
				translation(),
			),
		).toBe(true);
		expect(isMapBindMaterial(bind({ slug: "мапа-2" }), translation())).toBe(
			false,
		);
	});
});

describe("detectMapBonusBlock", () => {
	it("finds the bonus lines after the greeting and stops at the deposit instruction", () => {
		expect(detectMapBonusBlock(content)).toEqual({
			start: 1,
			end: 1,
			text: "Бонус 100% до €500 и 50 FS",
		});
	});

	it("extends the block over following non-empty lines", () => {
		expect(
			detectMapBonusBlock("Привет\n50 фриспинов\nна Book of Dead\n\nКонец"),
		).toEqual({ start: 1, end: 2, text: "50 фриспинов\nна Book of Dead" });
	});

	it("ignores a bonus-looking first line and falls back to the second non-empty line", () => {
		expect(detectMapBonusBlock("Bonus inside\n\nСпасибо\nПока")).toEqual({
			start: 2,
			end: 2,
			text: "Спасибо",
		});
		expect(detectMapBonusBlock("Одна строка")).toBeUndefined();
	});
});

describe("buildMapBindContent", () => {
	it("swaps the detected bonus block and keeps the rest", () => {
		expect(
			buildMapBindContent({
				content,
				bonusBlock: "  Бонус 50% до €20\nи 20 FS  ",
				currency: "EUR",
				table,
			}),
		).toBe(
			[
				"Здравствуйте!",
				"Бонус 50% до €20",
				"и 20 FS",
				"Минимальный депозит 20 EUR",
				"",
				"Удачной игры",
			].join("\n"),
		);
	});

	it("converts EUR amounts that have an exact row in the table", () => {
		expect(
			buildMapBindContent({ content, bonusBlock: "", currency: "usd", table }),
		).toBe(
			[
				"Здравствуйте!",
				"Бонус 100% до $550 и 50 FS",
				"Минимальный депозит $22",
				"",
				"Удачной игры",
			].join("\n"),
		);
	});

	it("leaves amounts without an exact match or currency value untouched", () => {
		const text = "Привет\nБонус до €25\nДепозит от €500";

		expect(
			buildMapBindContent({
				content: text,
				bonusBlock: "",
				currency: "CAD",
				table,
			}),
		).toBe(text);
		expect(
			buildMapBindContent({
				content: text,
				bonusBlock: "",
				currency: "BRL",
				table,
			}),
		).toBe(text);
		expect(
			buildMapBindContent({ content: text, bonusBlock: "", currency: "USD" }),
		).toBe(text);
	});
});
