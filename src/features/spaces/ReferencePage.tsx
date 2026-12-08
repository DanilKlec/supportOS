import { useRouterState } from "@tanstack/react-router";
import { Settings2 } from "lucide-react";
import { lazy, Suspense } from "react";
import { LoadingState } from "@/components/ui";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { can, canAccessPage } from "../../../shared/access.js";

const BonusToolsPage = lazy(() =>
	import("@/features/bonuses/BonusToolsPage").then((module) => ({
		default: module.BonusToolsPage,
	})),
);
const DepositBonusesPage = lazy(() =>
	import("@/features/bonuses/DepositBonusesPage").then((module) => ({
		default: module.DepositBonusesPage,
	})),
);
const ProjectEmailsPage = lazy(() =>
	import("@/features/project-emails/ProjectEmailsPage").then((module) => ({
		default: module.ProjectEmailsPage,
	})),
);

export function ReferencePage() {
	const { pathname: rawPath, hash } = useRouterState({
		select: (s) => s.location,
	});
	const pathname = rawPath.replace(/\/+$/, "");
	const access = useAuthStore((s) => s.session?.user.access);
	const calculator = pathname === "/bonus-tools" || hash.includes("calculator");
	const writePermission =
		pathname === "/project-emails" ? "projects.write" : "bonuses.write";
	const canManage = calculator
		? canAccessPage(access, "/qc", "calculator")
		: can(access, writePermission);
	const managementTab =
		pathname === "/project-emails"
			? "emails"
			: calculator
				? "calculator"
				: "bonuses";
	const Page =
		pathname === "/project-emails"
			? ProjectEmailsPage
			: calculator
				? BonusToolsPage
				: DepositBonusesPage;
	return (
		<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
			<Suspense fallback={<LoadingState message={t("Загружаем материалы…")} />}>
				<Page
					key={`${pathname}-${calculator}`}
					management={false}
					headerAction={
						canManage ? (
							<a
								className="ui-button ui-button--secondary inline-flex items-center gap-2 border border-border bg-surface font-medium text-muted hover:bg-surface-elevated hover:text-foreground"
								href={`/qc#${managementTab}`}
							>
								<Settings2 size={16} />
								{t("Управлять")}
							</a>
						) : undefined
					}
				/>
			</Suspense>
		</div>
	);
}
