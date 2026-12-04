import type { Bind, BindTranslation } from "@/entities/bind";
import { languages } from "@/entities/language";
import type { CheckIssue } from "@/services/answer-assistant.service";
import { localeTag, t } from "@/shared/i18n";

export function getTranslation(bind: Bind, language: string): BindTranslation {
	return (
		bind.translations.find(
			(translation) => translation.language === language,
		) ??
		bind.translations.find((translation) => translation.language === "ru") ??
		bind.translations.find((translation) => translation.language === "en") ??
		bind.translations[0] ?? {
			language,
			title: bind.slug,
			content: "",
			updatedAt: new Date().toISOString(),
		}
	);
}

export function getLanguageName(code: string) {
	const names: Record<string, string> = {
		ru: t("Русский"),
		en: t("Английский"),
		de: t("Немецкий"),
		pt: t("Португальский"),
		el: t("Греческий"),
	};
	return names[code] ?? code;
}

function normalizeDuplicateText(value: string) {
	return value.toLowerCase().replace(/\s+/g, " ").trim();
}

export function getQualityIssues(bind: Bind, binds: Bind[]) {
	const issues: string[] = [];
	const languagesWithContent = new Set(
		bind.translations
			.filter((translation) => translation.content.trim())
			.map((translation) => translation.language),
	);
	const missingLanguages = languages
		.map((language) => language.code)
		.filter((code) => !languagesWithContent.has(code));
	const duplicateContent = normalizeDuplicateText(
		bind.translations[0]?.content ?? "",
	);

	if (missingLanguages.length > 0) {
		issues.push(
			t("Нет переводов: {map}", {
				map: missingLanguages.map((code) => code.toUpperCase()).join(", "),
			}),
		);
	}

	if (bind.tags.length === 0) {
		issues.push(t("Нет тегов"));
	}

	if (
		bind.translations.some((translation) => translation.content.length > 1200)
	) {
		issues.push(t("Длинный текст"));
	}

	if (
		duplicateContent &&
		binds.some(
			(item) =>
				item.id !== bind.id &&
				!item.archived &&
				item.translations.some(
					(translation) =>
						normalizeDuplicateText(translation.content) === duplicateContent,
				),
		)
	) {
		issues.push(t("Возможный дубликат"));
	}

	return issues;
}

export function formatDate(value?: string) {
	if (!value) return t("Нет данных");

	return new Date(value).toLocaleString(localeTag());
}

export function getCopyWarnings(issues: CheckIssue[]) {
	const importantWarnings = new Set([
		"placeholders",
		"promise",
		"glossary",
		"length",
	]);

	return issues.filter(
		(issue) => issue.severity === "error" || importantWarnings.has(issue.id),
	);
}
