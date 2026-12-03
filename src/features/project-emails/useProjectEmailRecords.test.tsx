// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

const contentApi = vi.hoisted(() => vi.fn());
vi.mock("@/services/shared-content.service", () => ({ contentApi }));

import { useAuthStore } from "@/store/auth.store";
import { useProjectEmailStore } from "@/store/project-email.store";
import { useProjectEmailRecords } from "./useProjectEmailRecords";

const record = { id: "p1", slug: "p1", projectName: "Proj", emails: [] };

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
	useProjectEmailStore.setState({ records: [] });
});

it("loads project emails for the copy picker when the store is empty", async () => {
	useAuthStore.setState({
		session: {
			user: {
				id: "agent",
				access: { status: "active", permissions: ["projects.read"] },
			},
		} as never,
	});
	contentApi.mockResolvedValue({ data: [record] });
	const { result } = renderHook(() => useProjectEmailRecords(), { wrapper });

	await waitFor(() => expect(result.current).toHaveLength(1));
	expect(contentApi).toHaveBeenCalledWith("emails");
	expect(useProjectEmailStore.getState().records).toHaveLength(1);
});

it("keeps what the store already has", () => {
	useProjectEmailStore.setState({ records: [record as never] });
	const { result } = renderHook(() => useProjectEmailRecords(), { wrapper });

	expect(result.current).toHaveLength(1);
	expect(contentApi).not.toHaveBeenCalled();
});
