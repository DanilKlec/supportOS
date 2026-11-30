import { useEffect } from "react";

import { supabaseService } from "@/services/supabase.service";
import { useAuthStore } from "@/store/auth.store";
import {
	runPresenceHeartbeat,
	sendPresenceHeartbeat,
} from "./presence-heartbeat";

export function ChatPresenceHeartbeat({ userId }: { userId: string }) {
	useEffect(() => {
		let worker: Worker | undefined;
		let fallback: ReturnType<typeof runPresenceHeartbeat> | undefined;

		const accessToken = () => {
			const session = useAuthStore.getState().session;
			return session?.user.id === userId ? session.accessToken : "";
		};
		const updateToken = () => worker?.postMessage(accessToken());
		const wake = () => {
			updateToken();
			fallback?.wake();
		};
		const startFallback = () => {
			worker?.terminate();
			worker = undefined;
			fallback ??= runPresenceHeartbeat(async () => {
				if (!accessToken()) return false;
				const token = await supabaseService.getAccessToken();
				return (
					token === accessToken() && (await sendPresenceHeartbeat(token)).ok
				);
			});
			wake();
		};
		try {
			worker = new Worker(
				new URL("./presence-heartbeat.worker.ts", import.meta.url),
				{
					type: "module",
				},
			);
			worker.onerror = startFallback;
			worker.onmessage = (event: MessageEvent<"refresh-auth">) => {
				if (event.data !== "refresh-auth") return;
				// The existing Auth client owns refresh-token rotation across tabs.
				if (accessToken())
					void supabaseService.getAccessToken().then(updateToken, () => {});
			};
			wake();
		} catch {
			startFallback();
		}
		const unsubscribe = useAuthStore.subscribe((current, previous) => {
			if (current.session?.accessToken !== previous.session?.accessToken)
				wake();
		});
		document.addEventListener("visibilitychange", wake);
		window.addEventListener("online", wake);
		window.addEventListener("pageshow", wake);
		return () => {
			unsubscribe();
			document.removeEventListener("visibilitychange", wake);
			window.removeEventListener("online", wake);
			window.removeEventListener("pageshow", wake);
			worker?.terminate();
			worker = undefined;
			fallback?.stop();
		};
	}, [userId]);

	return null;
}
