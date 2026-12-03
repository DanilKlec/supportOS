// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({
	transferTargets: vi.fn(async () => ({
		assigneeId: 1,
		targets: [
			{
				id: 2,
				name: "Анна",
				online: true,
				accepting: true,
				limit: 5,
				activeChats: 0,
			},
		],
	})),
	sendMessage: vi.fn(async () => ({})),
	transfer: vi.fn(async () => ({})),
}));
vi.mock("@/services/chatwoot.service", () => ({ chatwootService: service }));
vi.mock("@/shared/hooks/useToast", () => ({
	useToast: () => ({ showToast: vi.fn() }),
}));

import { ChatTransferDialog, transferNote } from "./ChatTransferDialog";

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

it("builds the note only when there is a comment", () => {
	expect(transferNote("Анна", "  ")).toBe("");
	expect(transferNote("Анна", " ждёт выплату ")).toBe(
		"Передаю чат · Анна\nждёт выплату",
	);
});

it("leaves the comment as a private note before handing the chat over", async () => {
	const onTransferred = vi.fn();
	render(
		<QueryClientProvider client={new QueryClient()}>
			<ChatTransferDialog
				conversationId={7}
				onClose={vi.fn()}
				onTransferred={onTransferred}
			/>
		</QueryClientProvider>,
	);
	fireEvent.click(await screen.findByRole("radio", { name: /Анна/ }));
	fireEvent.change(screen.getByRole("textbox", { name: /Комментарий/ }), {
		target: { value: "ждёт выплату" },
	});
	fireEvent.click(screen.getByRole("button", { name: /Передать · Анна/ }));
	await waitFor(() => expect(onTransferred).toHaveBeenCalled());
	expect(service.sendMessage).toHaveBeenCalledWith(
		7,
		"Передаю чат · Анна\nждёт выплату",
		true,
	);
	expect(service.sendMessage.mock.invocationCallOrder[0]).toBeLessThan(
		service.transfer.mock.invocationCallOrder[0],
	);
	expect(service.transfer).toHaveBeenCalledWith(7, 2, 1, undefined);
});
