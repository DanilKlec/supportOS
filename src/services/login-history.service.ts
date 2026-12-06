import { t } from "@/shared/i18n";
import { authenticatedFetch } from "./authenticated-fetch";

export type LoginEventType =
	| "login_approved"
	| "login_rejected"
	| "password_changed"
	| "sessions_revoked";
export interface LoginEvent {
	id: string;
	user_id: string;
	session_id: string | null;
	event_type: LoginEventType;
	created_at: string;
	ip_hash: string | null;
	browser: string | null;
	os: string | null;
	telegram_result: "approved" | "rejected" | "not_confirmed" | null;
	/** IP address; recorded for sign-ins since December 2026. */
	ip?: string | null;
	device?: "desktop" | "mobile" | "tablet" | null;
	/** SupportOS page the sign-in came from. */
	source?: string | null;
}
export interface LoginHistoryPage {
	events: LoginEvent[];
	nextCursor: string | null;
}
const unavailable = () =>
	new Error(t("Не удалось загрузить историю входов. Повторите попытку."));

export async function loadLoginHistory(
	target?: string,
	before?: string,
	signal?: AbortSignal,
): Promise<LoginHistoryPage> {
	const params = new URLSearchParams({ action: "login-history" });
	if (target) params.set("target", target);
	if (before) params.set("before", before);
	const response = await authenticatedFetch(`/api/accounts?${params}`, {
		cache: "no-store",
		signal,
	}).catch((error: unknown) => {
		if (signal?.aborted) throw error;
		throw unavailable();
	});
	if (!response.ok)
		throw response.status === 401
			? new Error(t("Сессия недействительна. Войдите снова."))
			: response.status === 403
				? new Error(t("Нет доступа к истории входов."))
				: unavailable();
	const data = await response.json().catch(() => {
		throw unavailable();
	});
	if (!Array.isArray(data?.events)) throw unavailable();
	const text = (value: unknown) => (typeof value === "string" ? value : null);
	const events = data.events.map((row: Record<string, unknown>): LoginEvent => {
		if (
			!row ||
			typeof row.id !== "string" ||
			typeof row.user_id !== "string" ||
			typeof row.created_at !== "string" ||
			![
				"login_approved",
				"login_rejected",
				"password_changed",
				"sessions_revoked",
			].includes(String(row.event_type))
		)
			throw unavailable();
		return {
			id: row.id,
			user_id: row.user_id,
			session_id: text(row.session_id),
			event_type: row.event_type as LoginEventType,
			created_at: row.created_at,
			ip_hash:
				typeof row.ip_hash === "string" && /^[a-f0-9]{64}$/.test(row.ip_hash)
					? row.ip_hash
					: null,
			browser: text(row.browser),
			os: text(row.os),
			telegram_result: ["approved", "rejected", "not_confirmed"].includes(
				String(row.telegram_result),
			)
				? (row.telegram_result as LoginEvent["telegram_result"])
				: null,
		};
	});
	return { events, nextCursor: text(data.nextCursor) };
}

export interface LoginReportRow {
	id: string;
	user_id: string | null;
	name: string | null;
	email: string | null;
	event_type: string | null;
	created_at: string | null;
	browser: string | null;
	os: string | null;
	ip: string | null;
	device: "desktop" | "mobile" | "tablet" | null;
	source: string | null;
}
export interface LoginReportPage {
	events: LoginReportRow[];
	nextCursor: string | null;
}

/** Sign-ins of all staff, newest first, for administrators. */
export async function loadLoginReport(
	options: { target?: string; before?: string },
	signal?: AbortSignal,
): Promise<LoginReportPage> {
	const failed = () =>
		new Error(t("Не удалось загрузить журнал входов. Повторите попытку."));
	const params = new URLSearchParams({ action: "login-report" });
	if (options.target) params.set("target", options.target);
	if (options.before) params.set("before", options.before);
	const response = await authenticatedFetch(`/api/accounts?${params}`, {
		cache: "no-store",
		signal,
	}).catch((error: unknown) => {
		if (signal?.aborted) throw error;
		throw failed();
	});
	if (!response.ok)
		throw response.status === 401
			? new Error(t("Сессия недействительна. Войдите снова."))
			: response.status === 403
				? new Error(t("Нет доступа к журналу входов."))
				: failed();
	const data = await response.json().catch(() => {
		throw failed();
	});
	if (!Array.isArray(data?.events)) throw failed();
	const text = (value: unknown) => (typeof value === "string" ? value : null);
	return {
		events: data.events
			.filter(
				(row: Record<string, unknown>) => row && typeof row.id === "string",
			)
			.map(
				(row: Record<string, unknown>): LoginReportRow => ({
					id: String(row.id),
					user_id: text(row.user_id),
					name: text(row.name),
					email: text(row.email),
					event_type: text(row.event_type),
					created_at: text(row.created_at),
					browser: text(row.browser),
					os: text(row.os),
					ip: text(row.ip),
					device: ["desktop", "mobile", "tablet"].includes(String(row.device))
						? (row.device as LoginReportRow["device"])
						: null,
					source: text(row.source),
				}),
			),
		nextCursor: text(data.nextCursor),
	};
}
