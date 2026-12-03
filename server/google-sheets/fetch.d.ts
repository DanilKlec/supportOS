export class ProxyError extends Error {
	constructor(message: string, status: number);
	status: number;
}

export function readTargetUrl(request: {
	url?: string;
	query?: Record<string, unknown>;
}): URL;

export function fetchGoogleSheet(
	target: URL,
	fetchImpl?: typeof fetch,
): Promise<{ status: number; bytes: Uint8Array; contentType: string }>;

declare function handler(request: unknown, response: unknown): Promise<void>;
export default handler;
