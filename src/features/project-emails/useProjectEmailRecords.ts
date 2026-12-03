import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { contentApi } from "@/services/shared-content.service";
import { useAuthStore } from "@/store/auth.store";
import { useProjectEmailStore } from "@/store/project-email.store";
import { can } from "../../../shared/access.js";

/**
 * Project emails feed the {email} picker when a bind is copied. They used to
 * be loaded at start-up; now the picker loads them itself when nothing has
 * filled the store yet (the Project Emails page also fills it).
 */
export function useProjectEmailRecords() {
	const user = useAuthStore((state) => state.session?.user);
	const records = useProjectEmailStore((state) => state.records);
	const setRecords = useProjectEmailStore((state) => state.setRecords);
	const empty = records.length === 0;
	const query = useQuery({
		queryKey: ["shared-publication", user?.id, "emails", "shared"],
		queryFn: () => contentApi("emails"),
		enabled: empty && Boolean(user?.id) && can(user?.access, "projects.read"),
		staleTime: 60000,
		refetchOnWindowFocus: false,
		retry: false,
	});
	const loaded = query.data?.data;

	useEffect(() => {
		if (empty && loaded?.length) setRecords(loaded);
	}, [empty, loaded, setRecords]);

	return empty && loaded ? loaded : records;
}
