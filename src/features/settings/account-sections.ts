import {
	Database,
	MonitorSmartphone,
	Palette,
	ShieldCheck,
	UserRound,
} from "lucide-react";
import { t } from "@/shared/i18n";

export const accountSections = [
	{
		id: "general",
		hash: "",
		title: t("Профиль"),
		description: t("Личные данные и ваш доступ к рабочему пространству."),
		icon: UserRound,
	},
	{
		id: "security",
		hash: "security",
		title: t("Безопасность"),
		description: t("Пароль, способы входа и дополнительная защита аккаунта."),
		icon: ShieldCheck,
	},
	{
		id: "sessions",
		hash: "sessions",
		title: t("Устройства"),
		description: t("Активные сессии и последние события безопасности."),
		icon: MonitorSmartphone,
	},
	{
		id: "appearance",
		hash: "appearance",
		title: t("Оформление"),
		description: t(
			"Настройте интерфейс, язык и рабочее пространство под себя.",
		),
		icon: Palette,
	},
	{
		id: "data",
		hash: "data",
		title: t("Данные"),
		description: t("Импорт и экспорт доступной вам базы знаний."),
		icon: Database,
	},
] as const;

export type AccountSection = (typeof accountSections)[number]["id"];

export function resolveAccountSection(hash: string): AccountSection {
	return accountSections.find((item) => item.hash === hash)?.id ?? "general";
}

export function accountIdentity(email = "", displayName = "") {
	const legacy = email.endsWith("@telegram.supportos.invalid");
	const name = displayName.trim() || email.split("@")[0] || t("Мой аккаунт");
	return {
		name,
		address: legacy ? email.split("@")[0] : email,
		addressLabel: legacy ? t("Логин") : t("Рабочая почта"),
		initials: name
			.split(/\s+/)
			.filter(Boolean)
			.slice(0, 2)
			.map((word) => word[0])
			.join("")
			.toUpperCase(),
	};
}
