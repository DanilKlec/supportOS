import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bind, BindTranslation } from "@/entities/bind";
import {
	createBindHistoryEntry,
	createId,
	normalizeTags,
	normalizeTranslations,
	slugify,
	uniqueIds,
	uniqueSlug,
	updateTranslation,
} from "./knowledge-mutation-helpers";

const OLD = "2025-01-01T00:00:00.000Z";
const NOW = "2026-02-03T04:05:06.000Z";

function translation(patch: Partial<BindTranslation> = {}): BindTranslation {
	return {
		language: "ru",
		title: "Заголовок",
		content: "Текст",
		updatedAt: OLD,
		...patch,
	};
}

function bind(id: string, slug: string): Bind {
	return {
		id,
		slug,
		categoryId: "c1",
		tags: ["a"],
		translations: [translation()],
		favorite: false,
		archived: false,
		createdAt: OLD,
		updatedAt: OLD,
	};
}

afterEach(() => {
	vi.useRealTimers();
});

describe("ids and slugs", () => {
	it("drops empty and repeated ids, keeping the first order", () => {
		expect(uniqueIds(["b", "", "a", "b"])).toEqual(["b", "a"]);
	});

	it("prefixes generated ids", () => {
		expect(createId("bind")).toMatch(/^bind-.+/);
		expect(createId("bind")).not.toBe(createId("bind"));
	});

	it("builds ASCII slugs and falls back to a timestamp", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(NOW));

		expect(slugify("  Crème Brûlée / FAQ!  ")).toBe("creme-brulee-faq");
		expect(slugify("Только кириллица")).toBe(`bind-${Date.now()}`);
	});

	it("adds a number until the slug is free, ignoring the bind being edited", () => {
		const binds = [bind("1", "faq"), bind("2", "faq-2")];

		expect(uniqueSlug("FAQ", binds)).toBe("faq-3");
		expect(uniqueSlug("FAQ", binds, "1")).toBe("faq");
		expect(uniqueSlug("Other", binds)).toBe("other");
	});
});

describe("normalizeTags", () => {
	it("trims, drops empty and repeated tags", () => {
		expect(normalizeTags([" vip ", "", "vip", "bonus "])).toEqual([
			"vip",
			"bonus",
		]);
		expect(normalizeTags()).toEqual([]);
	});
});

describe("normalizeTranslations", () => {
	it("adds the language when it is missing", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(NOW));

		expect(normalizeTranslations(undefined, "en", "Title", "Body")).toEqual([
			{ language: "en", title: "Title", content: "Body", updatedAt: NOW },
		]);
	});

	it("fills only empty fields of an existing language without touching the input", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(NOW));
		const input = [
			translation({ title: "", content: "Оставить" }),
			translation({ language: "en", updatedAt: "" }),
		];

		const result = normalizeTranslations(input, "ru", "Новый", "Заменить");

		expect(result).toEqual([
			{ language: "ru", title: "Новый", content: "Оставить", updatedAt: NOW },
			{ language: "en", title: "Заголовок", content: "Текст", updatedAt: NOW },
		]);
		expect(input[0]?.title).toBe("");
	});
});

describe("updateTranslation", () => {
	it("replaces given fields and keeps AI and agent notes of the old translation", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(NOW));
		const input = [
			translation({ aiGenerated: true, agentInstructions: "Только VIP" }),
		];

		expect(updateTranslation(input, "ru", undefined, "Новый текст")).toEqual([
			{
				language: "ru",
				title: "Заголовок",
				content: "Новый текст",
				updatedAt: NOW,
				aiGenerated: true,
				agentInstructions: "Только VIP",
			},
		]);
		expect(input[0]?.content).toBe("Текст");
	});

	it("appends a new language with empty defaults", () => {
		const result = updateTranslation([translation()], "de", "Titel");

		expect(result).toHaveLength(2);
		expect(result[1]).toMatchObject({
			language: "de",
			title: "Titel",
			content: "",
		});
	});
});

describe("createBindHistoryEntry", () => {
	it("snapshots slug, tags and translations as copies", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(NOW));
		const source = bind("1", "faq");
		const entry = createBindHistoryEntry(source);

		source.tags.push("b");
		(source.translations[0] as BindTranslation).content = "Изменено";

		expect(entry).toMatchObject({
			createdAt: NOW,
			slug: "faq",
			tags: ["a"],
			translations: [translation()],
		});
		expect(entry.id).toMatch(/^history-/);
	});
});
