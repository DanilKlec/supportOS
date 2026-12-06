import { useRouterState } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import {
	lazy,
	type ReactNode,
	Suspense,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { NotificationDelivery } from "@/features/notifications/NotificationDelivery";
import { PersonalLibrary } from "@/features/productivity/PersonalLibrary";
import { SelectionActions } from "@/features/productivity/SelectionActions";
import { WorkspaceContinuity } from "@/features/productivity/WorkspaceContinuity";
import { WorkspaceSharedBindsSync } from "@/features/shared-binds/WorkspaceSharedBindsSync";
import { SpaceFrame } from "@/features/spaces/SpaceFrame";
import { useScrollContext } from "@/shared/hooks/useScrollContext";
import { t } from "@/shared/i18n";
import { useKnowledgeStore, useWorkspaceStore } from "@/store";
import { useAuthStore } from "@/store/auth.store";
import { useBonusStore } from "@/store/bonus.store";
import { Topbar } from "@/widgets/Topbar";
import { WorkspaceDock } from "@/widgets/Topbar/WorkspaceDock";

const Sidebar = lazy(() =>
	import("@/widgets/Sidebar").then(({ Sidebar }) => ({ default: Sidebar })),
);

export function MainLayout({ children }: { children: ReactNode }) {
	const layout = useWorkspaceStore((state) => state.layout);
	const setLayout = useWorkspaceStore((state) => state.setLayout);
	const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
	const pathname = useRouterState({
		select: (state) => state.location.pathname.replace(/\/+$/, "") || "/",
	});
	const hash = useRouterState({ select: (state) => state.location.hash });
	const scrollRoot = useRef<HTMLElement>(null);
	const actor = useAuthStore((s) => s.session?.user.id);
	const [libraryActor, setLibraryActor] = useState<string>();
	const requestLibrary = useCallback(() => setLibraryActor(actor), [actor]);
	const activeBind = useKnowledgeStore((s) => s.activeTab);
	const activeProject = useBonusStore((s) => s.activeProjectId);
	useScrollContext(
		scrollRoot,
		JSON.stringify([
			actor,
			pathname,
			pathname === "/binds"
				? activeBind
				: pathname === "/bonuses"
					? activeProject
					: "",
		]),
	);
	const previousPathnameRef = useRef(pathname);
	const knowledgeRoute = [
		"/binds",
		"/favorites",
		"/recent",
		"/archive",
	].includes(pathname);
	const needsKnowledge =
		knowledgeRoute ||
		["/assistant", "/inbox", "/health", "/import/google-sheets"].includes(
			pathname,
		) ||
		(pathname === "/settings" && hash === "data");

	useEffect(() => {
		window.addEventListener("supportos:library", requestLibrary);
		return () =>
			window.removeEventListener("supportos:library", requestLibrary);
	}, [requestLibrary]);

	useEffect(() => {
		if (!mobileSidebarOpen) return undefined;

		const previousOverflow = document.body.style.overflow;

		document.body.style.overflow = "hidden";

		return () => {
			document.body.style.overflow = previousOverflow;
		};
	}, [mobileSidebarOpen]);

	useEffect(() => {
		if (previousPathnameRef.current !== pathname) {
			previousPathnameRef.current = pathname;
			setMobileSidebarOpen(false);
		}
	}, [pathname]);

	if (pathname === "/login") {
		return <main className="min-h-screen bg-background">{children}</main>;
	}

	return (
		<div className="app-shell flex h-dvh flex-col">
			{actor && <NotificationDelivery key={actor} userId={actor} />}
			<WorkspaceContinuity key={actor} />
			<PersonalLibrary key={`library-${actor}`} />
			{pathname === "/binds" && <SelectionActions key={`selection-${actor}`} />}
			<WorkspaceSharedBindsSync
				key={actor}
				enabled={needsKnowledge || Boolean(actor && libraryActor === actor)}
				poll={needsKnowledge}
			/>

			<Topbar onLibraryDemand={requestLibrary} />

			<div className="relative flex min-h-0 flex-1 overflow-hidden">
				{knowledgeRoute && (
					<button
						type="button"
						aria-label={t("Бинды: развернуть дерево")}
						title={t("Развернуть дерево биндов")}
						className="workspace-tree-handle"
						data-desktop-hidden={layout.showSidebar || undefined}
						data-mobile-hidden={
							mobileSidebarOpen || pathname !== "/binds" || undefined
						}
						onClick={() => {
							if (window.matchMedia("(max-width: 767px)").matches)
								setMobileSidebarOpen(true);
							else setLayout({ showSidebar: true });
						}}
					>
						<ChevronRight size={15} strokeWidth={1.6} aria-hidden="true" />
						<span>{t("Бинды")}</span>
					</button>
				)}
				{knowledgeRoute && layout.showSidebar && (
					<div className="hidden min-h-0 md:block">
						<Suspense fallback={null}>
							<Sidebar />
						</Suspense>
					</div>
				)}

				{knowledgeRoute && mobileSidebarOpen && (
					<div className="fixed inset-0 z-40 md:hidden">
						<button
							type="button"
							aria-label={t("Закрыть папки")}
							onClick={() => setMobileSidebarOpen(false)}
							className="absolute inset-0 bg-black/45"
						/>
						<div className="absolute inset-y-0 left-0 w-[min(19rem,calc(100vw-2rem))] max-w-full bg-surface">
							<Suspense fallback={null}>
								<Sidebar
									mobile
									onRequestClose={() => setMobileSidebarOpen(false)}
									onNavigate={() => setMobileSidebarOpen(false)}
								/>
							</Suspense>
						</div>
					</div>
				)}

				<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
					<main
						ref={scrollRoot}
						data-page={pathname.replace(/\/+$/, "") || "/"}
						className="workspace-main flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
					>
						<SpaceFrame>{children}</SpaceFrame>
					</main>
					{(knowledgeRoute ||
						["/bonuses", "/bonus-tools", "/project-emails"].includes(
							pathname,
						)) && <WorkspaceDock />}
				</div>
			</div>
		</div>
	);
}
