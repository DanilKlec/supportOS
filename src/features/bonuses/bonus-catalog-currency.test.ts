import { describe, expect, it } from "vitest";
import type { CurrencyTable } from "@/services/bonus-tools.service";
import { projectCurrencyTable } from "./BonusCurrencyHint";
import { currencyAmounts } from "./bonus-catalog-currency";

const table: CurrencyTable = {
	name: "Currency B2C",
	currencies: ["EUR", "AUD", "BRL"],
	rows: [
		{
			base: "20 EUR",
			baseAmount: 20,
			values: { EUR: "20 EUR", AUD: "30 AUD", BRL: "100 BRL" },
		},
		{
			base: "100 EUR",
			baseAmount: 100,
			values: { EUR: "100 EUR", AUD: "150 AUD", BRL: "" },
		},
	],
};

describe("currencyAmounts", () => {
	it("lists the table's values for each EUR amount, without EUR and empty cells", () => {
		expect(currencyAmounts(table, "20 EUR")).toEqual([
			{
				eur: "20 EUR",
				exact: true,
				values: [
					{ code: "AUD", value: "30 AUD" },
					{ code: "BRL", value: "100 BRL" },
				],
			},
		]);
		expect(currencyAmounts(table, "€100 / 20€")).toEqual([
			{
				eur: "100 EUR",
				exact: true,
				values: [{ code: "AUD", value: "150 AUD" }],
			},
			expect.objectContaining({ eur: "20 EUR", exact: true }),
		]);
	});

	it("estimates amounts the table does not list, between rows and by rate past the edges", () => {
		expect(currencyAmounts(table, "60 EUR")).toEqual([
			{
				eur: "60 EUR",
				exact: false,
				values: [
					{ code: "AUD", value: "90 AUD" },
					{ code: "BRL", value: "300 BRL" },
				],
			},
		]);
		expect(currencyAmounts(table, "10 EUR")[0].values[0]).toEqual({
			code: "AUD",
			value: "15 AUD",
		});
	});

	it("ignores text without EUR amounts and a missing table", () => {
		expect(currencyAmounts(table, "x35")).toEqual([]);
		expect(currencyAmounts(table, "120")).toEqual([]);
		expect(currencyAmounts(undefined, "20 EUR")).toEqual([]);
	});
});

describe("projectCurrencyTable", () => {
	const empty = (name: string) => ({ name, currencies: [], rows: [] });
	const data = {
		sourceUrl: "",
		loadedAt: "",
		rules: [
			{ site: "stelario", group: "B2C" },
			{ site: "casinojoy", group: "B2B" },
			{ site: "crixcasino", group: "B2C" },
			{ site: "luckyhour", group: "B2B" },
			{ site: "cosmicslot", group: "B2B" },
		],
		currencyTables: [
			empty("Currency GZ, EC"),
			empty("Currency CS"),
			empty("Currency B2C"),
			empty("Currency RL,CJ,JB,CB"),
		],
	} as never;

	it("finds the table by the code in its title, then by the project's alias", () => {
		expect(projectCurrencyTable("EC", data)?.name).toBe("Currency GZ, EC");
		expect(projectCurrencyTable("cj", data)?.name).toBe("Currency RL,CJ,JB,CB");
		expect(projectCurrencyTable("ST", data)?.name).toBe("Currency B2C");
	});

	it("shows no table rather than a guessed one", () => {
		expect(projectCurrencyTable("LH", data)).toBeUndefined();
		expect(projectCurrencyTable("CC", data)).toBeUndefined();
		expect(projectCurrencyTable("ZZ", data)).toBeUndefined();
	});
});
