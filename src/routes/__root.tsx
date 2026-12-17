import { requireAppAuth } from "@/app/auth-guard";
import { ChatPresenceHeartbeat } from "@/features/chatwoot/ChatPresenceHeartbeat";
import { supabaseService } from "@/services/supabase.service";
import { canAccessPage } from "../../shared/access.js";
import "#/styles.css";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createRootRoute,
	Outlet,
	useNavigate,
	useRouterState,
} from "@tanstack/react-router";
import { lazy, Suspense, useEffect } from "react";

import { ConfirmHost } from "#/components/ui/ConfirmDialog";
import { ToastContainer } from "#/components/ui/Toast";
import { ToastProvider } from "#/shared/hooks/useToast";
import { LazyModalRoot } from "#/shared/modals/LazyModalRoot";
import { ApplicationStatus } from "@/app/ApplicationStatus";
import { safeAuthRedirect } from "@/app/auth-redirect";
import { cleanupDevelopmentCaches } from "@/app/dev-cleanup";
import { createActionMutationCache } from "@/shared/errors/mutation-feedback";
import { t } from "@/shared/i18n";
import {
	applyAppearance,
	getAppearanceSettings,
	onSystemThemeChange,
} from "@/shared/lib/appearance";
import { useAuthStore } from "@/store/auth.store";

const queryClient = new QueryClient({
	mutationCache: createActionMutationCache(),
	defaultOptions: {
		queries: {
			staleTime: 1000 * 60,
			retry: 1,
			refetchOnWindowFocus: false,
		},
	},
});

const AuthenticationScreens = lazy(
	() => import("@/features/auth/AuthenticationScreens"),
);
const MailNotifications = lazy(() =>
	import("@/features/mail/MailNotifications").then(({ MailNotifications }) => ({
		default: MailNotifications,
	})),
);
const MainLayout = lazy(() =>
	import("#/layouts/MainLayout/MainLayout").then((module) => ({
		default: module.MainLayout,
	})),
);
const WorkLive = lazy(() =>
	import("@/features/live/WorkLive").then((module) => ({
		default: module.WorkLive,
	})),
);
const TicketNotifications = lazy(() =>
	import("@/features/tickets/TicketNotifications").then((module) => ({
		default: module.TicketNotifications,
	})),
);
const ChatNotifications = lazy(() =>
	import("@/features/chatwoot/ChatNotifications").then((module) => ({
		default: module.ChatNotifications,
	})),
);

useAuthStore.subscribe((state, previous) => {
	if (state.session?.user.id !== previous.session?.user.id) queryClient.clear();
	if (
		previous.session?.user.access &&
		state.session?.user.id !== previous.session.user.id &&
		typeof window !== "undefined"
	) {
		// supabase-js signals SIGNED_OUT before its logout request finishes, so a
		// flow that signs out on purpose names its destination up front.
		if (state.afterSignOut) window.location.replace(state.afterSignOut);
		else window.location.reload();
	}
});

export const Route = createRootRoute({
	beforeLoad: requireAppAuth,
	component: RootComponent,
	notFoundComponent: NotFoundPage,
});

