import { loadSportsBettingLive } from "./_live.js";
import { authorize } from "../_auth.js";

function sendJson(response, status, body, cacheControl = "no-store") {
	response.setHeader("Cache-Control", cacheControl);
	response.setHeader("Content-Type", "application/json; charset=utf-8");
	response.status(status).json(body);
}

export default async function handler(request, response) {
	if (!await authorize(request, response)) return;

	if (request.method !== "GET") {
		sendJson(response, 405, { error: "Method not allowed" });
		return;
	}

	try {
		const data = await loadSportsBettingLive({
			query: request.query,
			env: process.env,
		});

		sendJson(response, 200, data, "private, no-store");
	} catch (error) {
		sendJson(response, error?.status ?? 502, {
			error:
				error instanceof Error
					? error.message
					: "Unable to load sports betting data",
			details: error?.details,
		});
	}
}
