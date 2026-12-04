import { getLocale, t, translateMessage } from "@/shared/i18n";
import { supabaseService } from "./supabase.service";

const MESSAGE_FIELDS = ["error", "message", "detail"] as const;

/**
 * Server functions answer errors in Russian. For an English interface the
 * error fields of a JSON error body are translated with the interface
 * dictionary, so every screen that shows `body.error` gets English for free.
 */
async function localizeErrorBody(response: Response): Promise<Response> {
	if (
		getLocale() === "ru" ||
		response.ok ||
		!response.headers.get("content-type")?.includes("application/json")
	)
		return response;
	try {
		const body = await response.clone().json();
		if (!body || typeof body !== "object" || Array.isArray(body))
			return response;
		let changed = false;
		for (const field of MESSAGE_FIELDS) {
			const value = body[field];
			if (typeof value !== "string") continue;
			const translated = translateMessage(value);
			if (translated !== value) {
				body[field] = translated;
				changed = true;
			}
		}
		if (!changed) return response;
		return new Response(JSON.stringify(body), {
			status: response.status,
			statusText: response.statusText,
			headers: response.headers,
		});
	} catch {
		return response;
	}
}

// Attach the token only to this app's API, never to third-party translator/Sheets URLs.
export async function authenticatedFetch(
	input: string | URL,
	init?: RequestInit,
) {
	const url = new URL(input, window.location.origin);
	if (
		url.origin !== window.location.origin ||
		!url.pathname.startsWith("/api/")
	)
		return fetch(input, init);
	const headers = new Headers(init?.headers);
	const instance = import.meta.env.SUPPORTOS_CHATWOOT_INSTANCE;
	if (instance && ["/api/chatwoot", "/api/accounts"].includes(url.pathname)) {
		headers.set("X-SupportOS-Chatwoot-Instance", instance);
	}
	headers.set(
		"Authorization",
		`Bearer ${await supabaseService.getAccessToken()}`,
	);
	const method = init?.method?.toUpperCase() ?? "GET";
	try {
		const response = await fetch(input, {
			...init,
			headers,
			// Bound reads; never automatically retry or cancel a write on a timer.
			signal:
				init?.signal ??
				(method === "GET" ? AbortSignal.timeout(30000) : undefined),
		});
		return await localizeErrorBody(response);
	} catch (error) {
		// Screens show error.message as is: replace the browser's English wording.
		if (error instanceof DOMException && error.name === "TimeoutError")
			throw Object.assign(
				new Error(t("Сервер не ответил вовремя. Попробуйте ещё раз.")),
				{ cause: error },
			);
		if (error instanceof TypeError)
			throw Object.assign(
				new Error(t("Нет соединения с сервером. Проверьте интернет.")),
				{ cause: error },
			);
		throw error;
	}
}
