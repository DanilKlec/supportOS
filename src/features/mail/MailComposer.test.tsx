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

const send = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@/services/mail.service", () => ({
	mailService: { send, save: vi.fn(), deleteDraft: vi.fn() },
}));
vi.mock("./MailTemplates", () => ({ MailTemplates: () => null }));

import { emptyMailDraft, MailComposer } from "./MailComposer";

afterEach(() => {
	cleanup();
	send.mockClear();
});

function renderComposer() {
	const onDone = vi.fn();
	render(
		<QueryClientProvider client={new QueryClient()}>
			<MailComposer
				box={{ id: "box", address: "support@example.invalid" } as never}
				draft={{ ...emptyMailDraft, to: "client@example.invalid" }}
				onDone={onDone}
				onClose={vi.fn()}
			/>
		</QueryClientProvider>,
	);
	return { onDone };
}

it("does not send the letter on a plain Enter in a one-line field", () => {
	renderComposer();
	const subject = screen.getByRole("textbox", { name: /Тема/ });
	const notPrevented = fireEvent.keyDown(subject, { key: "Enter" });
	expect(notPrevented).toBe(false);
	expect(send).not.toHaveBeenCalled();
});

it("keeps a plain Enter in the message body as a new line", () => {
	renderComposer();
	const body = screen.getByRole("textbox", { name: "Сообщение" });
	expect(fireEvent.keyDown(body, { key: "Enter" })).toBe(true);
	expect(send).not.toHaveBeenCalled();
});

it("sends with Ctrl+Enter or ⌘+Enter from the message body", async () => {
	const { onDone } = renderComposer();
	const body = screen.getByRole("textbox", { name: "Сообщение" });
	fireEvent.change(body, { target: { value: "Здравствуйте" } });
	fireEvent.keyDown(body, { key: "Enter", ctrlKey: true });
	await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
	await waitFor(() => expect(onDone).toHaveBeenCalledWith("Письмо отправлено"));
	fireEvent.keyDown(body, { key: "Enter", metaKey: true });
	await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
});

it("moves between unfilled template variables with Tab", () => {
	renderComposer();
	const body = screen.getByRole("textbox", {
		name: "Сообщение",
	}) as HTMLTextAreaElement;
	fireEvent.change(body, { target: { value: "Привет, {имя}! Код {код}" } });
	body.setSelectionRange(0, 0);
	expect(fireEvent.keyDown(body, { key: "Tab" })).toBe(false);
	expect(body.value.slice(body.selectionStart, body.selectionEnd)).toBe(
		"{имя}",
	);
	fireEvent.keyDown(body, { key: "Tab" });
	expect(body.value.slice(body.selectionStart, body.selectionEnd)).toBe(
		"{код}",
	);
	expect(fireEvent.keyDown(body, { key: "Tab" })).toBe(true);
});
