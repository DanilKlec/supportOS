import type { ReactNode } from "react";
import { t } from "@/shared/i18n";
import { classNames } from "./classNames";

export interface EmptyStateProps {
	title?: string;
	description?: ReactNode;
	action?: ReactNode;
	/** An icon turns the box into a centred page-level empty state. */
	icon?: ReactNode;
	className?: string;
}

export function EmptyState({
	title = t("Здесь пока нет данных."),
	description,
	action,
	icon,
	className,
}: EmptyStateProps) {
	return (
		<div
			className={classNames(
				"min-w-0 break-words rounded-xl border border-dashed border-border bg-background text-sm",
				icon ? "grid justify-items-center px-6 py-12 text-center" : "p-4",
				className,
			)}
		>
			{icon && (
				<span
					aria-hidden="true"
					className="mb-3 grid size-11 place-items-center rounded-full bg-surface-elevated text-muted"
				>
					{icon}
				</span>
			)}
			<p className="font-medium text-foreground">{title}</p>
			{description && <p className="mt-2 max-w-md text-muted">{description}</p>}
			{action && <div className="ui-actions mt-3">{action}</div>}
		</div>
	);
}
