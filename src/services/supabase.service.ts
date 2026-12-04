import type { Session } from "@supabase/auth-js";
import { safeAuthRedirect } from "@/app/auth-redirect";
import { adoptAccountLocale, registerLocaleSaver, t } from "@/shared/i18n";
import { withTimeout } from "@/shared/lib/with-timeout";
import { type AuthSession, useAuthStore } from "@/store/auth.store";
import { normalizeRole } from "../../shared/access.js";
import { loginEmail } from "../../shared/login-identity.js";
import {
	rememberedInviteSession,
	rememberInviteSession,
	takeInviteToken,
} from "./auth-invitation";
import { supabase } from "./supabase-client";

type QueryValue = string | number | boolean | null | undefined;
class SupabaseService {
	private initialized?: Promise<AuthSession | undefined>;
	private revision = 0;
	private accessRevision = 0;
	private identityRequest?: {
		token: string;
		revision: number;
		promise: Promise<void>;
	};
	isConfigured() {
		return Boolean(supabase);
	}
	getSession() {
		return useAuthStore.getState().session;
	}
	private accept(session: Session | null) {
		const previous = this.getSession();
		let sessionId: string | undefined;
		let aal: string | undefined;
		try {
			const claims = session
				? JSON.parse(
						atob(
							session.access_token
								.split(".")[1]
								.replace(/-/g, "+")
								.replace(/_/g, "/"),
						),
					)
				: undefined;
			sessionId = claims?.session_id;
			aal = claims?.aal;
		} catch {
			/* Server validates session identity. */
		}
		const next: AuthSession | undefined = session
			? {
					sessionId,
					authVerified: Boolean(
						(!previous?.mfaEnabled || aal === "aal2") &&
							sessionId &&
							previous?.sessionId === sessionId &&
							previous.authVerified,
					),
					mfaEnabled:
						previous?.user.id === session.user.id && previous.mfaEnabled,
					mfaRequired: Boolean(
						previous?.sessionId === sessionId &&
							previous?.mfaRequired &&
							aal !== "aal2",
					),
					accessToken: session.access_token,
					refreshToken: session.refresh_token,
					expiresAt: session.expires_at ? session.expires_at * 1000 : undefined,
					user: {
						id: session.user.id,
						email: session.user.email ?? "",
						role:
							previous?.user.id === session.user.id
								? previous.user.role
								: "pending",
						access:
							previous?.user.id === session.user.id
								? previous.user.access
								: undefined,
					},
				}
			: undefined;
		useAuthStore.setState({ session: next, error: undefined });
		if (session && previous?.user.id !== session.user.id)
			adoptAccountLocale(session.user.user_metadata?.ui_locale);
		return next;
	}
	initialize() {
		this.initialized ??= this.initializeOnce();
		return this.initialized;
	}
	private async initializeOnce() {
		registerLocaleSaver(async (locale) => {
			if (!supabase || !this.getSession()) return;
			const { error } = await supabase.auth.updateUser({
				data: { ui_locale: locale },
			});
			if (error) throw error;
		});
		const inviteToken = takeInviteToken();
		if (
			typeof window !== "undefined" &&
			new URLSearchParams(window.location.search).get("recovery") === "1"
		)
			useAuthStore.setState({ passwordRecovery: true });
		useAuthStore.setState({ configured: this.isConfigured(), loading: true });
		if (!supabase) {
			useAuthStore.setState({ loading: false });
			return undefined;
		}
		// SDK owns refresh, persistence and cross-tab session events. Never trust the old local access store.
		supabase.auth.onAuthStateChange((event, session) => {
			const priorSessionId = this.getSession()?.sessionId;
			if (event === "PASSWORD_RECOVERY")
				useAuthStore.setState({ passwordRecovery: true });
			if (event === "SIGNED_OUT") {
				rememberInviteSession(null);
				useAuthStore.setState({
					passwordRecovery: false,
					passwordInvitation: false,
				});
			}
			this.revision++;
			const next = this.accept(session);
			if (
				useAuthStore.getState().passwordInvitation &&
				priorSessionId !== next?.sessionId
			) {
				rememberInviteSession(null);
				useAuthStore.setState({
					passwordRecovery: false,
					passwordInvitation: false,
				});
			}
			if (session)
				queueMicrotask(() => void this.refreshIdentity({ deduplicate: true }));
		});
		try {
			const { data, error } = await withTimeout(supabase.auth.getSession());
			if (error) throw error;
			if (!data.session) return this.accept(null);
			const revision = this.revision;
			const verified = await withTimeout(supabase.auth.getUser());
			const storedInvite = rememberedInviteSession();
			if (
				revision !== this.revision &&
				(!(inviteToken || storedInvite) ||
					this.getSession()?.accessToken !== data.session.access_token)
			) {
				await this.refreshIdentity({ deduplicate: true });
				return this.getSession();
			}
			if (verified.error || !verified.data.user)
				throw verified.error ?? new Error("Session expired");
			const accepted = this.accept({
				...data.session,
				user: verified.data.user,
			});
			if (
				accepted?.sessionId &&
				verified.data.user.email_confirmed_at &&
				verified.data.user.app_metadata?.supportos_invitation === true &&
				(inviteToken === data.session.access_token ||
					storedInvite === accepted.sessionId)
			) {
				rememberInviteSession(accepted.sessionId);
				useAuthStore.setState({
					passwordRecovery: true,
					passwordInvitation: true,
				});
			}
			await this.refreshIdentity({ deduplicate: true });
			return this.getSession();
		} catch (error) {
			this.accept(null);
			useAuthStore.setState({
				error: error instanceof Error ? error.message : "Session expired",
			});
			return undefined;
		} finally {
			useAuthStore.setState({ loading: false });
		}
	}
	async signIn(email: string, password: string) {
		if (!supabase) throw new Error("Supabase is not configured");
		const { data, error } = await supabase.auth.signInWithPassword({
			email: loginEmail(email),
			password,
		});
		if (error) throw error;
		this.accept(data.session);
		await this.refreshIdentity();
		return this.getSession();
	}
	async signUp(email: string, password: string) {
		if (!supabase) throw new Error("Supabase is not configured");
		const { data, error } = await supabase.auth.signUp({
			email: email.trim(),
			password,
			options: { emailRedirectTo: `${window.location.origin}/login` },
		});
		if (error) throw error;
		this.accept(data.session);
		if (data.session) await this.refreshIdentity();
		return this.getSession();
	}
	async resendSignupConfirmation(email: string) {
		if (!supabase) throw new Error(t("Вход ещё не настроен"));
		const { error } = await supabase.auth.resend({
			type: "signup",
			email: loginEmail(email),
			options: { emailRedirectTo: `${window.location.origin}/login` },
		});
		if (error) throw error;
	}
	async signInWithGoogle(redirect = "/") {
		if (!supabase) throw new Error(t("Вход ещё не настроен"));
		const target = new URL("/login", window.location.origin);
		target.searchParams.set("redirect", safeAuthRedirect(redirect));
		const { error } = await supabase.auth.signInWithOAuth({
			provider: "google",
			options: {
				redirectTo: target.href,
				scopes: "openid email profile",
				queryParams: { prompt: "select_account" },
			},
		});
		if (error) throw error;
	}
	async resetPassword(email: string) {
		if (!supabase) throw new Error(t("Вход ещё не настроен"));
		const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
			redirectTo: `${window.location.origin}/login?recovery=1`,
		});
		if (error) throw error;
	}
	async linkGoogle() {
		if (!supabase) throw new Error(t("Вход ещё не настроен"));
		const target = new URL("/login", window.location.origin);
		target.searchParams.set("redirect", "/settings#security");
		const { error } = await supabase.auth.linkIdentity({
			provider: "google",
			options: {
				redirectTo: target.href,
				scopes: "openid email profile",
				queryParams: { prompt: "select_account" },
			},
		});
		if (error) throw error;
	}
	async updatePassword(password: string, afterSignOut?: string) {
		if (!supabase) throw new Error(t("Вход ещё не настроен"));
		if (password.length < 12 || password.length > 128)
			throw new Error(t("Пароль должен содержать от 12 до 128 символов"));
		const { error } = await supabase.auth.updateUser({ password });
		if (error) throw error;
		useAuthStore.setState({ afterSignOut });
		try {
			await this.signOut(true);
		} finally {
			useAuthStore.setState({ afterSignOut: undefined });
		}
		rememberInviteSession(null);
		useAuthStore.setState({
			passwordRecovery: false,
			passwordInvitation: false,
		});
	}
	async refreshSessionIdentity() {
		if (!supabase) throw new Error(t("Вход ещё не настроен"));
		const { data, error } = await supabase.auth.getSession();
		if (error) throw error;
		this.accept(data.session);
		await this.refreshIdentity();
	}
	async signOut(all = false) {
		const current = this.getSession();
		if (current) {
			const response = await fetch(
				`/api/registration?action=${all ? "logout-all" : "logout"}`,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${current.accessToken}`,
					},
					body: "{}",
					signal: AbortSignal.timeout(10000),
				},
			);
			if (!response.ok && response.status !== 401)
				throw new Error(t("Не удалось завершить сессию. Повторите попытку."));
		}
		if (supabase) {
			const { error } = await supabase.auth.signOut({ scope: "local" });
			if (error) throw error;
		}
		this.accept(null);
		localStorage.removeItem("supportos:temporary-access:v1");
		localStorage.removeItem("supportos:supabase-session:v1");
	}
	async getAccessToken() {
		if (!supabase) throw new Error("Supabase is not configured");
		const { data, error } = await withTimeout(supabase.auth.getSession());
		if (error || !data.session) throw error ?? new Error("Sign in required");
		return data.session.access_token;
	}
	refreshIdentity({ deduplicate = false }: { deduplicate?: boolean } = {}) {
		const current = this.getSession();
		if (!current) return Promise.resolve();
		if (
			deduplicate &&
			this.identityRequest?.token === current.accessToken &&
			this.identityRequest.revision === this.revision
		)
			return this.identityRequest.promise;
		const promise = this.loadIdentity(current);
		this.identityRequest = {
			token: current.accessToken,
			revision: this.revision,
			promise,
		};
		void promise.finally(() => {
			if (this.identityRequest?.promise === promise)
				this.identityRequest = undefined;
		});
		return promise;
	}
	private async loadIdentity(current: AuthSession) {
		const revision = this.revision;
		const accessRevision = ++this.accessRevision;
		try {
			const response = await fetch("/api/accounts?action=me", {
				headers: { Authorization: `Bearer ${current.accessToken}` },
				cache: "no-store",
				signal: AbortSignal.timeout(10000),
			});
			if (
				revision !== this.revision ||
				accessRevision !== this.accessRevision ||
				this.getSession()?.user.id !== current.user.id
			)
				return;
			if (response.status === 401) {
				this.accept(null);
				return;
			}
			const result = await response.json();
			if (result.code === "mfa_required") {
				useAuthStore.setState({
					session: {
						...current,
						authVerified: false,
						mfaEnabled: true,
						mfaRequired: true,
						user: { ...current.user, access: undefined, role: "pending" },
					},
					error: undefined,
				});
				return;
			}
			if (!response.ok)
				throw new Error(result.error ?? t("Не удалось проверить доступ"));
			if (
				revision !== this.revision ||
				accessRevision !== this.accessRevision ||
				this.getSession()?.user.id !== current.user.id
			)
				return;
			const access = result.access as import("../../shared/access.js").Access;
			if (
				!access ||
				!Array.isArray(access.roles) ||
				!Array.isArray(access.permissions)
			)
				throw new Error(t("Некорректный ответ сервера доступа"));
			useAuthStore.setState({
				session: {
					...current,
					authVerified: true,
					mfaEnabled: result.mfaEnabled !== false,
					mfaRequired: false,
					user: {
						...current.user,
						access,
						role: normalizeRole(access.roles[0]?.id),
					},
				},
				error: undefined,
			});
		} catch (error) {
			if (
				revision === this.revision &&
				accessRevision === this.accessRevision &&
				this.getSession()?.user.id === current.user.id
			)
				useAuthStore.setState({
					session: {
						...current,
						authVerified: false,
						mfaRequired: false,
						user: { ...current.user, access: undefined, role: "pending" },
					},
					error:
						error instanceof Error
							? error.message
							: t("Не удалось проверить доступ"),
				});
		}
	}
	async select<T>(table: string, query?: Record<string, QueryValue>) {
		const params = new URLSearchParams();
		for (const [key, value] of Object.entries({ select: "*", ...query })) {
			if (value !== undefined)
				params.set(key, value === null ? "is.null" : String(value));
		}
		return this.rest<T[]>(`/${table}?${params}`, { method: "GET" });
	}
	async upsert<T extends Record<string, unknown>>(table: string, rows: T[]) {
		if (!rows.length) return [];
		return this.rest<T[]>(`/${table}?on_conflict=id`, {
			method: "POST",
			headers: { Prefer: "resolution=merge-duplicates,return=representation" },
			body: JSON.stringify(rows),
		});
	}
	async updateWhere<T>(
		table: string,
		query: Record<string, string>,
		patch: Record<string, unknown>,
	) {
		const params = new URLSearchParams(query);
		return this.rest<T[]>(`/${table}?${params}`, {
			method: "PATCH",
			headers: { Prefer: "return=representation" },
			body: JSON.stringify(patch),
		});
	}
	async insert<T>(table: string, row: Record<string, unknown>) {
		return this.rest<T[]>(`/${table}`, {
			method: "POST",
			headers: { Prefer: "return=representation" },
			body: JSON.stringify(row),
		});
	}
	async rpc<T>(name: string, body?: Record<string, unknown>) {
		return this.rest<T>(`/rpc/${name}`, {
			method: "POST",
			body: JSON.stringify(body ?? {}),
		});
	}
	async delete(table: string, id: string) {
		await this.rest(`/${table}?id=eq.${encodeURIComponent(id)}`, {
			method: "DELETE",
			headers: { Prefer: "return=minimal" },
		});
	}
	private async rest<T>(path: string, init: RequestInit) {
		const account = this.getSession()?.user.id;
		const token = await this.getAccessToken();
		if (!account || this.getSession()?.user.id !== account)
			throw new Error(t("Аккаунт изменился. Повторите действие."));
		const response = await fetch(
			`${import.meta.env.VITE_SUPABASE_URL.replace(/\/+$/, "")}/rest/v1${path}`,
			{
				...init,
				headers: {
					"Content-Type": "application/json",
					apikey:
						import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
						import.meta.env.VITE_SUPABASE_ANON_KEY,
					Authorization: `Bearer ${token}`,
					...init.headers,
				},
			},
		);
		const payload = await response.text();
		if (!response.ok) throw new Error("Database request failed");
		return (payload ? JSON.parse(payload) : null) as T;
	}
}
export const supabaseService = new SupabaseService();
