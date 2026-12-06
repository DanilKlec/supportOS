// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { currencyService } from "./currency.service";

vi.mock("./authenticated-fetch", () => ({
	authenticatedFetch: (input: string, init?: RequestInit) => fetch(input, init),
}));

const CACHE_KEY = "supportos:currency-rates:v1";
const stale = {
	base: "USD",
	date: "2026-01-01",
	updatedAt: "2026-01-01T00:00:00.000Z",
	rates: { USD: 1, EUR: 0.9 },
	source: "Frankfurter",
};

afterEach(() => {
	localStorage.clear();
	vi.unstubAllGlobals();
});

describe("currencyService.getRates", () => {
	it("falls back to the second source when the first is down", async () => {
		const fetch = vi
			.fn()
			.mockResolvedValueOnce(new Response("", { status: 503 }))
			.mockResolvedValueOnce(
				Response.json({
					result: "success",
					base_code: "USD",
					rates: { EUR: 0.8 },
				}),
			);
		vi.stubGlobal("fetch", fetch);
		const rates = await currencyService.getRates({ force: true });
		expect(rates.rates.EUR).toBe(0.8);
		expect(fetch).toHaveBeenCalledTimes(2);
	});

	it("asks SupportOS for rates when the browser cannot reach either source", async () => {
		const fetch = vi.fn(async (input: RequestInfo | URL) =>
			String(input).startsWith("/api/content")
				? Response.json({
						base: "USD",
						rates: { EUR: 0.7 },
						source: "Frankfurter",
					})
				: Promise.reject(new TypeError("Failed to fetch")),
		);
		vi.stubGlobal("fetch", fetch);
		const rates = await currencyService.getRates({ force: true });
		expect(rates.rates.EUR).toBe(0.7);
		expect(String(fetch.mock.calls.at(-1)?.[0])).toBe(
			"/api/content?dataset=currency-rates",
		);
	});

	it("keeps stale cached rates when both sources are down", async () => {
		localStorage.setItem(CACHE_KEY, JSON.stringify(stale));
		vi.stubGlobal(
			"fetch",
			vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
		);
		await expect(currencyService.getRates()).resolves.toEqual(stale);
	});

	it("explains the failure in Russian when nothing is cached", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
		);
		await expect(currencyService.getRates()).rejects.toThrow(
			"Не удалось загрузить курсы валют",
		);
	});
});
