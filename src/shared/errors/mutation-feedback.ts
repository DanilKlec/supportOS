import { MutationCache } from "@tanstack/react-query";
import { t } from "@/shared/i18n";
import { showActionToast, showErrorToast } from "./error-toasts";

type ActionFeedback = false | "error" | { success: string };

declare module "@tanstack/react-query" {
	interface Register {
		mutationMeta: Record<string, unknown> & { actionFeedback?: ActionFeedback };
	}
}

/** Match the user-visible result, not an HTTP 200 containing an operation warning. */
export function createActionMutationCache() {
	return new MutationCache({
		onError: (error, _variables, _context, mutation) => {
			if (mutation.meta?.actionFeedback === false) return;
			if (error instanceof Error && error.name === "AbortError") return;
			showErrorToast(error instanceof Error ? error.message : t("Ошибка"));
		},
		onSuccess: (result, _variables, _context, mutation) => {
			const feedback = mutation.meta?.actionFeedback;
			if (feedback === false || feedback === "error") return;
			if (result && typeof result === "object") {
				const data = result as Record<string, unknown>;
				if (
					data.invited === false ||
					data.ok === false ||
					data.success === false
				) {
					showActionToast(
						typeof data.warning === "string" ? data.warning : t("Ошибка"),
						"error",
					);
					return;
				}
				if (typeof data.warning === "string" && data.warning.trim()) {
					showActionToast(data.warning, "warning");
					return;
				}
			}
			showActionToast(feedback?.success ?? t("Готово"));
		},
	});
}
