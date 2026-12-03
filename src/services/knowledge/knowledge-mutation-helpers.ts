/** Pure helpers behind knowledge mutations: ids, slugs, tags and translations. */
import type { Bind, BindHistoryEntry, BindTranslation } from "@/entities/bind";
import { clone, now } from "./knowledge-import-export";

export function uniqueIds(ids: string[]) {
	return Array.from(new Set(ids.filter(Boolean)));
}

export function createId(prefix: string) {
	const random =
		typeof crypto !== "undefined" && "randomUUID" in crypto
			? crypto.randomUUID()
			: `${Date.now()}-${Math.random().toString(36).slice(2)}`;

	return `${prefix}-${random}`;
}

export function slugify(value: string) {
	const slug = value
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");

	return slug || `bind-${Date.now()}`;
}

export function uniqueSlug(slug: string, binds: Bind[], currentId?: string) {
	const base = slugify(slug);
	let next = base;
	let index = 2;

	while (binds.some((bind) => bind.id !== currentId && bind.slug === next)) {
		next = `${base}-${index}`;
		index += 1;
	}

	return next;
}

export function normalizeTags(tags?: string[]) {
	return Array.from(
		new Set((tags ?? []).map((tag) => tag.trim()).filter(Boolean)),
	);
}

export function normalizeTranslations(
	translations: BindTranslation[] | undefined,
	language: string,
	title: string,
	content: string,
) {
	const next = translations?.length
		? translations.map((translation) => ({
				...translation,
				updatedAt: translation.updatedAt || now(),
			}))
		: [];
	const existing = next.find(
		(translation) => translation.language === language,
	);

	if (existing) {
		existing.title = existing.title || title;
		existing.content = existing.content || content;
		existing.updatedAt = now();
	} else {
		next.push({
			language,
			title,
			content,
			updatedAt: now(),
		});
	}

	return next;
}

export function createBindHistoryEntry(bind: Bind): BindHistoryEntry {
	return {
		id: createId("history"),
		createdAt: now(),
		slug: bind.slug,
		tags: [...bind.tags],
		translations: clone(bind.translations),
	};
}

export function updateTranslation(
	translations: BindTranslation[],
	language: string,
	title?: string,
	content?: string,
) {
	const next = [...translations];
	const index = next.findIndex(
		(translation) => translation.language === language,
	);
	const previous = index >= 0 ? next[index] : undefined;

	const updated: BindTranslation = {
		language,
		title: title ?? previous?.title ?? "",
		content: content ?? previous?.content ?? "",
		updatedAt: now(),
		aiGenerated: previous?.aiGenerated,
		agentInstructions: previous?.agentInstructions,
	};

	if (index >= 0) {
		next[index] = updated;
	} else {
		next.push(updated);
	}

	return next;
}
