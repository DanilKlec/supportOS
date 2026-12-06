// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConfirmHost, confirmAction } from "./ConfirmDialog";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

it("asks in a SupportOS dialog and resolves with the answer", async () => {
	const native = vi.spyOn(window, "confirm");
	render(<ConfirmHost />);
	let answer: Promise<boolean> = Promise.resolve(false);
	act(() => {
		answer = confirmAction({
			title: "Удалить черновик?",
			confirmLabel: "Удалить",
			danger: true,
		});
	});
	expect(
		screen.getByRole("alertdialog", { name: "Удалить черновик?" }),
	).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Удалить" }));
	await expect(answer).resolves.toBe(true);
	expect(screen.queryByRole("alertdialog")).toBeNull();
	expect(native).not.toHaveBeenCalled();
});

it("treats Escape as cancel", async () => {
	render(<ConfirmHost />);
	let answer: Promise<boolean> = Promise.resolve(true);
	act(() => {
		answer = confirmAction({ title: "Закрыть редактор?" });
	});
	fireEvent.keyDown(document, { key: "Escape" });
	await expect(answer).resolves.toBe(false);
});

it("falls back to the browser dialog when no host is mounted", async () => {
	vi.spyOn(window, "confirm").mockReturnValue(true);
	await expect(confirmAction({ title: "Продолжить?" })).resolves.toBe(true);
});
