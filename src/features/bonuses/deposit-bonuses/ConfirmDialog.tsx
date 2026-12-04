import { useRef } from "react";
import { useModalFocus } from "@/shared/hooks/useModalFocus";
import { t } from "@/shared/i18n";

/** Asks to confirm deleting a project or bonus from the draft directory. */
export function ConfirmDialog({
	open,
	title,
	description,
	onCancel,
	onConfirm,
}: {
	open: boolean;
	title: string;
	description: string;
	onCancel: () => void;
	onConfirm: () => void;
}) {
	const dialog = useRef<HTMLDivElement>(null);
	useModalFocus(dialog, { active: open, onEscape: onCancel });

	if (!open) return null;

	return (
		<div
			className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
			ref={dialog}
			tabIndex={-1}
			role="dialog"
			aria-modal="true"
			aria-labelledby="deposit-bonus-confirm-title"
			onMouseDown={(event) => {
				if (event.currentTarget === event.target) onCancel();
			}}
		>
			<div className="w-full max-w-sm rounded-xl border border-border bg-surface p-4 shadow-2xl">
				<h2
					id="deposit-bonus-confirm-title"
					className="text-base font-semibold"
				>
					{title}
				</h2>
				<p className="mt-2 text-sm text-muted">{description}</p>
				<div className="ui-actions items-center mt-5 flex justify-end gap-2">
					<button
						type="button"
						data-autofocus
						onClick={onCancel}
						className="ui-button ui-button--secondary inline-flex items-center border border-border font-medium text-muted transition hover:bg-surface-elevated hover:text-foreground"
					>
						{t("Отмена")}
					</button>
					<button
						type="button"
						onClick={onConfirm}
						className="ui-button ui-button--danger inline-flex items-center bg-red-500 font-semibold text-white transition hover:bg-red-600"
					>
						{t("Удалить")}
					</button>
				</div>
			</div>
		</div>
	);
}
