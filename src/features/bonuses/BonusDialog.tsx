import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { IconButton } from "@/components/ui";
import { t } from "@/shared/i18n";
import "./bonus-catalog.css";

export function BonusDialog({
	title,
	onClose,
	children,
	footer,
}: {
	title: string;
	onClose: () => void;
	children: ReactNode;
	footer?: ReactNode;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const id = useId();
	useEffect(() => {
		const element = dialog.current;
		// jsdom and very old browsers have no modal dialogs; fall back to an open dialog.
		if (element?.showModal) element.showModal();
		else element?.setAttribute("open", "");
		return () => element?.close?.();
	}, []);
	return (
		<dialog
			ref={dialog}
			className="bonus-dialog"
			aria-labelledby={id}
			onCancel={(event) => {
				event.preventDefault();
				onClose();
			}}
		>
			<header className="flex items-center gap-3 border-b border-border px-5 py-4">
				<h2 id={id} className="min-w-0 flex-1 text-base font-semibold">
					{title}
				</h2>
				<IconButton label={t("Закрыть")} onClick={onClose}>
					<X size={16} aria-hidden="true" />
				</IconButton>
			</header>
			<div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
			{footer && (
				<footer className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3">
					{footer}
				</footer>
			)}
		</dialog>
	);
}
