import { authenticatedFetch } from "@/services/authenticated-fetch";
import { t } from "@/shared/i18n";

export type BonusCatalogStatus = "active" | "upcoming" | "expired" | "archived";
export type BonusCatalogView =
	| ""
	| "active"
	| "upcoming"
	| "ending"
	| "archive";
export type BonusDirection = "" | "casino" | "sport";
export type BonusSection = "" | "vip" | "nodep";

export type BonusConditions = Partial<Record<string, string>>;

export type BonusCatalogRecord = {
	id: string;
	project: string;
	name: string;
	segment: string;
	bonus_type: string;
	vip?: boolean;
	date_start: string | null;
	date_end: string | null;
	status: BonusCatalogStatus;
	fields: BonusConditions;
	details?: BonusConditions;
	source?: "slack" | "manual" | "import";
	archived?: boolean;
	is_vip?: boolean;
	is_nodep?: boolean;
	direction?: "casino" | "sport";
	created_by_name?: string;
	created_at: string;
	updated_by_name?: string;
	updated_at?: string;
};

export type BonusCatalogPageData = {
	items: BonusCatalogRecord[];
	projects: string[];
	types?: string[];
	total: number;
	counts?: {
		active: number;
		upcoming: number;
		ending: number;
		archive: number;
	};
};

export type BonusCatalogFilters = {
	project: string;
	type: string;
	status: BonusCatalogView;
	search: string;
	direction?: BonusDirection;
	section?: BonusSection;
	sort?: "" | "oldest";
	limit: number;
	offset: number;
};

export type BonusDraft = {
	project: string;
	name: string;
	bonus_type: string;
	segment: string;
	vip: boolean;
	date_start: string | null;
	date_end: string | null;
	fields: BonusConditions;
	details: BonusConditions;
};

export type TemplateKind = "casino" | "vip" | "nodep" | "sport";

/** A message for a player, filled from a bonus by «Сформировать». */
export type BonusTemplate = {
	id: string;
	kind: TemplateKind;
	name: string;
	body: string;
	project: string | null;
	position: number;
	updated_by_name?: string;
	updated_at?: string;
};

export type BonusHistoryEntry = {
	id: number;
	bonus_id: string;
	action: "create" | "update" | "archive" | "restore" | "delete" | "import";
	actor_name: string;
	snapshot: BonusCatalogRecord;
	at: string;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
	const response = await authenticatedFetch(path, init);
	const body = await response.json().catch(() => undefined);
	if (!response.ok || !body) {
		throw new Error(
			body?.error ?? t("Не удалось загрузить справочник бонусов"),
		);
	}
	return body as T;
}

export async function getBonusCatalog(
	filters: BonusCatalogFilters,
	signal?: AbortSignal,
): Promise<BonusCatalogPageData> {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(filters)) {
		if (value !== "" && value !== undefined) params.set(key, String(value));
	}
	const body = await request<BonusCatalogPageData>(
		`/api/bonus-catalog?${params}`,
		{ signal },
	);
	if (!Array.isArray(body.items))
		throw new Error(t("Не удалось загрузить справочник бонусов"));
	return body;
}

/** A project of the catalogue; group, table and archived come from BonusHub's project list. */
export type BonusCatalogProject = {
	code: string;
	name: string;
	group?: "" | "B2C" | "B2B";
	currency_table?: string;
	archived?: boolean;
	active?: number;
};

export async function getBonusProjects(signal?: AbortSignal) {
	const body = await request<{ projects: BonusCatalogProject[] }>(
		"/api/bonus-catalog?view=projects",
		{ signal },
	);
	return body.projects;
}

/** Projects with the number of bonuses running today. */
export async function getBonusProjectCounts(signal?: AbortSignal) {
	const body = await request<{
		projects: (BonusCatalogProject & { active: number })[];
	}>("/api/bonus-catalog?view=projects&counts=1", { signal });
	return body.projects;
}

export async function getBonusTemplates(signal?: AbortSignal) {
	const body = await request<{ templates: BonusTemplate[] }>(
		"/api/bonus-catalog?view=templates",
		{ signal },
	);
	return body.templates;
}

export function getBonusHistory(
	{ bonus, search, offset }: { bonus?: string; search: string; offset: number },
	signal?: AbortSignal,
) {
	const params = new URLSearchParams({
		view: "history",
		offset: String(offset),
	});
	if (bonus) params.set("bonus", bonus);
	if (search) params.set("search", search);
	return request<{ items: BonusHistoryEntry[]; total: number }>(
		`/api/bonus-catalog?${params}`,
		{ signal },
	);
}

function post<T>(payload: Record<string, unknown>) {
	return request<T>("/api/bonus-catalog", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
}

export const saveBonus = (id: string | null, bonus: BonusDraft) =>
	post<{ bonus: BonusCatalogRecord }>({ action: "save", id, bonus });
export const setBonusArchived = (id: string, archived: boolean) =>
	post<{ bonus: BonusCatalogRecord }>({
		action: archived ? "archive" : "restore",
		id,
	});
export const deleteBonus = (id: string) =>
	post<{ ok: true }>({ action: "delete", id });
export const saveBonusTemplate = (
	id: string | null,
	template: Omit<BonusTemplate, "id">,
) =>
	post<{ template: BonusTemplate }>({ action: "template_save", id, template });
export const saveBonusProject = (project: BonusCatalogProject) =>
	post<{ project: BonusCatalogProject }>({ action: "project_save", project });
export const deleteBonusTemplate = (id: string) =>
	post<{ ok: true }>({ action: "template_delete", id });
export const purgeBonusArchive = (before: string) =>
	post<{ deleted: number }>({ action: "purge", before });
/** «Из текста»: the server parses an announcement or a sheet link and returns drafts without storing them. */
export const parseBonusText = (text: string) =>
	post<{ bonuses: BonusDraft[]; warnings: string[] }>({
		action: "parse",
		text,
	});
