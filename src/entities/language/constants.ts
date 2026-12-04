import { t } from "@/shared/i18n";
import type { Language } from "./types";

export const languages: Language[] = [
	{
		code: "ru",
		name: t("Русский"),
		flag: "🇷🇺",
		enabled: true,
	},
	{
		code: "en",
		name: t("Английский"),
		flag: "🇬🇧",
		enabled: true,
	},
	{
		code: "de",
		name: t("Немецкий"),
		flag: "🇩🇪",
		enabled: true,
	},
	{
		code: "pt",
		name: t("Португальский"),
		flag: "🇵🇹",
		enabled: true,
	},
	{
		code: "el",
		name: t("Греческий"),
		flag: "🇬🇷",
		enabled: true,
	},
];
