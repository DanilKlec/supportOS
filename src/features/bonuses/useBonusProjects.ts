import { useQuery } from "@tanstack/react-query";
import { getBonusProjects } from "@/services/bonus-catalog.service";

/** The catalogue's projects, shared by the page, the form and the tabs. */
export function useBonusProjects(enabled = true) {
	return useQuery({
		enabled,
		queryKey: ["bonus-catalog", "projects"],
		queryFn: ({ signal }) => getBonusProjects(signal),
		staleTime: 5 * 60_000,
	});
}
