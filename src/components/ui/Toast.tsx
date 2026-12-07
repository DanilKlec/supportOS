import { ChevronRight, X } from "lucide-react";
import { type Toast, useToast } from "#/shared/hooks/useToast";
import { t } from "@/shared/i18n";
import "./toast.css";

export function ToastContainer({ aboveChat = false }: { aboveChat?: boolean }) {
	const { toasts, dismissToast } = useToast();

	return (
		<div
			aria-live="polite"
			className="app-toasts"
			data-placement={aboveChat ? "top" : "bottom"}
		>
			{toasts.map((toast) => (
				<ToastCard
					key={toast.id}
					toast={toast}
					onClose={() => dismissToast(toast.id)}
				/>
			))}
		</div>
	);
}

function ToastCard({ toast, onClose }: { toast: Toast; onClose: () => void }) {
	const { action, detail, icon, message, tone } = toast;
	const text = (
		<span className="app-toast-text">
			<span className="app-toast-title">{message}</span>
			{detail && <span className="app-toast-detail">{detail}</span>}
		</span>
	);
	// A notification is one target: the whole card opens it.
	const linked = Boolean(action && icon);
	const open = () => {
		action?.onClick();
		onClose();
	};
	return (
		<div className="app-toast animate-slide-up" data-linked={linked}>
			{linked ? (
				<button
					type="button"
					className="app-toast-main"
					onClick={open}
					aria-label={`${message}${detail ? `. ${detail}` : ""}. ${action?.label}`}
				>
					<span className="app-toast-icon" data-tone={tone}>
						{icon}
					</span>
					{text}
					<span className="app-toast-go" aria-hidden="true">
						{action?.label}
						<ChevronRight size={14} />
					</span>
				</button>
			) : (
				<div className="app-toast-main">
					{icon && (
						<span className="app-toast-icon" data-tone={tone}>
							{icon}
						</span>
					)}
					{text}
					{action && (
						<button type="button" className="app-toast-action" onClick={open}>
							{action.label}
						</button>
					)}
				</div>
			)}
			<button
				type="button"
				className="app-toast-close"
				onClick={onClose}
				aria-label={t("Закрыть уведомление")}
			>
				<X size={14} aria-hidden="true" />
			</button>
		</div>
	);
}
