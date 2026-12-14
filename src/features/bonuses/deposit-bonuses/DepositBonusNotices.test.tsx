// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { DepositBonusNotices } from "./DepositBonusNotices";

afterEach(cleanup);

const base = { ratesError: "", projectName: "Stelario" };

it("says why amounts stay in EUR when no currency tables are saved", () => {
	render(
		<DepositBonusNotices
			{...base}
			selectedCurrency="USD"
			currencyTablesMissing
		/>,
	);
	expect(screen.getByRole("status").textContent).toContain(
		"Таблицы валют не загружены",
	);
});

it("names the project when its currency table is not found", () => {
	render(
		<DepositBonusNotices
			{...base}
			selectedCurrency="USD"
			currencyTablesMissing={false}
		/>,
	);
	expect(screen.getByRole("status").textContent).toContain("Stelario");
});

it("stays quiet while loading, for EUR and when a table is found", () => {
	const { rerender } = render(
		<DepositBonusNotices {...base} selectedCurrency="USD" />,
	);
	expect(screen.queryByRole("status")).toBeNull();
	rerender(
		<DepositBonusNotices
			{...base}
			selectedCurrency="EUR"
			currencyTablesMissing
		/>,
	);
	expect(screen.queryByRole("status")).toBeNull();
	rerender(
		<DepositBonusNotices
			{...base}
			selectedCurrency="USD"
			currencyTablesMissing={false}
			activeCurrencyContext={{ source: "auto", table: { name: "B2C" } }}
		/>,
	);
	expect(screen.queryByRole("status")).toBeNull();
});
