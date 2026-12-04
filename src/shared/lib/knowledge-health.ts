import type { Bind } from "@/entities/bind";
import type { KnowledgeCategory, KnowledgeFolder } from "@/entities/knowledge";
import { languages } from "@/entities/language";
import { t } from "@/shared/i18n";
import { getBindTitle, normalizeSearchValue } from "@/shared/lib/bind-search";

export type KnowledgeHealthSeverity = "critical" | "warning" | "info";

export interface KnowledgeHealthIssue {
	id: string;
	title: string;
	description: string;
	severity: KnowledgeHealthSeverity;
	bindId?: string;
	folderId?: string;
	categoryId?: string;
}

export interface KnowledgeHealthReport {
	issues: KnowledgeHealthIssue[];
	stats: {
		activeBinds: number;
		archivedBinds: number;
		duplicates: number;
		missingTranslations: number;
		emptyContent: number;
		unusedFolders: number;
		orphanedBinds: number;
	};
}

function getContentKey(bind: Bind) {
	return normalizeSearchValue(
		bind.translations
			.map((translation) => translation.content)
			.filter(Boolean)
			.join(" "),
	);
}

export function getKnowledgeHealthReport({
	binds,
	categories,
	folders,
}: {
	binds: Bind[];
	categories: KnowledgeCategory[];
	folders: KnowledgeFolder[];
}): KnowledgeHealthReport {
	const categoryIds = new Set(categories.map((category) => category.id));
	const folderIds = new Set(folders.map((folder) => folder.id));
	const activeBinds = binds.filter((bind) => !bind.archived);
	const archivedBinds = binds.filter((bind) => bind.archived);
	const issues: KnowledgeHealthIssue[] = [];
	for (const bind of activeBinds) {
		if (Date.parse(bind.updatedAt) < Date.now() - 90 * 86400000) {
			issues.push({
				id: `stale-${bind.id}`,
				title: t("Материал давно не обновлялся"),
				description: t(
					"{getBindTitle}: более 90 дней без изменений. Проверьте актуальность.",
					{ getBindTitle: getBindTitle(bind) },
				),
				severity: "info",
				bindId: bind.id,
			});
		}
	}

	for (const group of getDuplicateGroups(binds)) {
		if (group.length < 2) continue;

		for (const bind of group) {
			issues.push({
				id: `duplicate-${bind.id}`,
				title: t("Возможный дубль"),
				description: t(
					"{getBindTitle}: содержимое повторяется в других биндах ({value}).",
					{ getBindTitle: getBindTitle(bind), value: group.length - 1 },
				),
				severity: "warning",
				bindId: bind.id,
			});
		}
	}

	for (const bind of activeBinds) {
		const filledTranslations = bind.translations.filter((translation) =>
			translation.content.trim(),
		);
		const languageCodes = new Set(
			filledTranslations.map((translation) => translation.language),
		);
		const missingLanguages = languages
			.map((language) => language.code)
			.filter((code) => !languageCodes.has(code));

		if (filledTranslations.length === 0) {
			issues.push({
				id: `empty-${bind.id}`,
				title: t("Пустой бинд"),
				description: t("{getBindTitle}: содержимое не заполнено.", {
					getBindTitle: getBindTitle(bind),
				}),
				severity: "critical",
				bindId: bind.id,
			});
		}

		if (missingLanguages.length > 0) {
			issues.push({
				id: `missing-lang-${bind.id}`,
				title: t("Нет переводов"),
				description: t("{getBindTitle}: отсутствуют переводы на языки {map}.", {
					getBindTitle: getBindTitle(bind),
					map: missingLanguages.map((code) => code.toUpperCase()).join(", "),
				}),
				severity: "warning",
				bindId: bind.id,
			});
		}

		if (bind.tags.length === 0) {
			issues.push({
				id: `no-tags-${bind.id}`,
				title: t("Нет тегов"),
				description: t("{getBindTitle}: нет тегов для фильтрации.", {
					getBindTitle: getBindTitle(bind),
				}),
				severity: "info",
				bindId: bind.id,
			});
		}

		if (
			bind.translations.some((translation) => translation.content.length > 1200)
		) {
			issues.push({
				id: `long-${bind.id}`,
				title: t("Длинный текст"),
				description: t(
					"{getBindTitle}: текст может быть трудно просмотреть быстро.",
					{ getBindTitle: getBindTitle(bind) },
				),
				severity: "info",
				bindId: bind.id,
			});
		}

		if (!categoryIds.has(bind.categoryId)) {
			issues.push({
				id: `orphan-category-${bind.id}`,
				title: t("Нет категории"),
				description: t(
					"{getBindTitle}: указанная категория больше не существует.",
					{ getBindTitle: getBindTitle(bind) },
				),
				severity: "critical",
				bindId: bind.id,
			});
		}

		if (bind.folderId && !folderIds.has(bind.folderId)) {
			issues.push({
				id: `orphan-folder-${bind.id}`,
				title: t("Нет папки"),
				description: t(
					"{getBindTitle}: указанная папка больше не существует.",
					{ getBindTitle: getBindTitle(bind) },
				),
				severity: "critical",
				bindId: bind.id,
			});
		}
	}

	for (const folder of folders) {
		const hasChildFolder = folders.some((item) => item.parentId === folder.id);
		const hasBind = activeBinds.some((bind) => bind.folderId === folder.id);

		if (!hasChildFolder && !hasBind) {
			issues.push({
				id: `unused-folder-${folder.id}`,
				title: t("Неиспользуемая папка"),
				description: t("{name}: нет биндов или вложенных папок.", {
					name: folder.name,
				}),
				severity: "info",
				folderId: folder.id,
				categoryId: folder.categoryId,
			});
		}
	}

	return {
		issues,
		stats: {
			activeBinds: activeBinds.length,
			archivedBinds: archivedBinds.length,
			duplicates: issues.filter((issue) => issue.id.startsWith("duplicate-"))
				.length,
			missingTranslations: issues.filter((issue) =>
				issue.id.startsWith("missing-lang-"),
			).length,
			emptyContent: issues.filter((issue) => issue.id.startsWith("empty-"))
				.length,
			unusedFolders: issues.filter((issue) =>
				issue.id.startsWith("unused-folder-"),
			).length,
			orphanedBinds: issues.filter(
				(issue) =>
					issue.id.startsWith("orphan-category-") ||
					issue.id.startsWith("orphan-folder-"),
			).length,
		},
	};
}

export function getDuplicateGroups(binds: Bind[]): Bind[][] {
	const groups = new Map<string, Bind[]>();
	for (const bind of binds.filter((b) => !b.archived)) {
		const key = getContentKey(bind);
		if (key.length > 16) groups.set(key, [...(groups.get(key) ?? []), bind]);
	}
	return [...groups.values()].filter((group) => group.length > 1);
}
