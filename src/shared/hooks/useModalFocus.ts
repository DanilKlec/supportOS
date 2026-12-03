import { type RefObject, useEffect, useId, useRef } from "react";

const FOCUSABLE =
	'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]';

// Open modals, innermost last. Only the innermost one handles keys, so a
// confirmation opened over a form closes before the form does.
const modalStack: string[] = [];

export interface ModalFocusOptions {
	/** Whether the modal is open. Defaults to true. */
	active?: boolean;
	/** Called on Escape when the modal is the innermost one. */
	onEscape?: () => void;
	/** Ignore Escape, for example while a request is saving. */
	escapeDisabled?: boolean;
	/** Return false to keep focus where it is when the modal closes. */
	restoreFocusWhen?: () => boolean;
}

function focusableIn(container: HTMLElement) {
	return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
		(node) => node.getClientRects().length > 0,
	);
}

/**
 * Keyboard behaviour shared by every modal: focus moves into the dialog when
 * it opens (to a `data-autofocus` element if there is one), Tab and Shift+Tab
 * stay inside it, Escape closes it, and focus returns to the element that
 * opened it. The container needs `tabIndex={-1}`.
 */
export function useModalFocus(
	container: RefObject<HTMLElement | null>,
	{
		active = true,
		onEscape,
		escapeDisabled = false,
		restoreFocusWhen,
	}: ModalFocusOptions = {},
) {
	const id = useId();
	const latest = useRef({ onEscape, escapeDisabled, restoreFocusWhen });
	latest.current = { onEscape, escapeDisabled, restoreFocusWhen };

	useEffect(() => {
		if (!active) return undefined;

		const handleKeyDown = (event: KeyboardEvent) => {
			if (modalStack.at(-1) !== id) return;
			const dialog = container.current;
			if (event.key === "Escape") {
				if (!latest.current.onEscape || latest.current.escapeDisabled) return;
				event.preventDefault();
				event.stopImmediatePropagation();
				latest.current.onEscape();
				return;
			}
			if (event.key !== "Tab" || !dialog) return;
			const nodes = focusableIn(dialog);
			const first = nodes[0];
			const last = nodes.at(-1);
			const current = document.activeElement;
			if (!first) {
				event.preventDefault();
				dialog.focus();
			} else if (!(current instanceof Node) || !dialog.contains(current)) {
				event.preventDefault();
				(event.shiftKey ? last : first)?.focus();
			} else if (event.shiftKey && (current === first || current === dialog)) {
				event.preventDefault();
				last?.focus();
			} else if (!event.shiftKey && current === last) {
				event.preventDefault();
				first.focus();
			}
		};

		const previous = document.activeElement;
		modalStack.push(id);
		const dialog = container.current;
		const preferred = dialog?.querySelector<HTMLElement>("[data-autofocus]");
		(preferred ?? dialog)?.focus();
		window.addEventListener("keydown", handleKeyDown, true);

		return () => {
			const index = modalStack.indexOf(id);
			if (index !== -1) modalStack.splice(index, 1);
			window.removeEventListener("keydown", handleKeyDown, true);
			if (
				previous instanceof HTMLElement &&
				previous.isConnected &&
				latest.current.restoreFocusWhen?.() !== false
			)
				previous.focus();
		};
	}, [active, container, id]);
}
