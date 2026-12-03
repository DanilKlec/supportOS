import { describe, expect, it } from "vitest";
import type { BonusToolsData } from "@/services/bonus-tools.service";
import {
	convertChatBindMoney,
	playerCurrencyFrom,
} from "./chat-player-currency";

describe("playerCurrencyFrom", () => {
	it("reads a currency attribute from any source", () => {
		expect(playerCurrencyFrom([undefined, { Currency: "usd" }])).toBe("USD");
		expect(playerCurrencyFrom([{ player_currency: "CAD" }])).toBe("CAD");
		expect(playerCurrencyFrom([{ Валюта: "BRL" }])).toBe("BRL");
	});
	it("falls back to the code next to the total deposit", () => {
		expect(playerCurrencyFrom([{}], "1 500,50 TRY")).toBe("TRY");
		expect(playerCurrencyFrom([{}], "1500")).toBeUndefined();
		expect(playerCurrencyFrom([{ login: "abc" }])).toBeUndefined();
	});
});

describe("convertChatBindMoney", () => {
	const data = {
		sourceUrl: "",
		loadedAt: "",
		warnings: [],
		rules: [
			{
				id: "r",
				group: "",
				site: "Casino One",
				welcomeWager: "",
				welcomeMaxWin: "",
				noDeposit: "",
				retentionWager: "",
				retentionMaxWin: "",
				events: "",
				map: "",
				note: "",
				searchText: "",
			},
		],
		currencyTables: [
			{
				name: "Currency B2C",
				currencies: ["EUR", "USD"],
				rows: [
					{
						base: "25 EUR",
						baseAmount: 25,
						values: { EUR: "25 EUR", USD: "30 USD" },
					},
					{
						base: "1000 EUR",
						baseAmount: 1000,
						values: { EUR: "1000 EUR", USD: "1100 USD" },
					},
				],
			},
		],
	} as unknown as BonusToolsData;
	const text = "130% bonus up to €1000\nДепозит от 25 EUR";

	it("swaps EUR amounts for the player's currency of the chat's project", () => {
		expect(
			convertChatBindMoney(text, {
				project: "Casino One",
				currency: "USD",
				data,
			}),
		).toBe("130% bonus up to 1100 USD\nДепозит от 30 USD");
	});
	it("leaves the text alone without a project, a currency or tables", () => {
		expect(
			convertChatBindMoney(text, {
				project: "Casino One",
				currency: "EUR",
				data,
			}),
		).toBe(text);
		expect(convertChatBindMoney(text, { project: "Casino One", data })).toBe(
			text,
		);
		expect(
			convertChatBindMoney(text, { project: "Casino One", currency: "USD" }),
		).toBe(text);
		expect(
			convertChatBindMoney(text, { project: "Unknown", currency: "USD", data }),
		).toBe(text);
	});
});
