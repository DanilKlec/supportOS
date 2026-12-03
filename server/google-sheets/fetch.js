import { authorize } from "../_auth.js";

const ALLOWED_GOOGLE_HOSTS = new Set([
	"docs.google.com",
	"spreadsheets.google.com",
]);
const MAX_REDIRECTS = 5;
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15_000;

export class ProxyError extends Error {
	constructor(message, status) {
		super(message);
		this.status = status;
	}
}

function sendResponse(response, status, body, contentType) {
	response.setHeader("Cache-Control", "no-store");
	response.setHeader("Content-Type", contentType);
	// The body is Google's page. The app reads it with fetch(); if the address
	// is ever opened directly, the browser must not run it as our origin.
	response.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
	response.status(status).send(body);
}

function sendText(response, status, text) {
	sendResponse(response, status, text, "text/plain; charset=utf-8");
}

export function readTargetUrl(request) {
	const value =
		typeof request.query?.url === "string"
			? request.query.url
			: new URL(request.url ?? "", "https://supportos.local").searchParams.get(
					"url",
				);

	if (!value) {
		throw new ProxyError("Google Sheets URL is required", 400);
	}

	let target;
	try {
		target = new URL(value);
	} catch {
		throw new ProxyError("Invalid Google Sheets URL", 400);
	}

	if (target.protocol !== "https:") {
		throw new ProxyError("Only HTTPS Google Sheets URLs are supported", 400);
	}

	if (!ALLOWED_GOOGLE_HOSTS.has(target.hostname) || target.port) {
		throw new ProxyError("Only Google Sheets URLs are supported", 400);
	}

	return target;
}

/** Google serves exports from its own domains, often after a redirect. */
function isGoogleRedirectHost(hostname) {
	return (
		hostname === "google.com" ||
		hostname.endsWith(".google.com") ||
		hostname.endsWith(".googleusercontent.com")
	);
}

async function readLimited(body) {
	if (!body) return Buffer.alloc(0);
	const chunks = [];
	let size = 0;
	for await (const chunk of body) {
		size += chunk.byteLength;
		if (size > MAX_RESPONSE_BYTES) {
			throw new ProxyError("Google Sheet is too large to import", 413);
		}
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}

export async function fetchGoogleSheet(target, fetchImpl = fetch) {
	const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
	let url = target;

	for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
		const googleResponse = await fetchImpl(url.toString(), {
			redirect: "manual",
			signal,
			headers: {
				"User-Agent": "SupportOS Google Sheets Import",
			},
		});

		if (googleResponse.status >= 300 && googleResponse.status < 400) {
			const location = googleResponse.headers.get("location");
			await googleResponse.body?.cancel?.();
			if (!location) {
				throw new ProxyError("Google Sheets redirect has no location", 502);
			}
			const next = new URL(location, url);
			if (
				next.protocol !== "https:" ||
				next.port ||
				!isGoogleRedirectHost(next.hostname)
			) {
				throw new ProxyError("Google Sheets redirected outside Google", 502);
			}
			url = next;
			continue;
		}

		const declared = Number(googleResponse.headers.get("content-length"));
		if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
			await googleResponse.body?.cancel?.();
			throw new ProxyError("Google Sheet is too large to import", 413);
		}

		return {
			status: googleResponse.status,
			bytes: await readLimited(googleResponse.body),
			contentType:
				googleResponse.headers.get("content-type") ??
				"application/octet-stream",
		};
	}

	throw new ProxyError("Google Sheets redirected too many times", 502);
}

export default async function handler(request, response) {
	if (!(await authorize(request, response))) return;

	if (request.method !== "GET") {
		sendText(response, 405, "Method not allowed");
		return;
	}

	try {
		const target = readTargetUrl(request);
		const sheet = await fetchGoogleSheet(target);
		sendResponse(response, sheet.status, sheet.bytes, sheet.contentType);
	} catch (error) {
		if (error instanceof ProxyError) {
			sendText(response, error.status, error.message);
			return;
		}
		const timedOut =
			error instanceof Error &&
			(error.name === "TimeoutError" || error.name === "AbortError");
		sendText(
			response,
			timedOut ? 504 : 502,
			timedOut ? "Google Sheets did not respond in time" : "Unable to load Google Sheet",
		);
	}
}
