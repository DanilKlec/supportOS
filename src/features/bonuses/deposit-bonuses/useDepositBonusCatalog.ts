import { useMemo } from "react";
import type { BonusProject } from "@/entities/bonus";
import { bonusCurrencyRegistryService } from "@/services/bonus-currency-registry.service";
import type { CurrencyRates } from "@/services/currency.service";
import type { useBonusToolsData } from "../useBonusToolsData";
import {
	buildBonusSearchText,
	buildProjectSearchText,
	FALLBACK_CURRENCIES,
	getSearchTokens,
	matchesTokens,
} from "./bonus-presentation";
import { rankProjectsBySearch } from "./bonus-projects";

/**
 * Everything the deposit bonus page derives from the store: search results,
 * the active project, its currency group and the currencies it can use.
 */
export function useDepositBonusCatalog({
	projects,
	query,
	activeProjectId,
	projectCurrencyGroups,
	bonusToolsData,
	selectedCurrency,
	rates,
}: {
	projects: BonusProject[];
	query: string;
	activeProjectId?: string;
	projectCurrencyGroups: Record<string, string>;
	bonusToolsData: ReturnType<typeof useBonusToolsData>;
	selectedCurrency?: string;
	rates?: CurrencyRates;
}) {
	const rateCurrencies = useMemo(() => {
		const values = new Set([
			...FALLBACK_CURRENCIES,
			...(rates ? Object.keys(rates.rates) : []),
		]);

		return Array.from(values).sort();
	}, [rates]);
	const searchTokens = useMemo(() => getSearchTokens(query), [query]);
	const filteredProjects = useMemo(
		() => rankProjectsBySearch(projects, searchTokens),
		[projects, searchTokens],
	);
	const activeProject =
		filteredProjects.find((project) => project.id === activeProjectId) ??
		filteredProjects[0] ??
		projects.find((project) => project.id === activeProjectId) ??
		projects[0];
	const activeProjectCurrencyGroup = activeProject
		? (projectCurrencyGroups[activeProject.id] ?? "")
		: "";
	const currencyGroupOptions = useMemo(
		() => bonusCurrencyRegistryService.getCurrencyGroupOptions(bonusToolsData),
		[bonusToolsData],
	);
	const activeCurrencyContext = useMemo(
		() =>
			bonusCurrencyRegistryService.getProjectContext(
				activeProject,
				bonusToolsData,
				activeProjectCurrencyGroup,
			),
		[activeProject, activeProjectCurrencyGroup, bonusToolsData],
	);
	const defaultBonusCurrency =
		bonusCurrencyRegistryService.getDefaultCurrency(
			activeProject,
			bonusToolsData,
			activeProjectCurrencyGroup,
		) ??
		selectedCurrency ??
		"USD";
	const currencies = useMemo(
		() =>
			bonusCurrencyRegistryService.getCurrencyOptions({
				project: activeProject,
				data: bonusToolsData,
				tableName: activeProjectCurrencyGroup,
				fallback: rateCurrencies,
			}),
		[activeProject, activeProjectCurrencyGroup, bonusToolsData, rateCurrencies],
	);
	const activeProjectMatchesSearch = activeProject
		? matchesTokens(buildProjectSearchText(activeProject), searchTokens)
		: false;
	const visibleBonuses = useMemo(() => {
		if (!activeProject) return [];
		if (searchTokens.length === 0 || activeProjectMatchesSearch) {
			return activeProject.bonuses;
		}

		return activeProject.bonuses.filter((bonus) =>
			matchesTokens(buildBonusSearchText(bonus), searchTokens),
		);
	}, [activeProject, activeProjectMatchesSearch, searchTokens]);
	const totalBonuses = useMemo(
		() =>
			projects.reduce((total, project) => total + project.bonuses.length, 0),
		[projects],
	);

	return {
		searchTokens,
		filteredProjects,
		activeProject,
		activeProjectCurrencyGroup,
		currencyGroupOptions,
		activeCurrencyContext,
		defaultBonusCurrency,
		currencies,
		visibleBonuses,
		totalBonuses,
	};
}
