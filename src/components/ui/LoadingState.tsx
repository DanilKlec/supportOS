import { useEffect } from "react";
import { t } from "@/shared/i18n";
import { classNames } from "./classNames";
import { ScreenSpinner, Spinner } from "./Spinner";

export interface LoadingStateProps {
	message?: string;
	className?: string;
}

/** Section loading: the ring, centred; the message is for screen readers. */
export function LoadingState({
	message = t("Загружаем данные…"),
	className,
}: LoadingStateProps) {
	return (
		<output
			aria-live="polite"
			aria-busy="true"
			className={classNames(
				"flex min-w-0 items-center justify-center p-6",
				className,
			)}
		>
			<Spinner size={22} />
			<span className="sr-only">{message}</span>
		</output>
	);
}

// Until the first section has shown, a pending route keeps the screen covered:
// the start spinner simply continues instead of the shell flashing in with a
// second loader. After that (or once the agent interacts) it is the same ring
// in the middle of the screen over the open workspace.
let workspaceShown = false;
if (typeof window !== "undefined")
	for (const type of ["pointerdown", "keydown"])
		window.addEventListener(
			type,
			() => {
				workspaceShown = true;
			},
			{ once: true, capture: true },
		);

/** Pending state of a route. */
export function RoutePending() {
	const cover = !workspaceShown;
	useEffect(
		() => () => {
			workspaceShown = true;
		},
		[],
	);
	return <ScreenSpinner label={t("Загружаем раздел…")} cover={cover} />;
}
