import type { ManagedRole } from "./account-types";

/** The highest hierarchy level among the held roles; 0 without roles. */
export function roleLevel(
	catalog: Pick<ManagedRole, "id" | "level">[],
	held: (string | { id: string })[] = [],
) {
	return Math.max(
		0,
		...held.map(
			(role) =>
				catalog.find(
					(r) => r.id === (typeof role === "string" ? role : role.id),
				)?.level ?? 0,
		),
	);
}
