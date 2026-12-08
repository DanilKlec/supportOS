import { t } from "@/shared/i18n";

export const SUPPORTED_LANGUAGES: Array<{
	code: string;
	label: string;
	flag: string;
}> = [
	{ code: "ru", label: t("Русский"), flag: "🇷🇺" },
	{ code: "en", label: t("Английский"), flag: "🇬🇧" },
	{ code: "el", label: t("Греческий"), flag: "🇬🇷" },
	{ code: "de", label: t("Немецкий"), flag: "🇩🇪" },
	{ code: "pt", label: t("Португальский"), flag: "🇵🇹" },
];

export const DEFAULT_LANGUAGE_CODES: string[] = SUPPORTED_LANGUAGES.map(
	(language) => language.code,
);
export function getLabelForLanguage(code: string) {
	return (
		SUPPORTED_LANGUAGES.find((language) => language.code === code)?.label ??
		code.toUpperCase()
	);
}

export function getFlagForLanguage(code: string) {
	return (
		SUPPORTED_LANGUAGES.find((language) => language.code === code)?.flag ?? "🏳️"
	);
}
