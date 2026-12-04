import { t } from "@/shared/i18n";
import { normalizeSearchValue } from "@/shared/lib/bind-search";
import { can, canAccessPage } from "../../../shared/access.js";

export interface SearchCommand {
	id: "user" | "project" | "settings" | "create-bind" | "materials";
	label: string;
	description: string;
	keywords: string;
	action:
		| { type: "navigate"; to: string; hash: string }
		| { type: "create-bind" };
}

export function searchCommands(access: unknown, query = ""): SearchCommand[] {
	const projectEmails = canAccessPage(access, "/project-emails");
	const commands: SearchCommand[] = [
		{
			id: "user",
			label: t("Открыть пользователя"),
			description: t("Выбрать сотрудника в списке пользователей"),
			keywords: t("пользователи сотрудники аккаунт admin"),
			action: { type: "navigate", to: "/admin", hash: "users" },
		},
		{
			id: "project",
			label: t("Открыть проект"),
			description: projectEmails
				? t("Выбрать проект в почтах проектов")
				: t("Выбрать проект в бонусах"),
			keywords: t("проекты каталог почты бонусы"),
			action: {
				type: "navigate",
				to: projectEmails ? "/project-emails" : "/bonuses",
				hash: "",
			},
		},
		{
			id: "settings",
			label: t("Открыть настройки"),
			description: t("Общие настройки приложения"),
			keywords: t("настройки settings"),
			action: { type: "navigate", to: "/settings", hash: "" },
		},
		{
			id: "create-bind",
			label: t("Создать бинд"),
			description: t("Открыть форму нового бинда"),
			keywords: t("новый бинд добавить материал"),
			action: { type: "create-bind" },
		},
		{
			id: "materials",
			label: t("Открыть QC → Материалы"),
			description: t("Рабочие источники команды"),
			keywords: t("qc материалы общая база знания"),
			action: { type: "navigate", to: "/qc", hash: "materials" },
		},
	];
	const tokens = normalizeSearchValue(query).split(" ").filter(Boolean);

	return commands.filter((command) => {
		// The existing binds API permits personal creation with binds.read;
		// common knowledge writes are checked by the existing form/server flow.
		const allowed =
			command.action.type === "create-bind"
				? can(access, "binds.read")
				: canAccessPage(access, command.action.to, command.action.hash);
		const searchable = normalizeSearchValue(
			`${command.label} ${command.description} ${command.keywords}`,
		);
		return allowed && tokens.every((token) => searchable.includes(token));
	});
}
