import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { t } from "@/shared/i18n";
import { useModalFocus } from "../hooks/useModalFocus";

interface BaseModalProps {
	title: string;
	children: ReactNode;
	onClose: () => void;
	closeDisabled?: boolean;
	restoreFocusWhen?: () => boolean;
	size?: "sm" | "md" | "lg" | "xl";
	placement?: "center" | "right";
	className?: string;
}

const widths = {
	sm: "max-w-md",
	md: "max-w-lg",
	lg: "max-w-2xl",
	xl: "max-w-4xl",
};

export function BaseModal({
	title,
	children,
	onClose,
	closeDisabled = false,
	restoreFocusWhen,
	size = "md",
	placement = "center",
	className = "",
}: BaseModalProps) {
	const titleId = useId();
	const dialog = useRef<HTMLElement>(null);
	useModalFocus(dialog, {
		onEscape: onClose,
		escapeDisabled: closeDisabled,
		restoreFocusWhen,
	});

	useEffect(() => {
		const previousOverflow = document.body.style.overflow;

		document.body.style.overflow = "hidden";

		return () => {
			document.body.style.overflow = previousOverflow;
		};
	}, []);

	const handleClose = () => {
		if (!closeDisabled) {
			onClose();
		}
	};

	if (typeof document === "undefined") {
		return null;
	}

	return createPortal(
		<div
			className={`modal-overlay ${placement === "right" ? "ops-drawer" : ""}`}
		>
			<button
				type="button"
				aria-label={t("Закрыть окно")}
				onClick={handleClose}
				disabled={closeDisabled}
				className="absolute inset-0 cursor-default bg-black/60 backdrop-blur-sm disabled:cursor-not-allowed"
			/>

			<section
				ref={dialog}
				tabIndex={-1}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				className={`modal-dialog ${widths[size]} animate-slide-up shadow-2xl ${className}`}
			>
				<div className="modal-header">
					<h2 id={titleId} className="text-lg font-semibold text-foreground">
						{title}
					</h2>

					<button
						type="button"
						title={t("Закрыть")}
						onClick={handleClose}
						disabled={closeDisabled}
						className="ui-button ui-button--ghost ui-button--icon inline-flex shrink-0 items-center justify-center text-muted transition hover:bg-surface-elevated hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
					>
						<X size={18} />
					</button>
				</div>

				<div className="modal-body">{children}</div>
			</section>
		</div>,
		document.body,
	);
}
