import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { type Access, can, type Permission } from "../shared/access.js";
import { loadAccess } from "./_rbac.ts";
import { requireMfa } from "./mfa.ts";

interface Identity {
	id: string;
	email?: string;
	app_metadata?: Record<string, unknown>;
	sessionId: string;
	aal?: string;
	mfaVerifiedAt: number;
}

type VerifiedIdentity = { user: Identity; expiresAt: number };
const SESSION_ID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const IDENTITY_TTL = 15_000;
const MAX_IDENTITIES = 512;
const identities = new Map<string, { user: Identity; until: number }>();
const pending = new Map<string, Promise<VerifiedIdentity>>();

function authError(message: string, status: number) {
	return Object.assign(new Error(message), { status });
}

function identityRequest(request: IncomingMessage, env: NodeJS.ProcessEnv) {
	const header = request.headers.authorization;
	if (typeof header !== "string" || !/^Bearer \S+$/i.test(header))
		throw authError("Войдите в SupportOS", 401);
	const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL;
	const key =
		env.SUPABASE_PUBLISHABLE_KEY ||
		env.VITE_SUPABASE_PUBLISHABLE_KEY ||
		env.VITE_SUPABASE_ANON_KEY;
	if (!url || !key)
		throw authError("Supabase Auth не настроен на сервере", 503);
	return { header, url: url.replace(/\/+$/, ""), key };
}

async function verifyIdentity({
	header,
	url,
	key,
}: ReturnType<typeof identityRequest>): Promise<VerifiedIdentity> {
	let response: Response;
	try {
		response = await fetch(url + "/auth/v1/user", {
			headers: { apikey: key, Authorization: header },
			signal: AbortSignal.timeout(10_000),
		});
	} catch {
		throw authError("Сервис авторизации недоступен", 503);
	}
	if (!response.ok) {
		if (response.status >= 500)
			throw authError("Сервис авторизации недоступен", 503);
		throw authError("Сессия недействительна. Войдите снова.", 401);
	}
	const user = (await response.json()) as
		| (Partial<Identity> & { is_anonymous?: boolean })
		| null;
	if (!user?.id || user.is_anonymous)
		throw authError("Войдите с личным аккаунтом", 401);

	// Supabase has validated the exact bearer before we read its claims.
	let claims: {
		sub?: string;
		session_id?: string;
		aal?: string;
		exp?: number;
		amr?: { method?: string; timestamp?: number }[];
	} | null;
	try {
		claims = JSON.parse(
			Buffer.from(header.slice(7).split(".")[1], "base64url").toString(),
		);
	} catch {
		claims = null;
	}
	const sessionId = claims?.session_id;
	if (
		claims?.sub !== user.id ||
		typeof sessionId !== "string" ||
		!SESSION_ID.test(sessionId)
	)
		throw authError("Сессия недействительна. Войдите снова.", 401);

	const expiresAt = Number.isSafeInteger(claims.exp)
		? Number(claims.exp) * 1000
		: 0;
	if (expiresAt && expiresAt <= Date.now())
		throw authError("Сессия недействительна. Войдите снова.", 401);
	let mfaVerifiedAt = 0;
	for (const factor of Array.isArray(claims.amr) ? claims.amr : []) {
		if (
			factor?.method === "totp" &&
			typeof factor.timestamp === "number" &&
			Number.isSafeInteger(factor.timestamp)
		)
			mfaVerifiedAt = Math.max(mfaVerifiedAt, factor.timestamp);
	}
	return {
		user: { ...user, id: user.id, sessionId, aal: claims.aal, mfaVerifiedAt },
		expiresAt,
	};
}

export async function requireIdentity(
	request: IncomingMessage,
	env = process.env,
) {
	return (await verifyIdentity(identityRequest(request, env))).user;
}

async function cachedIdentity(
	request: IncomingMessage,
	env: NodeJS.ProcessEnv,
) {
	const credentials = identityRequest(request, env);
	const cacheKey = createHash("sha256")
		.update(
			JSON.stringify([
				credentials.url,
				credentials.key,
				credentials.header.slice(7),
			]),
		)
		.digest("hex");
	const cached = identities.get(cacheKey);
	if (cached && cached.until > Date.now()) return structuredClone(cached.user);
	identities.delete(cacheKey);

	const existing = pending.get(cacheKey);
	if (existing) return structuredClone((await existing).user);
	const verification = verifyIdentity(credentials);
	if (pending.size < MAX_IDENTITIES) pending.set(cacheKey, verification);
	try {
		const { user, expiresAt } = await verification;
		const now = Date.now();
		if (expiresAt > now) {
			const oldest = identities.keys().next().value;
			if (identities.size >= MAX_IDENTITIES && oldest !== undefined)
				identities.delete(oldest);
			identities.set(cacheKey, {
				user,
				until: Math.min(now + IDENTITY_TTL, expiresAt),
			});
		}
		return structuredClone(user);
	} finally {
		if (pending.get(cacheKey) === verification) pending.delete(cacheKey);
	}
}

export async function requireUser(
	request: IncomingMessage,
	{
		permission = "work",
		env = process.env,
	}: { permission?: Permission | null; env?: NodeJS.ProcessEnv } = {},
): Promise<Identity & { mfaEnabled: boolean; access: Access }> {
	const user: Identity & { mfaEnabled?: boolean } = await cachedIdentity(
		request,
		env,
	);
	// Both checks run for every request and retain the original error precedence.
	const [mfa, access] = await Promise.allSettled([
		requireMfa(user, env),
		loadAccess(user.id, env),
	]);
	if (mfa.status === "rejected") throw mfa.reason;
	if (access.status === "rejected") throw access.reason;
	if (permission !== null && !can(access.value, permission))
		throw authError(
			access.value.status === "disabled"
				? "Доступ к аккаунту отключён"
				: "Недостаточно прав для этого действия",
			403,
		);
	return {
		...user,
		mfaEnabled: user.mfaEnabled !== false,
		access: access.value,
	};
}

export async function authorize(
	request: IncomingMessage,
	response: ServerResponse,
) {
	if (request.method === "OPTIONS") return true;
	response.setHeader("Cache-Control", "private, no-store");
	try {
		const path = new URL(request.url ?? "/", "http://localhost").pathname;
		const permission = /^\/api\/translator(\/|$)/.test(path)
			? "translator.use"
			: /^\/api\/sports-betting(\/|$)/.test(path)
				? "tools"
				: "work";
		await requireUser(request, { permission });
		return true;
	} catch (error) {
		const failure = error as {
			status?: number;
			message?: string;
			code?: string;
		} | null;
		response.statusCode = failure?.status ?? 503;
		response.setHeader("Content-Type", "application/json; charset=utf-8");
		response.end(
			JSON.stringify({
				error: failure?.status
					? failure.message
					: "Сервис авторизации недоступен",
				code: failure?.code,
			}),
		);
		return false;
	}
}
