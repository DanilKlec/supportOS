import type { LanguageCode } from "#/types/bind";
import { t } from "@/shared/i18n";

export const SUPPORTED_LANGUAGES: Array<{
	code: LanguageCode;
	label: string;
	flag: string;
}> = [
	{ code: "ru", label: t("Русский"), flag: "🇷🇺" },
	{ code: "en", label: t("Английский"), flag: "🇬🇧" },
	{ code: "el", label: t("Греческий"), flag: "🇬🇷" },
	{ code: "de", label: t("Немецкий"), flag: "🇩🇪" },
	{ code: "pt", label: t("Португальский"), flag: "🇵🇹" },
];

export const DEFAULT_LANGUAGE_CODES: LanguageCode[] = SUPPORTED_LANGUAGES.map(
	(language) => language.code,
);
export const DEFAULT_ENABLED_LANGUAGES: LanguageCode[] = [
	...DEFAULT_LANGUAGE_CODES,
];

export function getLabelForLanguage(code: LanguageCode) {
	return (
		SUPPORTED_LANGUAGES.find((language) => language.code === code)?.label ??
		code.toUpperCase()
	);
}

export function getFlagForLanguage(code: LanguageCode) {
	return (
		SUPPORTED_LANGUAGES.find((language) => language.code === code)?.flag ?? "🏳️"
	);
}
