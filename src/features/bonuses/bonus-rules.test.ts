import { afterEach, describe, expect, it, vi } from "vitest";
import {
	type BonusRule,
	type CurrencyTable,
	DEFAULT_BONUS_TOOLS_SHEET_URL,
	normalizeBonusToolsSearch,
} from "@/services/bonus-tools.service";
import {
	createEmptyBonusToolsData,
	createRuleFromDraft,
	formatCell,
	getRuleAmount,
	getRuleFieldValue,
	getRuleSearchScore,
	getTableByName,
	toRuleDraft,
} from "./bonus-rules";

function rule(patch: Partial<BonusRule> = {}): BonusRule {
	const base = {
		id: "b2c-bet",
		group: "B2C",
		site: "Bet Star",
		welcomeWager: "35x",
		welcomeMaxWin: "",
		noDeposit: "",
		retentionWager: "",
		retentionMaxWin: "",
		events: "",
		map: "",
		note: "",
		...patch,
	};

	return {
		searchText: normalizeBonusToolsSearch(
			[base.group, base.site, base.welcomeWager, base.events, base.note].join(
				" ",
			),
		),
		...base,
	};
}

afterEach(() => {
	vi.useRealTimers();
});

describe("getRuleSearchScore", () => {
	it("returns 0 for an empty query and -1 when any token misses", () => {
		expect(getRuleSearchScore(rule(), "  ")).toBe(0);
		expect(getRuleSearchScore(rule(), "bet casino")).toBe(-1);
	});

	it("ranks an exact project name above a word, a short prefix and a substring", () => {
		const exactSite = rule({ site: "Vavada" });
		const word = rule({ site: "Bet Star", note: "vavada partner" });
		const substring = rule({ site: "Bet Star", note: "vavadaclub" });

		expect(getRuleSearchScore(exactSite, "Vavada")).toBe(150);
		expect(getRuleSearchScore(word, "vavada")).toBe(100);
		expect(getRuleSearchScore(substring, "vavada")).toBe(10);
		expect(getRuleSearchScore(rule({ group: "GZ" }), "gz bet")).toBe(200);
		expect(getRuleSearchScore(rule({ welcomeWager: "40x" }), "40")).toBe(70);
	});

	it("matches tokens of two letters or fewer only against whole words or short prefixes", () => {
		const item = rule({ group: "CS", site: "Bet Star", note: "cashback" });

		expect(getRuleSearchScore(item, "cs")).toBe(100);
		expect(getRuleSearchScore(item, "ca")).toBe(-1);
		expect(getRuleSearchScore(item, "st")).toBe(70);
	});

	it("ignores accents, ё and punctuation in the query", () => {
		const item = rule({ site: "Ёлка", note: "Café-bonus" });

		expect(getRuleSearchScore(item, "елка")).toBe(150);
		expect(getRuleSearchScore(item, "cafe")).toBeGreaterThan(0);
	});
});

describe("createRuleFromDraft", () => {
	it("trims every field, builds the search text and a unique id", () => {
		const existing = [
			rule({ id: "b2c-new-site" }),
			rule({ id: "b2c-new-site-2" }),
		];
		const created = createRuleFromDraft({
			draft: {
				...toRuleDraft(),
				group: " B2C ",
				site: " New Site ",
				note: " VIP ",
			},
			rules: existing,
		});

		expect(created).toMatchObject({
			id: "b2c-new-site-3",
			group: "B2C",
			site: "New Site",
			note: "VIP",
			searchText: "b2c new site vip",
		});
	});

	it("keeps the given id when editing and falls back to a timestamp id", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-01-02T03:04:05.000Z"));

		expect(
			createRuleFromDraft({ draft: toRuleDraft(rule()), rules: [], id: "keep" })
				.id,
		).toBe("keep");
		expect(createRuleFromDraft({ draft: toRuleDraft(), rules: [] }).id).toBe(
			`bonus-rule-${Date.now()}`,
		);
	});
});

describe("toRuleDraft", () => {
	it("copies only the editable fields and starts empty without a rule", () => {
		const draft = toRuleDraft(rule({ projectId: "p1" }));

		expect(draft).not.toHaveProperty("id");
		expect(draft).not.toHaveProperty("projectId");
		expect(draft.site).toBe("Bet Star");
		expect(Object.values(toRuleDraft()).every((value) => value === "")).toBe(
			true,
		);
		expect(toRuleDraft()).not.toBe(toRuleDraft());
	});
});

describe("small helpers", () => {
	const tables: CurrencyTable[] = [
		{ name: "Main", currencies: [], rows: [] },
		{ name: "VIP", currencies: [], rows: [] },
	];

	it("finds a table by name or falls back to the first", () => {
		expect(getTableByName(tables, "VIP")?.name).toBe("VIP");
		expect(getTableByName(tables, "Other")?.name).toBe("Main");
		expect(getTableByName([], "VIP")).toBeUndefined();
	});

	it("defaults the amount to 50, shows a dash for empty cells and reads string fields", () => {
		expect(getRuleAmount()).toBe("50");
		expect(getRuleAmount(rule({ noDeposit: "20 EUR" }))).toBe("20 EUR");
		expect(formatCell("  ")).toBe("-");
		expect(formatCell(" 35x ")).toBe("35x");
		expect(getRuleFieldValue(rule(), "projectId")).toBe("");
		expect(getRuleFieldValue(rule(), "site")).toBe("Bet Star");
	});

	it("creates empty data for a source, using the default sheet when blank", () => {
		expect(createEmptyBonusToolsData("  ")).toMatchObject({
			sourceUrl: DEFAULT_BONUS_TOOLS_SHEET_URL,
			rules: [],
			currencyTables: [],
			warnings: [],
		});
		expect(createEmptyBonusToolsData(" https://x ").sourceUrl).toBe(
			"https://x",
		);
	});
});
