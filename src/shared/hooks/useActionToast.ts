import { showActionToast } from "#/shared/errors/error-toasts";

/** Use the same feedback as mutation-backed actions in custom async handlers. */
export function useActionToast() {
	return showActionToast;
}
