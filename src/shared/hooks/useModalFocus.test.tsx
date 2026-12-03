// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useRef, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useModalFocus } from "./useModalFocus";

function Dialog({
	label,
	onClose,
	children,
}: {
	label: string;
	onClose: () => void;
	children?: ReactNode;
}) {
	const ref = useRef<HTMLDivElement>(null);
	useModalFocus(ref, { onEscape: onClose });
	return (
		<div
			ref={ref}
			tabIndex={-1}
			role="dialog"
			aria-modal="true"
			aria-label={label}
		>
			{children}
		</div>
	);
}

function Harness() {
	const [outer, setOuter] = useState(false);
	const [inner, setInner] = useState(false);
	return (
		<>
			<button type="button" onClick={() => setOuter(true)}>
				Открыть
			</button>
			{outer && (
				<Dialog label="Форма" onClose={() => setOuter(false)}>
					<button type="button">Первая</button>
					<button type="button" onClick={() => setInner(true)}>
						Закрыть форму
					</button>
					{inner && (
						<Dialog label="Подтверждение" onClose={() => setInner(false)}>
							<button type="button" data-autofocus>
								Отмена
							</button>
							<button type="button">Удалить</button>
						</Dialog>
					)}
				</Dialog>
			)}
		</>
	);
}

beforeEach(() => {
	// jsdom has no layout, so every element would count as hidden.
	vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
		{},
	] as unknown as DOMRectList);
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

it("keeps Tab inside the dialog and returns focus to the opener", () => {
	render(<Harness />);
	const opener = screen.getByRole("button", { name: "Открыть" });
	opener.focus();
	fireEvent.click(opener);

	const dialog = screen.getByRole("dialog", { name: "Форма" });
	expect(document.activeElement).toBe(dialog);

	const first = screen.getByRole("button", { name: "Первая" });
	const last = screen.getByRole("button", { name: "Закрыть форму" });
	fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
	expect(document.activeElement).toBe(last);
	fireEvent.keyDown(window, { key: "Tab" });
	expect(document.activeElement).toBe(first);

	opener.focus();
	fireEvent.keyDown(window, { key: "Tab" });
	expect(document.activeElement).toBe(first);

	fireEvent.keyDown(window, { key: "Escape" });
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(document.activeElement).toBe(opener);
});

it("lets only the innermost dialog handle keys", () => {
	render(<Harness />);
	fireEvent.click(screen.getByRole("button", { name: "Открыть" }));
	const openConfirm = screen.getByRole("button", { name: "Закрыть форму" });
	openConfirm.focus();
	fireEvent.click(openConfirm);

	const cancel = screen.getByRole("button", { name: "Отмена" });
	expect(document.activeElement).toBe(cancel);
	fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
	expect(document.activeElement).toBe(
		screen.getByRole("button", { name: "Удалить" }),
	);

	fireEvent.keyDown(window, { key: "Escape" });
	expect(screen.queryByRole("dialog", { name: "Подтверждение" })).toBeNull();
	expect(screen.getByRole("dialog", { name: "Форма" })).toBeTruthy();
	expect(document.activeElement).toBe(openConfirm);

	fireEvent.keyDown(window, { key: "Escape" });
	expect(screen.queryByRole("dialog")).toBeNull();
});
