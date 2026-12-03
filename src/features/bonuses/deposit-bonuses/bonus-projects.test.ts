import { describe, expect, it } from "vitest";
import type { BonusProject, DepositBonus } from "@/entities/bonus";
import { getSearchTokens } from "./bonus-presentation";
import {
	hasBonusContentChanged,
	mergeCatalogProjects,
	rankProjectsBySearch,
} from "./bonus-projects";

function bonus(patch: Partial<DepositBonus> = {}): DepositBonus {
	return {
		id: "b1",
		name: "Welcome",
		content: "100% up to 500",
		minDepositAmount: 20,
		minDepositCurrency: "EUR",
		translations: [{ language: "en", content: "100% up to 500" }],
		order: 0,
		...patch,
	} as DepositBonus;
}

function project(patch: Partial<BonusProject> = {}): BonusProject {
	return {
		id: "p1",
		name: "Bet Star",
		slug: "bet-star",
		bonuses: [],
		updatedAt: "2026-01-01",
		...patch,
	};
}

describe("mergeCatalogProjects", () => {
	it("returns the bonus data as is when the catalog is empty", () => {
		const data = [project()];

		expect(mergeCatalogProjects(data, [])).toBe(data);
	});

	it("lists every catalog project, matching data by id and then by slug", () => {
		const byId = project({
			id: "cat-1",
			name: "Old name",
			bonuses: [bonus()],
			sheetId: "s1",
			sourceUrl: "https://sheet",
		});
		const bySlug = project({
			id: "legacy-2",
			slug: "VAVADA",
			bonuses: [bonus({ id: "b2" })],
		});

		const merged = mergeCatalogProjects(
			[byId, bySlug],
			[
				{ id: "cat-1", name: "Bet Star", slug: "bet-star" },
				{ id: "cat-2", name: "Vavada", slug: "vavada" },
				{ id: "cat-3", name: "Empty", slug: "empty" },
			],
		);

		expect(merged).toEqual([
			{
				id: "cat-1",
				name: "Old name",
				slug: "bet-star",
				bonuses: [bonus()],
				updatedAt: "2026-01-01",
				sheetId: "s1",
				sourceUrl: "https://sheet",
			},
			{
				id: "cat-2",
				name: "Bet Star",
				slug: "vavada",
				bonuses: [bonus({ id: "b2" })],
				updatedAt: "2026-01-01",
			},
			{ id: "cat-3", name: "Empty", slug: "empty", bonuses: [], updatedAt: "" },
		]);
	});

	it("keeps bonus projects the catalog does not know after the catalog ones", () => {
		const orphan = project({ id: "orphan", slug: "orphan" });

		expect(
			mergeCatalogProjects(
				[orphan],
				[{ id: "cat-1", name: "A", slug: "a" }],
			).map((item) => item.id),
		).toEqual(["cat-1", "orphan"]);
	});
});

describe("rankProjectsBySearch", () => {
	const projects = [
		project({ id: "1", name: "Zeta", slug: "zeta" }),
		project({
			id: "2",
			name: "Alpha",
			slug: "alpha",
			bonuses: [bonus({ name: "Zeta cashback" })],
		}),
		project({ id: "3", name: "Other", slug: "other" }),
	];

	it("returns the list untouched without a query", () => {
		expect(rankProjectsBySearch(projects, [])).toBe(projects);
	});

	it("drops non-matching projects and puts the name match first", () => {
		expect(
			rankProjectsBySearch(projects, getSearchTokens("zeta")).map((p) => p.id),
		).toEqual(["1", "2"]);
	});

	it("breaks score ties by name", () => {
		const tied = [
			project({
				id: "b",
				name: "Beta",
				slug: "x1",
				bonuses: [bonus({ content: "spins" })],
			}),
			project({
				id: "a",
				name: "Alpha",
				slug: "x2",
				bonuses: [bonus({ content: "spins" })],
			}),
		];

		expect(
			rankProjectsBySearch(tied, getSearchTokens("spins")).map((p) => p.id),
		).toEqual(["a", "b"]);
	});
});

describe("hasBonusContentChanged", () => {
	const base = bonus();
	const same = {
		name: base.name,
		content: base.content,
		translations: [
			{ language: "en", content: "100% up to 500", updatedAt: "2026-02-01" },
		],
		minDepositAmount: 20 as number | undefined,
		minDepositCurrency: "EUR",
	};

	it("is false when only non-content details differ", () => {
		expect(hasBonusContentChanged(base, same)).toBe(false);
		expect(
			hasBonusContentChanged(base, {
				...same,
				translations: [
					{ language: "en", content: "100% up to 500", title: "x" } as never,
				],
			}),
		).toBe(false);
	});

	it("is true when the name, text, a translation, amount or currency changes", () => {
		expect(hasBonusContentChanged(base, { ...same, name: "VIP" })).toBe(true);
		expect(hasBonusContentChanged(base, { ...same, content: "50%" })).toBe(
			true,
		);
		expect(
			hasBonusContentChanged(base, {
				...same,
				translations: [
					...same.translations,
					{ language: "de", content: "100%", updatedAt: "" },
				],
			}),
		).toBe(true);
		expect(
			hasBonusContentChanged(base, { ...same, minDepositAmount: 10 }),
		).toBe(true);
		expect(
			hasBonusContentChanged(base, { ...same, minDepositAmount: undefined }),
		).toBe(true);
		expect(
			hasBonusContentChanged(base, { ...same, minDepositCurrency: "USD" }),
		).toBe(true);
	});
});
