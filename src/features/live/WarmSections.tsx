import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { canAccessPage } from "../../../shared/access.js";
import { useAuthStore } from "@/store/auth.store";

/** The sections a support shift lives in; their code loads while the browser is idle. */
const WORK_SECTIONS = ["/tickets", "/inbox", "/mail"] as const;

type IdleWindow = Window & {
	requestIdleCallback?: (
		run: () => void,
		options?: { timeout: number },
	) => number;
	cancelIdleCallback?: (id: number) => void;
};

/**
 * After sign-in, quietly loads the code of the main work sections, so the first
 * switch to tickets, chats or mail opens without a loader.
 */
export function WarmSections() {
	const router = useRouter();
	const access = useAuthStore((state) => state.session?.user.access);
	useEffect(() => {
		if (!access) return;
		const view = window as IdleWindow;
		let cancelled = false;
		const sections = WORK_SECTIONS.filter((to) => canAccessPage(access, to));
		const warm = async () => {
			for (const to of sections) {
				if (cancelled) return;
				await router.preloadRoute({ to }).catch(() => undefined);
			}
		};
		const start = () => void warm();
		const timer = window.setTimeout(() => {
			if (view.requestIdleCallback)
				view.requestIdleCallback(start, { timeout: 5_000 });
			else start();
		}, 3_000);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [access, router]);
	return null;
}
