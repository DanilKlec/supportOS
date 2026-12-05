import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { mailService } from "@/services/mail.service";

const refreshed = [
	["mail", "queue"],
	["mail", "folder"],
	["mail", "stats"],
	["mail", "folder-counts"],
];

/**
 * Asks every few seconds when a mailbox last
 * changed (Gmail push or the server probe) and refreshes the mail screens right away, instead of waiting for
 * their own slower polls.
 */
export function useMailPushRefresh(userId: string | undefined, enabled = true) {
	const client = useQueryClient();
	const seen = useRef<string | null | undefined>(undefined);
	const changes = useQuery({
		queryKey: ["mail", "changes", userId],
		queryFn: ({ signal }) => mailService.changes(signal),
		enabled: Boolean(userId) && enabled,
		refetchInterval: (query) => (query.state.data?.push ? 4_000 : false),
		staleTime: 3_000,
		retry: false,
	});
	const at = changes.data?.at;
	useEffect(() => {
		if (at === undefined) return;
		const previous = seen.current;
		seen.current = at;
		if (previous === undefined || previous === at) return;
		for (const queryKey of refreshed)
			void client.invalidateQueries({ queryKey });
	}, [at, client]);
}
