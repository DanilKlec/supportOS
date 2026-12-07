// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ticketsService } from "@/services/tickets.service";
import { CreateTicketDialog } from "./CreateTicketDialog";

vi.mock("@/shared/hooks/useToast", () => ({
	useToast: () => ({ showToast: vi.fn() }),
}));

afterEach(() => vi.restoreAllMocks());

it("suggests the team from the type, lets the agent pick another team and one person on it", async () => {
	vi.spyOn(ticketsService, "meta").mockResolvedValue({
		types: [],
		macros: [],
		catalogStored: true,
		myTeams: [],
		admin: false,
		waiting: 0,
		overdue: 0,
		teams: [
			{ id: "vip", name: "VIP-команда" },
			{ id: "finance", name: "Финансы" },
		],
	});
	vi.spyOn(ticketsService, "player").mockResolvedValue({ tickets: [] });
	const team = vi
		.spyOn(ticketsService, "team")
		.mockImplementation(async (id) => ({
			members:
				id === "finance"
					? [{ id: "f1", name: "Ольга" }]
					: [{ id: "v1", name: "Айдар" }],
		}));
	const create = vi.spyOn(ticketsService, "create").mockResolvedValue({
		ticket: { id: "t", number: 5 } as never,
	});
	render(
		<QueryClientProvider client={new QueryClient()}>
			<CreateTicketDialog
				sourceKind="manual"
				source={{}}
				player={{ login: "P1" }}
				onClose={() => {}}
			/>
		</QueryClientProvider>,
	);
	const teamSelect = (await screen.findByLabelText(
		"Команда",
	)) as HTMLSelectElement;
	// The first type (account closure) belongs to the VIP team.
	await waitFor(() => expect(teamSelect.value).toBe("vip"));
	expect(await screen.findByRole("option", { name: "Айдар" })).toBeTruthy();
	fireEvent.change(teamSelect, { target: { value: "finance" } });
	await screen.findByRole("option", { name: "Ольга" });
	expect(team).toHaveBeenLastCalledWith("finance", expect.anything());
	fireEvent.change(screen.getByLabelText("Исполнитель"), {
		target: { value: "f1" },
	});
	fireEvent.change(screen.getByLabelText("Суть запроса"), {
		target: { value: "Нужна проверка" },
	});
	fireEvent.change(screen.getByLabelText("Причина"), {
		target: { value: "Другое" },
	});
	fireEvent.submit(
		screen.getByLabelText("Суть запроса").closest("form") as HTMLFormElement,
	);
	await waitFor(() => expect(create).toHaveBeenCalled());
	expect(create.mock.calls[0][0]).toMatchObject({
		type: "account_closure",
		team: "finance",
		assignee: "f1",
	});
});
