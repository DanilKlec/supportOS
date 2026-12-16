import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { subscribeToWorkEvents } from "@/services/work-realtime";
import { useAuthStore } from "@/store/auth.store";
import { WarmSections } from "./WarmSections";
import { useWorkLive } from "./work-live";

const MAIL_KEYS = [["mail-cases"]];
const SHIFT_KEYS = [["work"]];
const TICKET_KEYS = [
	["zammad", "list"],
	["zammad", "ticket"],
	["zammad", "history"],
	["tickets"],
];

/**
 * Listens for "letters or tickets changed" from Supabase Realtime and refreshes the open
 * screens at once. Signals that come in bursts (a sync writing many rows) refresh once.
 */
export function WorkLive({ userId }: { userId: string }) {
	const accessToken = useAuthStore((state) => state.session?.accessToken);
	const client = useQueryClient();
	useEffect(() => {
		const { setConnected, signal } = useWorkLive.getState();
		setConnected(false);
		if (!accessToken) return;
		const timers = new Map<string, number>();
		const later = (name: string, run: () => void) => {
			if (timers.has(name)) return;
			timers.set(
				name,
				window.setTimeout(() => {
					timers.delete(name);
					run();
				}, 800),
			);
		};
		const refresh = (keys: string[][]) => {
			for (const queryKey of keys)
				void client.invalidateQueries({ queryKey }, { cancelRefetch: false });
		};
		const unsubscribe = subscribeToWorkEvents(accessToken, userId, {
			onChange: (kind) =>
				later(kind, () => {
					if (kind === "shift") return refresh(SHIFT_KEYS);
					refresh(kind === "mail" ? MAIL_KEYS : TICKET_KEYS);
					signal(kind);
				}),
			onNotice: () => later("notice", () => signal("notice")),
			onStatus: (status) => {
				const live = status === "SUBSCRIBED";
				setConnected(live);
				// Catch up on what changed while the connection was down.
				if (live) {
					refresh([...MAIL_KEYS, ...TICKET_KEYS, ...SHIFT_KEYS]);
					signal("notice");
				}
			},
		});
		return () => {
			for (const timer of timers.values()) window.clearTimeout(timer);
			unsubscribe();
			useWorkLive.getState().setConnected(false);
		};
	}, [accessToken, client, userId]);
	return <WarmSections />;
}
