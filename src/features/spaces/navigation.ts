import type { Permission } from "../../../shared/access.js";
export const workspaceReferences = [
	{ to: "/project-emails", hash: "", label: "Почты проектов" },
	{ to: "/bonuses", hash: "", label: "Депозитные бонусы" },
	{ to: "/bonuses", hash: "calculator", label: "Калькулятор бонусов" },
] as const;

export const spaces = [
	{
		title: "Рабочее пространство",
		items: [
			{ label: "Главная", to: "/" },
			{ label: "Бинды", to: "/binds" },
			{ label: "Чаты", to: "/inbox" },
			{ label: "Почта", to: "/mail" },
			{ label: "Личный архив", to: "/archive" },
			{
				label: "Помощник ответа",
				to: "/binds",
				hash: "composer-answer",
				permission: "composer.use",
			},
		],
	},
	{
		title: "Контент",
		items: [
			{ label: "Обзор", to: "/qc", hash: "overview" },
			{ label: "Материалы", to: "/qc", hash: "materials" },
			{ label: "Почты", to: "/project-emails", hash: "content" },
			{ label: "Бонусы", to: "/bonuses", hash: "content" },
			{ label: "Калькулятор", to: "/bonuses", hash: "content-calculator" },
			{ label: "Предложения", to: "/qc", hash: "proposals" },
			{ label: "Качество", to: "/health" },
		],
	},
	{
		title: "Команда",
		items: [
			{ label: "Активность", to: "/team" },
		],
	},
	{
		title: "Инструменты",
		items: [{ label: "Спортивные ставки", to: "/sports-betting" }],
	},
	{
		title: "Личный кабинет",
		items: [
			{ label: "Профиль", to: "/settings" },
			{ label: "Оформление", to: "/settings", hash: "appearance" },
			{ label: "Безопасность", to: "/settings", hash: "security" },
			{ label: "Устройства", to: "/settings", hash: "sessions" },
			{
				label: "Данные",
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
	if (path === "/" && (hash.startsWith("bind=") || hash.startsWith("composer")))
		return { to: "/binds", hash };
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
	if (
		["/settings/ai", "/settings/translator", "/import/google-sheets"].includes(
			path,
		)
	)
		return spaces[4];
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
