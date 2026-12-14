import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { contentApi } from "@/services/shared-content.service";
import { useAuthStore } from "@/store/auth.store";
import { useBonusToolsStore } from "@/store/bonus-tools.store";
import { can } from "../../../shared/access.js";

/**
 * Bonus currency tables drive the "convert to the player's currency" swap in
 * deposit bonuses. They used to be loaded at start-up; now any page that
 * converts loads them itself when nothing has filled the store yet.
 */
export function useBonusToolsData() {
	return useBonusToolsLoad().data;
}

/**
 * Same as useBonusToolsData, plus whether the load has finished, so a page
 * can tell "no currency tables saved" apart from "still loading".
 */
export function useBonusToolsLoad() {
	const user = useAuthStore((state) => state.session?.user);
	const data = useBonusToolsStore((state) => state.data);
	const setData = useBonusToolsStore((state) => state.setData);
	const enabled =
		!data && Boolean(user?.id) && can(user?.access, "bonuses.read");
	const tools = useQuery({
		queryKey: ["shared-publication", user?.id, "bonus-tools", "shared"],
		queryFn: () => contentApi("bonus-tools"),
		enabled,
		staleTime: 60000,
		refetchOnWindowFocus: false,
		retry: false,
	});
	const loaded = tools.data?.data[0];

	useEffect(() => {
		if (!data && loaded) setData(loaded);
	}, [data, loaded, setData]);

	const settled = Boolean(data) || tools.isFetched || !enabled;
	return { data: data ?? loaded, settled };
}
