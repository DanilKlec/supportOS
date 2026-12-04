import { Loader2 } from "lucide-react";
import { t } from "@/shared/i18n";
import { classNames } from "./classNames";

export interface LoadingStateProps {
	message?: string;
	className?: string;
}

export function LoadingState({
	message = t("Загружаем данные…"),
	className,
}: LoadingStateProps) {
	return (
		<output
			aria-live="polite"
			aria-busy="true"
			className={classNames(
				"flex min-w-0 items-center gap-2 break-words p-4 text-sm text-muted",
				className,
			)}
		>
			<Loader2
				size={15}
				aria-hidden="true"
				className="shrink-0 animate-spin motion-reduce:animate-none"
			/>
			<span className="min-w-0">{message}</span>
		</output>
	);
}

/** Pending state for a section that opens inside the workspace shell. */
export function RoutePending() {
	return (
		<div className="flex min-h-[40vh] flex-1 items-center justify-center">
			<LoadingState message={t("Загружаем раздел…")} />
		</div>
	);
}
