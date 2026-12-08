import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
	Calculator,
	Copy,
	FileText,
	Gift,
	Languages,
	type LucideIcon,
	Mail,
} from "lucide-react";
import { lazy, Suspense, useEffect } from "react";
import { LoadingState } from "@/components/ui";
import { OperationsWorkspace } from "@/features/operations/OperationsWorkspace";
import { qcHashRedirects, qcSections } from "@/features/operations/sections";
import { useAuthStore } from "@/store/auth.store";
import { canAccessPage } from "../../../shared/access.js";
import { materialTabs, problemTabs, qcDestination } from "./navigation";
import {
	DuplicateKnowledge,
	KnowledgeHistory,
	LanguageQuality,
	QCOverview,
	ReviewInbox,
} from "./QualityPages";
import "./qc-workspace.css";
import { t as tr } from "@/shared/i18n";

const tabIcons: Record<string, LucideIcon> = {
	binds: FileText,
	emails: Mail,
	bonuses: Gift,
	calculator: Calculator,
	duplicates: Copy,
	languages: Languages,
};

// Keep related QC overview/review pages together; defer only whole workflows.
const SharedBindsPage = lazy(() =>
	import("@/features/shared-binds/SharedBindsPage").then((module) => ({
		default: module.SharedBindsPage,
	})),
);
const ProjectEmailsPage = lazy(() =>
	import("@/features/project-emails/ProjectEmailsPage").then((module) => ({
		default: module.ProjectEmailsPage,
	})),
);
const DepositBonusesPage = lazy(() =>
	import("@/features/bonuses/DepositBonusesPage").then((module) => ({
		default: module.DepositBonusesPage,
	})),
);
const BonusToolsPage = lazy(() =>
	import("@/features/bonuses/BonusToolsPage").then((module) => ({
		default: module.BonusToolsPage,
	})),
);

export function QCWorkspace() {
	const access = useAuthStore((s) => s.session?.user.access);
	const hash = useRouterState({ select: (s) => s.location.hash });
	const navigate = useNavigate();
	const hashId = hash.replace(/^#/, "").split("?")[0];
	const redirectedHash = hashId ? qcHashRedirects[hashId] : undefined;
	const normalizedHash = redirectedHash ?? hash;
	const destination = qcDestination(
		normalizedHash ||
			qcSections.find((s) => canAccessPage(access, "/qc", s.id))?.id ||
			"overview",
	);
	useEffect(() => {
		if (!hash || !redirectedHash) return;
		void navigate({ to: "/qc", hash: redirectedHash, replace: true });
	}, [hash, navigate, redirectedHash]);
	const select = (id: string) => {
		if (canAccessPage(access, "/qc", id))
			void navigate({ to: "/qc", hash: id });
	};
	const tabs = (
		destination.section === "materials"
			? materialTabs
			: destination.section === "problems"
				? problemTabs
				: []
	).filter((t) => canAccessPage(access, "/qc", t.id));
	const isContainer =
		!normalizedHash || ["materials", "problems"].includes(normalizedHash);
	const active =
		isContainer &&
		tabs.length > 0 &&
		!tabs.some((t) => t.id === destination.tab)
			? tabs[0]?.id
			: destination.tab;
	const materialWorkbench = ["binds", "emails", "bonuses"].includes(
		active ?? "",
	);
	let content: React.ReactNode;
	if (!active || !canAccessPage(access, "/qc", active))
		content = <p role="alert">{tr("Нет доступа к этому инструменту.")}</p>;
	else if (destination.section === "overview")
		content = <QCOverview onSelect={select} />;
	else if (destination.section === "inbox")
		content = (
			<ReviewInbox
				key={hash}
				initialFilter={destination.filter}
				initialItem={destination.item}
			/>
		);
	else if (active === "binds") content = <SharedBindsPage />;
	else if (active === "emails") content = <ProjectEmailsPage management />;
	else if (active === "bonuses") content = <DepositBonusesPage management />;
	else if (active === "calculator") content = <BonusToolsPage management />;
	else if (active === "duplicates") content = <DuplicateKnowledge />;
	else if (active === "languages") content = <LanguageQuality />;
	else if (active === "history") content = <KnowledgeHistory />;
	return (
		<OperationsWorkspace
			area="qc"
			wide={destination.section === "materials"}
			fit={materialWorkbench}
			sections={qcSections}
			active={destination.section}
			onSelect={select}
		>
			{tabs.length > 0 && (
				<>
					<nav className="qc-tabs" aria-label={tr("Инструменты раздела")}>
						{tabs.map((t) => {
							const Icon = tabIcons[t.id];
							return (
								<button
									key={t.id}
									type="button"
									className="space-tab"
									aria-pressed={active === t.id}
									onClick={() => select(t.id)}
								>
									{Icon && (
										<Icon size={15} strokeWidth={1.7} aria-hidden="true" />
									)}
									{t.label}
								</button>
							);
						})}
					</nav>
					<label className="ui-field qc-tab-select">
						{tr("Инструмент")}
						<select
							className="ui-input"
							value={active}
							onChange={(e) => select(e.target.value)}
						>
							{tabs.map((t) => (
								<option key={t.id} value={t.id}>
									{t.label}
								</option>
							))}
						</select>
					</label>
				</>
			)}
			<div className={materialWorkbench ? "qc-library-content" : undefined}>
				<Suspense fallback={<LoadingState message={tr("Загружаем раздел…")} />}>
					{content}
				</Suspense>
			</div>
		</OperationsWorkspace>
	);
}
