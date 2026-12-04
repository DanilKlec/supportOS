import { createFileRoute, useRouterState } from "@tanstack/react-router";
import { AppearanceSettings } from "@/features/settings/AppearanceSettings";
import { resolveAccountSection } from "@/features/settings/account-sections";
import { DataSettings } from "@/features/settings/DataSettings";
import { DevicesSettings } from "@/features/settings/DevicesSettings";
import { GeneralSettings } from "@/features/settings/GeneralSettings";
import { SecuritySettings } from "@/features/settings/SecuritySettings";
import { SettingsLayout } from "@/features/settings/SettingsLayout";
import { t } from "@/shared/i18n";

export const Route = createFileRoute("/settings/")({
	component: SettingsPage,
});

const sections = {
	general: { title: t("Профиль"), Component: GeneralSettings },
	appearance: { title: t("Оформление"), Component: AppearanceSettings },
	security: { title: t("Безопасность"), Component: SecuritySettings },
	sessions: { title: t("Устройства"), Component: DevicesSettings },
	data: { title: t("Данные"), Component: DataSettings },
};

function SettingsPage() {
	const hash = useRouterState({ select: (s) => s.location.hash });
	const section = resolveAccountSection(hash);
	const { Component } = sections[section];

	return (
		<SettingsLayout section={section}>
			<Component />
		</SettingsLayout>
	);
}
