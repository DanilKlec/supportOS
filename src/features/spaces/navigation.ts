import { t } from "@/shared/i18n";
import type { Permission } from "../../../shared/access.js";
export const workspaceReferences = [
	{ to: "/project-emails", hash: "", label: t("Почты проектов") },
	{ to: "/bonuses", hash: "", label: t("Депозитные бонусы") },
	{ to: "/bonuses", hash: "calculator", label: t("Калькулятор бонусов") },
	{ to: "/bonus-catalog", hash: "", label: t("Справочник бонусов") },
] as const;

export const spaces = [
	{
		title: t("Рабочее пространство"),
		items: [
			{ label: t("Главная"), to: "/" },
			{ label: t("Моя работа"), to: "/work" },
			{ label: t("Бинды"), to: "/binds" },
			{ label: t("Чаты"), to: "/inbox" },
			{ label: t("Почта"), to: "/mail" },
			{ label: t("Тикеты"), to: "/tickets" },
			{ label: t("Личный архив"), to: "/archive" },
		],
	},
	{
		title: t("Контент"),
		items: [
			{ label: t("Обзор"), to: "/qc", hash: "overview" },
			{ label: t("Материалы"), to: "/qc", hash: "materials" },
			{ label: t("Почты"), to: "/project-emails", hash: "content" },
			{ label: t("Бонусы"), to: "/bonuses", hash: "content" },
			{ label: t("Калькулятор"), to: "/bonuses", hash: "content-calculator" },
			{ label: t("Предложения"), to: "/qc", hash: "proposals" },
			{ label: t("Качество"), to: "/health" },
		],
	},
	{
		title: t("Команда"),
		items: [{ label: t("Продуктивность"), to: "/productivity" }],
	},
	{
		title: t("Личный кабинет"),
		items: [
			{ label: t("Профиль"), to: "/settings" },
			{ label: t("Оформление"), to: "/settings", hash: "appearance" },
			{ label: t("Безопасность"), to: "/settings", hash: "security" },
			{ label: t("Устройства"), to: "/settings", hash: "sessions" },
			{
				label: t("Данные"),
				to: "/settings",
				hash: "data",
				permission: "binds.read",
			},
		],
	},
] as const;
export type SpaceItem = {
	label: string;
	to: string;
	hash?: string;
	permission?: Permission;
};

export function canonicalPage(path: string, hash = "") {
	path = path.replace(/\/+$/, "") || "/";
	hash = hash.replace(/^#/, "");
	if (path === "/" && hash.startsWith("bind=")) return { to: "/binds", hash };
	if (["/", "/binds"].includes(path) && hash.startsWith("composer"))
		return { to: "/assistant", hash };
	const legacyAI: Record<string, string> = {
		knowledge: "knowledge",
		rules: "rules",
		instructions: "projects",
		glossary: "glossary",
		playground: "playground",
		tests: "tests",
		feedback: "feedback",
		quality: "ai",
	};
	const legacyAISection = hash.split("?")[0];
	if (path === "/qc" && Object.hasOwn(legacyAI, legacyAISection))
		return { to: "/admin", hash: legacyAI[legacyAISection] };
	if (path === "/content") return { to: "/qc", hash: "overview" };
	if (path === "/shared-binds")
		return {
			to: "/qc",
			hash: hash === "proposals" ? "proposals" : "materials",
		};

	if (path === "/settings/users")
		return {
			to: "/admin",
			hash: ["roles", "audit"].includes(hash) ? hash : "users",
		};
	if (path === "/ai/knowledge") return { to: "/admin", hash: "knowledge" };
	if (path === "/settings/ai") return { to: "/admin", hash: "integrations-ai" };
	if (path === "/settings/translator")
		return { to: "/admin", hash: "integrations-translator" };
	if (path === "/settings" && hash.startsWith("integrations"))
		return {
			to: "/admin",
			hash: hash === "integrations" ? "integrations-settings" : hash,
		};
	if (path === "/admin" && hash === "system")
		return { to: "/admin", hash: "integrations-settings" };
	if (path === "/admin" && hash === "qc")
		return { to: "/qc", hash: "proposals" };
	if (path === "/bonus-tools")
		return {
			to: "/bonuses",
			hash: hash === "manage" ? "calculator-manage" : "calculator",
		};
	return { to: path, hash };
}
export function spaceFor(path: string) {
	if (path === "/inbox") return spaces[0];
	if (path === "/bonus-tools") return spaces[1];
	// The Google Sheets import is a tool page, not part of the personal account.
	if (["/settings/ai", "/settings/translator"].includes(path)) return spaces[3];
	return spaces.find((s) => s.items.some((i) => i.to === path));
}

export function isContentReference(path: string, hash: string) {
	return (
		["/bonuses", "/bonus-tools", "/project-emails"].includes(
			path.replace(/\/+$/, ""),
		) &&
		["content", "content-calculator", "manage", "calculator-manage"].includes(
			hash,
		)
	);
}
