import { useNavigate, useRouterState } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";
import { LoadingState, Tabs } from "@/components/ui";
import type { OverviewUser } from "@/features/accounts/AdminOverview";
import { OperationsWorkspace } from "@/features/operations/OperationsWorkspace";
import {
	adminHashRedirects,
	adminSections,
} from "@/features/operations/sections";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { canAccessPage } from "../../../shared/access.js";
import type { AISection } from "./AIControlCenter";
import {
	AccessReviewPage,
	AIOverviewPage,
	BoundaryPage,
	DashboardPage,
	IntegrationsPage,
	ProjectsPage,
	SystemHealthPage,
} from "./pages/PlatformPages";
import { sectionDescriptions } from "./section-descriptions";

const AccountsPanel = lazy(() =>
	import("@/features/accounts/AccountsPanel").then((module) => ({
		default: module.AccountsPanel,
	})),
);
const AIControlCenter = lazy(() =>
	import("./AIControlCenter").then((module) => ({
		default: module.AIControlCenter,
	})),
);
const IntegrationSettingsPanel = lazy(() =>
	import("@/features/spaces/IntegrationsPanel").then((module) => ({
		default: module.IntegrationsPanel,
	})),
);
const MailboxSettings = lazy(() =>
	import("@/features/mail/MailAdministration").then((module) => ({
		default: module.MailboxSettings,
	})),
);
const TeamDirectory = lazy(() =>
	import("./TeamDirectory").then((module) => ({
		default: module.TeamDirectory,
	})),
);
const ZammadSettings = lazy(() =>
	import("@/features/zammad/ZammadSettings").then((module) => ({
		default: module.ZammadSettings,
	})),
);
const TicketCatalog = lazy(() =>
	import("./TicketCatalog").then((module) => ({
		default: module.TicketCatalog,
	})),
);
const LoginReport = lazy(() =>
	import("@/features/accounts/LoginReport").then((module) => ({
		default: module.LoginReport,
	})),
);
const InvitationSettings = lazy(() =>
	import("./InvitationSettings").then((module) => ({
		default: module.InvitationSettings,
	})),
);

type RolesTab = "roles" | "access" | "audit";

function RolesAndAccess({ onUser }: { onUser: (user: OverviewUser) => void }) {
	const access = useAuthStore((s) => s.session?.user.access);
	const tabs = [
		{ value: "roles", label: t("Роли") },
		{ value: "access", label: t("Проверка доступов") },
		{ value: "audit", label: t("Аудит прав") },
	].filter((tab) => canAccessPage(access, "/admin", tab.value));
	const [selected, setSelected] = useState<RolesTab>("roles");
	const current = tabs.some((tab) => tab.value === selected)
		? selected
		: (tabs[0]?.value as RolesTab | undefined);

	if (!current) return null;

	return (
		<div className="ops-stack">
			<Tabs
				ariaLabel={t("Роли и доступы")}
				value={current}
				items={tabs}
				onValueChange={(value) => setSelected(value as RolesTab)}
			/>
			{current === "access" ? (
				<AccessReviewPage onUser={onUser} />
			) : (
				<AccountsPanel key={current} standalone embedded initialTab={current} />
			)}
		</div>
	);
}

export function AdminWorkspace() {
	const navigate = useNavigate(),
		hash = useRouterState({ select: (s) => s.location.hash });
	const access = useAuthStore((s) => s.session?.user.access);
	const fallbackSection =
		adminSections.find(
			(s) => !s.hiddenFromNavigation && canAccessPage(access, "/admin", s.id),
		)?.id || "overview";
	const redirectedHash = hash ? adminHashRedirects[hash] : undefined;
	const mailboxReturn = hash.startsWith("mailboxes?")
		? hash.slice("mailboxes?".length)
		: null;
	const requestedSection = hash.startsWith("integrations-")
		? "integrations"
		: mailboxReturn !== null
			? "mailboxes"
			: (redirectedHash ?? (hash || fallbackSection));
	const active = canAccessPage(access, "/admin", requestedSection)
		? requestedSection
		: fallbackSection;

	useEffect(() => {
		if (!hash || !redirectedHash) return;
		void navigate({ to: "/admin", hash: active, replace: true });
	}, [active, hash, navigate, redirectedHash]);
	const select = (id: string) => {
		if (canAccessPage(access, "/admin", id))
			void navigate({ to: "/admin", hash: id });
	};
	const onUser = (user: Pick<OverviewUser, "id">) => {
		void navigate({ to: "/people/$userId", params: { userId: user.id } });
	};
	return (
		<OperationsWorkspace
			area="admin"
			sections={adminSections}
			active={active}
			onSelect={select}
		>
			<Suspense fallback={<LoadingState message={t("Загружаем раздел…")} />}>
				{active === "overview" ? (
					<DashboardPage onUser={onUser} onSection={select} />
				) : active === "roles" ? (
					<RolesAndAccess onUser={onUser} />
				) : ["users", "audit"].includes(active) ? (
					<AccountsPanel
						key={active}
						standalone
						embedded
						initialTab={active as "users" | "roles" | "audit"}
						onOpenProfile={onUser}
					/>
				) : active === "teams" ? (
					<TeamDirectory />
				) : active === "ticket-catalog" ? (
					<TicketCatalog />
				) : active === "zammad" ? (
					<ZammadSettings />
				) : active === "logins" ? (
					<LoginReport />
				) : active === "access" ? (
					<AccessReviewPage onUser={onUser} />
				) : active === "mailboxes" ? (
					<MailboxSettings oauthReturn={mailboxReturn ?? ""} />
				) : active === "invitation-template" ? (
					<InvitationSettings />
				) : active === "platform-projects" ? (
					<ProjectsPage />
				) : active === "system-health" ? (
					<SystemHealthPage />
				) : active === "integrations" ? (
					[
						"integrations-settings",
						"integrations-ai",
						"integrations-translator",
					].includes(hash) ? (
						<IntegrationSettingsPanel />
					) : (
						<IntegrationsPage />
					)
				) : Object.hasOwn(sectionDescriptions, active) ? (
					<AIControlCenter section={active as AISection} onSection={select} />
				) : active === "ai" ? (
					<AIOverviewPage />
				) : (
					<BoundaryPage section={active} />
				)}
			</Suspense>
		</OperationsWorkspace>
	);
}
