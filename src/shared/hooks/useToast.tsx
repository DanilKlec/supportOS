import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useState,
} from "react";

interface ToastAction {
	label: string;
	onClick: () => void;
}

interface ToastOptions {
	action?: ToastAction;
	duration?: number;
	/** A second, muted line: who wrote, which ticket, which letter. */
	detail?: string;
	/** Shown in a small tile on the left; makes the whole toast open the action. */
	icon?: ReactNode;
	/** Colours the icon like the notification center does. */
	tone?: string;
}

export interface Toast extends Omit<ToastOptions, "duration"> {
	id: number;
	message: string;
}

interface ToastContextValue {
	showToast: (message: string, options?: ToastOptions) => void;
	dismissToast: (id: number) => void;
	toasts: Toast[];
}

const ToastContext = createContext<ToastContextValue | null>(null);

let toastId = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
	const [toasts, setToasts] = useState<Toast[]>([]);

	const dismissToast = useCallback((id: number) => {
		setToasts((prev) => prev.filter((t) => t.id !== id));
	}, []);

	const showToast = useCallback(
		(message: string, options?: ToastOptions) => {
			const id = ++toastId;
			const { duration, ...rest } = options ?? {};
			// A burst of alerts keeps only the three newest on screen.
			setToasts((prev) => [...prev.slice(-2), { id, message, ...rest }]);
			setTimeout(() => dismissToast(id), duration ?? 3500);
		},
		[dismissToast],
	);

	return (
		<ToastContext.Provider value={{ showToast, dismissToast, toasts }}>
			{children}
		</ToastContext.Provider>
	);
}

export function useToast() {
	const ctx = useContext(ToastContext);
	if (!ctx) throw new Error("useToast must be used within ToastProvider");
	return ctx;
}
