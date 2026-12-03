// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

const contentApi = vi.hoisted(() => vi.fn());
vi.mock("@/services/shared-content.service", () => ({ contentApi }));

import { bonusCurrencyRegistryService } from "@/services/bonus-currency-registry.service";
import { useAuthStore } from "@/store/auth.store";
import { useBonusToolsStore } from "@/store/bonus-tools.store";
import { useBonusToolsData } from "./useBonusToolsData";

const tools = {
	id: "rules",
	sourceUrl: "",
	loadedAt: "",
	warnings: [],
	rules: [],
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
			],
		},
	],
};

function wrapper({ children }: { children: ReactNode }) {
	return (
		<QueryClientProvider client={new QueryClient()}>
			{children}
		</QueryClientProvider>
	);
}

afterEach(() => {
	cleanup();
	contentApi.mockReset();
	useBonusToolsStore.setState({ data: undefined });
});

it("loads the currency tables when no page has loaded them yet", async () => {
	useAuthStore.setState({
		session: {
			user: {
				id: "agent",
				access: { status: "active", permissions: ["bonuses.read"] },
			},
		} as never,
	});
	contentApi.mockResolvedValue({ data: [tools] });
	const { result } = renderHook(() => useBonusToolsData(), { wrapper });

	await waitFor(() => expect(result.current?.currencyTables).toHaveLength(1));
	expect(contentApi).toHaveBeenCalledWith("bonus-tools");
	expect(useBonusToolsStore.getState().data).toBe(tools);
	expect(bonusCurrencyRegistryService.getCurrencyGroupOptions()).toEqual([
		{ name: "Currency B2C", currencies: ["EUR", "USD"] },
	]);
});

it("does not refetch when the tables are already in the store", () => {
	useBonusToolsStore.setState({ data: tools as never });
	const { result } = renderHook(() => useBonusToolsData(), { wrapper });

	expect(result.current).toBe(tools);
	expect(contentApi).not.toHaveBeenCalled();
});
