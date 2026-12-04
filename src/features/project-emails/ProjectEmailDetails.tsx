import { Copy } from "lucide-react";
import { useRef } from "react";
import { useModalFocus } from "@/shared/hooks/useModalFocus";
import { t } from "@/shared/i18n";

export function EmailRow({
	label,
	email,
	note,
	onCopy,
}: {
	label: string;
	email: string;
	note?: string;
	onCopy: (email: string) => void;
}) {
	return (
		<div className="flex min-h-14 min-w-0 items-center justify-between gap-3 rounded-lg bg-background px-3 py-2">
			<div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
				<div className="text-xs font-semibold uppercase text-muted">
					{label}
				</div>
				<div className="mt-0.5 break-all text-sm">
					{email || t("Не указано")}
				</div>
				{note && <p className="text-xs text-muted break-words">{note}</p>}
			</div>

			<button
				type="button"
				onClick={() => onCopy(email)}
				disabled={!email}
				className="ui-button ui-button--secondary ui-button--icon inline-flex items-center justify-center border border-border text-muted transition hover:bg-surface-elevated hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
				aria-label={t("Скопировать {label}", { label })}
			>
				<Copy size={15} />
			</button>
		</div>
	);
}

export function EmptyState({
	title,
	description,
}: {
	title: string;
	description: string;
}) {
	return (
		<div className="flex h-full min-h-48 flex-col items-center justify-center px-4 py-12 text-center">
			<div className="text-sm font-semibold">{title}</div>
			<div className="mt-1 max-w-sm text-sm text-muted">{description}</div>
		</div>
	);
}

export function DeleteConfirmDialog({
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
			aria-labelledby="project-email-delete-title"
			onMouseDown={(event) => {
				if (event.currentTarget === event.target) onCancel();
			}}
		>
			<div className="w-full max-w-sm rounded-xl border border-border bg-surface p-4 shadow-2xl">
				<h2 id="project-email-delete-title" className="text-base font-semibold">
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
