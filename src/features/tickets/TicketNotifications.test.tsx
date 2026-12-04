// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ticketsService } from "@/services/tickets.service";
import { TicketNotifications } from "./TicketNotifications";

const publish = vi.hoisted(() => vi.fn());
vi.mock("@/features/notifications/notification-feed", () => ({
	publishNotifications: publish,
}));

beforeEach(() => {
	vi.useFakeTimers();
	localStorage.clear();
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	publish.mockReset();
});

const mount = () =>
	render(
		<QueryClientProvider client={new QueryClient()}>
			<TicketNotifications userId="user-1" />
		</QueryClientProvider>,
	);

it("starts from the latest event, then publishes new ones and keeps the cursor", async () => {
	const feed = vi
		.spyOn(ticketsService, "feed")
		.mockResolvedValueOnce({ cursor: 40, events: [] })
		.mockResolvedValueOnce({
			cursor: 41,
			events: [
				{
					id: 41,
					ticketId: "t-1",
					title: "Вам назначен тикет T-12",
					detail: "Закрыть аккаунт",
					createdAt: "2026-12-04T10:00:00Z",
				},
			],
		});
	const view = mount();
	await act(() => vi.advanceTimersByTimeAsync(4_000));
	expect(feed).toHaveBeenLastCalledWith(null, expect.any(AbortSignal));
	expect(publish).not.toHaveBeenCalled();
	await act(() => vi.advanceTimersByTimeAsync(60_000));
	expect(feed).toHaveBeenLastCalledWith(40, expect.any(AbortSignal));
	expect(publish).toHaveBeenCalledWith("user-1", [
		expect.objectContaining({
			key: "ticket:41",
			source: "ticket",
			ticketId: "t-1",
			title: "Вам назначен тикет T-12",
		}),
	]);
	expect(localStorage.getItem("supportos:ticket-feed:v1:user-1")).toBe("41");
	view.unmount();
});

it("after a reload it continues from the saved cursor", async () => {
	localStorage.setItem("supportos:ticket-feed:v1:user-1", "55");
	const feed = vi
		.spyOn(ticketsService, "feed")
		.mockResolvedValue({ cursor: 55, events: [] });
	const view = mount();
	await act(() => vi.advanceTimersByTimeAsync(4_000));
	expect(feed).toHaveBeenCalledWith(55, expect.any(AbortSignal));
	view.unmount();
});
