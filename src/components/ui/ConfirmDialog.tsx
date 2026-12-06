import { useRef, useSyncExternalStore } from "react";
import { useModalFocus } from "@/shared/hooks/useModalFocus";
import { t } from "@/shared/i18n";

export interface ConfirmOptions {
	title: string;
	description?: string;
	/** Text of the confirming button. Defaults to «Подтвердить». */
	confirmLabel?: string;
	/** Red confirming button for deleting and discarding. */
	danger?: boolean;
}

type Request = ConfirmOptions & { resolve: (ok: boolean) => void };

let current: Request | null = null;
const listeners = new Set<() => void>();
const emit = () => {
	for (const listener of listeners) listener();
};

/**
 * Asks the person to confirm an action in a SupportOS dialog instead of the
 * browser's own `confirm()`. Resolves true on confirm and false on cancel,
 * Escape or a click outside. Without a mounted `ConfirmHost` (unit tests of a
 * single screen) it falls back to `window.confirm`.
 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
	if (!listeners.size)
		return Promise.resolve(
			window.confirm(
				[options.title, options.description].filter(Boolean).join("\n\n"),
			),
		);
	current?.resolve(false);
	return new Promise((resolve) => {
		current = { ...options, resolve };
		emit();
	});
}

function settle(ok: boolean) {
	const request = current;
	current = null;
	emit();
	request?.resolve(ok);
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Renders the dialogs requested with `confirmAction`. Mount once. */
export function ConfirmHost() {
	const request = useSyncExternalStore(
		subscribe,
		() => current,
		() => null,
	);
	const dialog = useRef<HTMLDivElement>(null);
	useModalFocus(dialog, {
		active: Boolean(request),
		onEscape: () => settle(false),
	});
	if (!request) return null;
	return (
		<div
			className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4"
			ref={dialog}
			tabIndex={-1}
			role="alertdialog"
			aria-modal="true"
			aria-labelledby="supportos-confirm-title"
			aria-describedby={
				request.description ? "supportos-confirm-description" : undefined
			}
			onMouseDown={(event) => {
				if (event.currentTarget === event.target) settle(false);
			}}
		>
			<div className="w-full max-w-sm rounded-xl border border-border bg-surface p-4 shadow-2xl">
				<h2 id="supportos-confirm-title" className="text-base font-semibold">
					{request.title}
				</h2>
				{request.description && (
					<p
						id="supportos-confirm-description"
						className="mt-2 text-sm text-muted"
					>
						{request.description}
					</p>
				)}
				<div className="ui-actions mt-5 flex items-center justify-end gap-2">
					<button
						type="button"
						data-autofocus
						onClick={() => settle(false)}
						className="ui-button ui-button--secondary inline-flex items-center border border-border font-medium text-muted transition hover:bg-surface-elevated hover:text-foreground"
					>
						{t("Отмена")}
					</button>
					<button
						type="button"
						onClick={() => settle(true)}
						className={
							request.danger
								? "ui-button ui-button--danger inline-flex items-center bg-red-500 font-semibold text-white transition hover:bg-red-600"
								: "ui-button ui-button--primary inline-flex items-center bg-accent font-semibold text-accent-foreground"
						}
					>
						{request.confirmLabel ?? t("Подтвердить")}
					</button>
				</div>
			</div>
		</div>
	);
}
