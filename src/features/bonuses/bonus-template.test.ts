import { describe, expect, it } from "vitest";
import type {
	BonusCatalogRecord,
	BonusTemplate,
} from "@/services/bonus-catalog.service";
import type { CurrencyTable } from "@/services/bonus-tools.service";
import {
	kindOf,
	renderTemplate,
	templateFits,
	templateValues,
} from "./bonus-template";

const bonus = (over: Partial<BonusCatalogRecord> = {}): BonusCatalogRecord => ({
	id: "b1",
	project: "ST",
	name: "Golden Horizon",
	segment: "",
	bonus_type: "Bonus on deposit",
	date_start: "2026-12-04",
	date_end: "2026-12-08",
	status: "active",
	fields: {
		bonus_pct: "120",
		max_bonus: "5000 EUR",
		min_deposit: "25 EUR",
		free_spins: "50",
		wager_bonus: "x35",
	},
	created_at: "",
	...over,
});
const template = (over: Partial<BonusTemplate>): BonusTemplate => ({
	id: "t",
	kind: "casino",
	name: "Казино",
	body: "",
	project: null,
	position: 0,
	...over,
});
const table: CurrencyTable = {
	name: "Currency B2C",
	currencies: ["EUR", "CAD"],
	rows: [
		{
			base: "25 EUR",
			baseAmount: 25,
			values: { EUR: "25 EUR", CAD: "40 CAD" },
		},
	],
};

describe("message templates", () => {
	it("picks the section from the bonus", () => {
		expect(kindOf(bonus())).toBe("casino");
		expect(kindOf(bonus({ is_vip: true }))).toBe("vip");
		expect(kindOf(bonus({ is_nodep: true }))).toBe("nodep");
		expect(kindOf(bonus({ bonus_type: "FREEBET", is_vip: true }))).toBe(
			"sport",
		);
	});

	it("offers only templates of the bonus's section, project and sport kind", () => {
		expect(templateFits(bonus(), template({}))).toBe(true);
		expect(templateFits(bonus(), template({ kind: "vip" }))).toBe(false);
		expect(templateFits(bonus(), template({ project: "WL" }))).toBe(false);
		const freebet = bonus({ bonus_type: "FREEBET" });
		expect(
			templateFits(
				freebet,
				template({ kind: "sport", name: "Спорт — No Risk Bet" }),
			),
		).toBe(false);
		expect(
			templateFits(
				freebet,
				template({ kind: "sport", name: "Спорт — Freebet" }),
			),
		).toBe(true);
	});

	it("fills sums in the player's currency and drops empty optional parts", () => {
		const values = templateValues(
			bonus({ fields: { ...bonus().fields, slot: "" } }),
			table,
			"CAD",
		);
		expect(values).toMatchObject({
			процент: "120",
			мин_деп: "40 CAD",
			вейджер: "35",
			фс: "50",
		});
		expect(values.макс).toMatch(/CAD$/);
		const text = renderTemplate(
			"«{название}»: {процент}% до {макс}[ + {фс} FS]\nМин. депозит: {мин_деп}\n[✔ Игра: {игра}]\nИгра: {игра}",
			values,
		);
		expect(text).toBe(
			`«Golden Horizon»: 120% до ${values.макс} + 50 FS\nМин. депозит: 40 CAD`,
		);
		expect(templateValues(bonus(), table, "EUR").мин_деп).toBe("25€");
	});
});
