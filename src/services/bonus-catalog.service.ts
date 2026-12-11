import { authenticatedFetch } from "@/services/authenticated-fetch";
import { t } from "@/shared/i18n";

export type BonusCatalogStatus = "active" | "upcoming" | "expired" | "archived";

export type BonusCatalogRecord = {
	id: string;
	project: string;
	name: string;
	segment: string;
	bonus_type: string;
	date_start: string | null;
	date_end: string | null;
	status: BonusCatalogStatus;
	fields: Record<string, string>;
	created_at: string;
};

export type BonusCatalogPageData = {
	items: BonusCatalogRecord[];
	projects: string[];
	types?: string[];
	total: number;
};

export type BonusCatalogFilters = {
	project: string;
	type: string;
	status: BonusCatalogStatus | "";
	search: string;
	limit: number;
	offset: number;
};

export async function getBonusCatalog(
	filters: BonusCatalogFilters,
	signal?: AbortSignal,
): Promise<BonusCatalogPageData> {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(filters)) {
		if (value !== "") params.set(key, String(value));
	}
	const response = await authenticatedFetch(`/api/bonus-catalog?${params}`, {
		signal,
	});
	const body = await response.json().catch(() => undefined);
	if (!response.ok || !body || !Array.isArray(body.items)) {
		throw new Error(
			body?.error ?? t("Не удалось загрузить справочник бонусов"),
		);
	}
	return body;
}
