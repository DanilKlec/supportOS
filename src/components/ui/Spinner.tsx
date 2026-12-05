import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { classNames } from "./classNames";

export interface SpinnerProps {
	/** Diameter in pixels. */
	size?: number;
	className?: string;
}

/** The app's single loading indicator: a thin rotating ring. */
export function Spinner({ size = 28, className }: SpinnerProps) {
	return (
		<span
			aria-hidden="true"
			className={classNames("app-spinner", className)}
			style={{ "--spinner-size": `${size}px` } as CSSProperties}
		/>
	);
}

/**
 * Full-screen loading: the ring in the middle of the viewport, at exactly the
 * place where the start screen shows it, so loading reads as one continuous
 * spinner from the first paint until the page is ready.
 * `cover` hides whatever is behind (the shell during the first load).
 */
export function ScreenSpinner({
	label,
	cover = true,
}: {
	label: string;
	cover?: boolean;
}) {
	// Portalled to <body>: inside the shell a parent stacking context (glass
	// blur, sticky header) would otherwise paint over the cover.
	return createPortal(
		<div
			role="status"
			aria-live="polite"
			aria-busy="true"
			className={classNames(
				"fixed inset-0 z-40 flex items-center justify-center",
				cover ? "app-loading-screen bg-background" : "pointer-events-none",
			)}
		>
			<Spinner />
			<span className="sr-only">{label}</span>
		</div>,
		document.body,
	);
}
