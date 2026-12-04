import { supabaseService } from "./supabase.service";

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
		return await fetch(input, {
			...init,
			headers,
			// Bound reads; never automatically retry or cancel a write on a timer.
			signal:
				init?.signal ??
				(method === "GET" ? AbortSignal.timeout(30000) : undefined),
		});
	} catch (error) {
		// Screens show error.message as is: replace the browser's English wording.
		if (error instanceof DOMException && error.name === "TimeoutError")
			throw Object.assign(
				new Error("Сервер не ответил вовремя. Попробуйте ещё раз."),
				{ cause: error },
			);
		if (error instanceof TypeError)
			throw Object.assign(
				new Error("Нет соединения с сервером. Проверьте интернет."),
				{ cause: error },
			);
		throw error;
	}
}
