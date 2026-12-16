import { createClient } from "@supabase/supabase-js";

export type WorkRealtimeStatus =
	| "SUBSCRIBED"
	| "CHANNEL_ERROR"
	| "TIMED_OUT"
	| "CLOSED";
export type WorkChange = "mail" | "tickets" | "shift";

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = (
	import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
	import.meta.env.VITE_SUPABASE_ANON_KEY
)?.trim();

/**
 * Bare "something changed" signals for the work queues (letters, tickets) and the person's
 * own notices. They carry no data: the screens re-read through the server with their own rights.
 */
export function subscribeToWorkEvents(
	accessToken: string,
	userId: string,
	handlers: {
		onChange: (kind: WorkChange) => void;
		onNotice: () => void;
		onStatus: (status: WorkRealtimeStatus) => void;
	},
) {
	if (!url || !key) {
		handlers.onStatus("CHANNEL_ERROR");
		return () => undefined;
	}
	const client = createClient(url, key, {
		accessToken: async () => accessToken,
		realtime: { worker: typeof Worker !== "undefined" },
	});
	let disposed = false;
	const work = client
		.channel("supportos:work", { config: { private: true } })
		.on("broadcast", { event: "work_changed" }, (message) => {
			const kind = (message.payload as { kind?: string } | undefined)?.kind;
			if (kind === "mail" || kind === "tickets" || kind === "shift")
				handlers.onChange(kind);
		});
	const personal = client
		.channel(`supportos:user:${userId}`, { config: { private: true } })
		.on("broadcast", { event: "notice" }, handlers.onNotice);
	const statuses = { work: "", personal: "" };
	const report = (channel: keyof typeof statuses, status: string) => {
		if (disposed) return;
		statuses[channel] = status;
		// Live only while both channels listen; anything else falls back to polling.
		if (statuses.work === "SUBSCRIBED" && statuses.personal === "SUBSCRIBED")
			handlers.onStatus("SUBSCRIBED");
		else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status))
			handlers.onStatus(status as WorkRealtimeStatus);
	};
	void client.realtime
		.setAuth(accessToken)
		.then(() => {
			if (disposed) return;
			work.subscribe((status) => report("work", status));
			personal.subscribe((status) => report("personal", status));
		})
		.catch(() => report("work", "CHANNEL_ERROR"));
	return () => {
		disposed = true;
		void client.removeChannel(work);
		void client.removeChannel(personal);
	};
}
