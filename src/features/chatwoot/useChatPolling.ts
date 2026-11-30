import { useCallback, useEffect, useRef } from "react";

export function useChatPolling(realtime: boolean) {
	const disconnectedAt = useRef(Date.now());
	useEffect(() => {
		if (!realtime) disconnectedAt.current = Date.now();
	}, [realtime]);

	return useCallback(() => {
		// Periodically reconcile state if a webhook was missed while connected.
		if (realtime) return 60_000;
		const elapsed = Date.now() - disconnectedAt.current;
		if (elapsed < 30_000) return 10_000;
		if (elapsed < 90_000) return 20_000;
		return 45_000;
	}, [realtime]);
}