function RootComponent() {
	useEffect(() => {
		const check = () => {
			if (document.visibilityState !== "hidden")
				void supabaseService.refreshIdentity({ deduplicate: true });
		};
		const timer = setInterval(check, 60_000);
		document.addEventListener("visibilitychange", check);
		window.addEventListener("online", check);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", check);
			window.removeEventListener("online", check);
		};
	}, []);
	const navigate = useNavigate();
	const pathname = useRouterState({
		select: (state) => state.location.pathname,
	});

	const hash = useRouterState({ select: (state) => state.location.hash });
	const session = useAuthStore((state) => state.session);
	const loading = useAuthStore((state) => state.loading);
	const passwordRecovery = useAuthStore((state) => state.passwordRecovery);
	const passwordInvitation = useAuthStore((state) => state.passwordInvitation);
	const authError = useAuthStore((state) => state.error);
	const isLoginRoute = pathname.replace(/\/+$/, "") === "/login";
	const accessGranted =
		!loading &&
		!passwordRecovery &&
		Boolean(session) &&
		Boolean(session?.authVerified) &&
		canAccessPage(session?.user.access, pathname, hash);
	useEffect(() => {
		if (loading) return;
		if (!session && !isLoginRoute) {
			queryClient.clear();
			void navigate({
				to: "/login",
				search: {
					redirect: safeAuthRedirect(
						window.location.pathname +
							window.location.search +
							window.location.hash,
					),
				},
				replace: true,
			});
		}
	}, [session, loading, isLoginRoute, navigate]);
	useEffect(() => {
		const applyStoredAppearance = () =>
			applyAppearance(getAppearanceSettings());

		applyStoredAppearance();

		return onSystemThemeChange(applyStoredAppearance);
	}, []);

	useEffect(() => {
		cleanupDevelopmentCaches();
	}, []);

	return (
		<QueryClientProvider client={queryClient}>
			<ToastProvider>
				{accessGranted &&
					!passwordRecovery &&
					!session?.mfaRequired &&
					session?.user.id && (
						<Suspense fallback={null}>
							<WorkLive key={session.user.id} userId={session.user.id} />
						</Suspense>
					)}
				{accessGranted && canAccessPage(session?.user.access, "/mail") && (
					<Suspense fallback={null}>
						<MailNotifications />
					</Suspense>
				)}
				{accessGranted &&
					!passwordRecovery &&
					!session?.mfaRequired &&
					session?.user.access?.permissions.includes("chats.use") && (
						<>
							<ChatPresenceHeartbeat userId={session.user.id} />
							<Suspense fallback={null}>
								<ChatNotifications
									key={session.user.id}
									userId={session.user.id}
									chatWorkspaceOpen={pathname === "/inbox"}
								/>
							</Suspense>
							{canAccessPage(session.user.access, "/tickets") && (
								<Suspense fallback={null}>
									<TicketNotifications
										key={session.user.id}
										userId={session.user.id}
									/>
								</Suspense>
							)}
						</>
					)}
				{!loading && session?.mfaRequired ? (
					<Suspense fallback={<ApplicationStatus />}>
						<AuthenticationScreens
							type="mfa"
							sessionId={session.sessionId ?? session.user.id}
						/>
					</Suspense>
				) : !loading && session && !session.authVerified ? (
					<Suspense fallback={<ApplicationStatus />}>
						<AuthenticationScreens type="connection" error={authError} />
					</Suspense>
				) : passwordRecovery && session ? (
					<Suspense fallback={<ApplicationStatus />}>
						<AuthenticationScreens
							type="password"
							invitation={passwordInvitation}
						/>
					</Suspense>
				) : isLoginRoute ? (
					<Outlet />
				) : accessGranted ? (
					<Suspense fallback={<ApplicationStatus />}>
						<MainLayout>
							<Outlet />
						</MainLayout>
					</Suspense>
				) : loading || !session ? (
					<ApplicationStatus />
				) : (
					<div className="min-h-screen bg-background p-4 sm:p-8">
						{!loading && session?.user.access?.status === "pending" ? (
							<Suspense fallback={<ApplicationStatus />}>
								<AuthenticationScreens type="pending" />
							</Suspense>
						) : (
							!loading &&
							session && (
								<>
									<p>
										{t(
											"Нет доступа к этому разделу. Обратитесь к администратору.",
										)}
									</p>
									<button
										type="button"
										onClick={() => void navigate({ to: "/settings" })}
									>
										{t("Мой аккаунт")}
									</button>
									<button
										type="button"
										onClick={() => void supabaseService.signOut()}
									>
										{t("Выйти")}
									</button>
								</>
							)
						)}
					</div>
				)}

				{accessGranted && <LazyModalRoot />}

				<ConfirmHost />
				<ToastContainer aboveChat={pathname === "/inbox"} />
			</ToastProvider>
		</QueryClientProvider>
	);
}

function NotFoundPage() {
	return (
		<div className="flex min-h-[calc(100vh-56px)] items-center justify-center bg-background text-foreground">
			<div className="rounded-xl border border-border bg-surface p-6 text-center shadow-lg">
				<h1 className="text-xl font-semibold">{t("Страница не найдена")}</h1>
				<p className="mt-2 text-sm text-muted-foreground">
					{t("TanStack Router не нашёл маршрут для текущего адреса.")}
				</p>
			</div>
		</div>
	);
}
