import { AlertCircle, Check, ChevronRight, CircleAlert, X } from "lucide-react";
import { type Toast, useToast } from "#/shared/hooks/useToast";
import {
	dismissActionToast,
	type ActionToastItem,
	useActionToasts,
} from "@/shared/errors/error-toasts";
import { t } from "@/shared/i18n";
import "./toast.css";

export function ToastContainer({ aboveChat = false }: { aboveChat?: boolean }) {
	const { toasts, dismissToast } = useToast();
	const actions = useActionToasts();

	return (
		<div className="app-toasts" data-placement={aboveChat ? "top" : "bottom"}>
			{/* Action feedback is independent of the notification feed. */}
			<div className="app-toasts-group">
				{actions.map((action) => (
					<ActionCard
						key={`action-${action.id}`}
						action={action}
						onClose={() => dismissActionToast(action.id)}
					/>
				))}
			</div>
			<div className="app-toasts-group" aria-live="polite">
				{toasts.map((toast) => (
					<ToastCard
						key={toast.id}
						toast={toast}
						onClose={() => dismissToast(toast.id)}
					/>
				))}
			</div>
		</div>
	);
}

function ActionCard({
	action,
	onClose,
}: {
	action: ActionToastItem;
	onClose: () => void;
}) {
	return (
		<div className="app-toast animate-slide-up" data-variant={action.tone}>
			<div className="app-toast-main">
				<span className="app-toast-icon" data-tone={action.tone}>
					{action.icon ??
						(action.tone === "error" ? (
							<AlertCircle size={16} aria-hidden="true" />
						) : action.tone === "warning" ? (
							<CircleAlert size={16} aria-hidden="true" />
						) : (
							<Check size={16} aria-hidden="true" />
						))}
				</span>
				<span className="app-toast-text">
					<span
						className="app-toast-title"
						role={
							action.announce
								? action.tone === "error"
									? "alert"
									: "status"
								: undefined
						}
					>
						{action.message}
					</span>
					{action.detail && (
						<span className="app-toast-detail">{action.detail}</span>
					)}
				</span>
				{action.action && (
					<button
						type="button"
						className="app-toast-action"
						onClick={() => {
							action.action?.onClick();
							onClose();
						}}
					>
						{action.action.label}
					</button>
				)}
			</div>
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
