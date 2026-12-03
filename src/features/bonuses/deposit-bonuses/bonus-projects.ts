import type {
	BonusProject,
	DepositBonus,
	DepositBonusTranslation,
} from "@/entities/bonus";
import type { ProjectCatalogEntry } from "@/services/project-catalog.service";
import { getProjectSearchScore } from "./bonus-presentation";

/**
 * Lays the bonus data over the canonical project catalog: every catalog
 * project is listed (matched by id, then by slug) and bonus projects the
 * catalog does not know yet stay visible after it.
 */
export function mergeCatalogProjects(
	bonusDataProjects: BonusProject[],
	catalog: ProjectCatalogEntry[],
): BonusProject[] {
	if (!catalog.length) return bonusDataProjects;

	const dataById = new Map(
		bonusDataProjects.map((project) => [project.id, project]),
	);
	const dataBySlug = new Map(
		bonusDataProjects.map((project) => [project.slug.toLowerCase(), project]),
	);
	const matchedDataIds = new Set<string>();
	const canonicalProjects: BonusProject[] = catalog.map((project) => {
		const bonusData =
			dataById.get(project.id) ?? dataBySlug.get(project.slug.toLowerCase());
		if (bonusData) matchedDataIds.add(bonusData.id);

		return {
			id: project.id,
			name: bonusData?.name ?? project.name,
			slug: project.slug,
			bonuses: bonusData?.bonuses ?? [],
			updatedAt: bonusData?.updatedAt ?? "",
			...(bonusData?.sheetId ? { sheetId: bonusData.sheetId } : {}),
			...(bonusData?.sourceUrl ? { sourceUrl: bonusData.sourceUrl } : {}),
			...(bonusData?.sourceHash ? { sourceHash: bonusData.sourceHash } : {}),
		};
	});

	// Keep unmatched legacy drafts visible until their IDs are mapped server-side.
	return [
		...canonicalProjects,
		...bonusDataProjects.filter((project) => !matchedDataIds.has(project.id)),
	];
}

/** Keeps matching projects, best score first and then by name. */
export function rankProjectsBySearch(
	projects: BonusProject[],
	tokens: string[],
): BonusProject[] {
	if (tokens.length === 0) return projects;

	return projects
		.map((project) => ({
			project,
			score: getProjectSearchScore(project, tokens),
		}))
		.filter((item) => item.score >= 0)
		.sort((first, second) => {
			if (second.score !== first.score) return second.score - first.score;

			return first.project.name.localeCompare(second.project.name);
		})
		.map((item) => item.project);
}

/** True when an edit changes what operators read, so the bonus must be re-checked. */
export function hasBonusContentChanged(
	bonus: DepositBonus,
	next: {
		name: string;
		content: string;
		translations: DepositBonusTranslation[];
		minDepositAmount: DepositBonus["minDepositAmount"];
		minDepositCurrency: string;
	},
) {
	return (
		next.name !== bonus.name ||
		next.content !== bonus.content ||
		JSON.stringify(next.translations.map((t) => [t.language, t.content])) !==
			JSON.stringify(
				(bonus.translations ?? []).map((t) => [t.language, t.content]),
			) ||
		next.minDepositAmount !== bonus.minDepositAmount ||
		next.minDepositCurrency !== bonus.minDepositCurrency
	);
}
