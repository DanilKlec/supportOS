import { config, db } from "../supabase-rest.js";

const DEFAULT_PER_MINUTE = 20;
const DEFAULT_PER_HOUR = 300;

function limit(value, fallback) {
	const number = Number(value);
	return Number.isInteger(number) && number > 0 ? number : fallback;
}

export function aiQuotaLimits(env = process.env, purpose) {
	const perMinute = limit(env.AI_RATE_LIMIT_PER_MINUTE, DEFAULT_PER_MINUTE);
	return {
		// Regression runs fire one request after another (two with draft
		// comparison), so they get a wider minute window but the same hourly cap.
		perMinute: purpose === "test" ? perMinute * 3 : perMinute,
		perHour: limit(env.AI_RATE_LIMIT_PER_HOUR, DEFAULT_PER_HOUR),
	};
}

/**
 * Counts one AI generation for the user and throws a 429 when the minute or
 * hour window is full. Until the migration is applied the check is skipped,
 * so deploying the code first cannot take AI replies down.
 */
export async function takeAIQuota(userId, purpose, env = process.env) {
	const { perMinute, perHour } = aiQuotaLimits(env, purpose);
	let result;
	try {
		result = await db(config(env), "rpc/supportos_ai_take_quota", {
			actor: userId,
			per_minute: perMinute,
			per_hour: perHour,
		});
	} catch (error) {
		if (error?.storageStatus === 404 && error?.storageCode === "PGRST202") {
			console.warn("AI rate limit is off: supportos_ai_take_quota is not deployed");
			return;
		}
		throw error;
	}
	if (result?.allowed) return;
	const retryAfter = Math.max(1, Number(result?.retry_after) || 60);
	throw Object.assign(
		new Error(
			`Слишком много запросов к ИИ. Повторите через ${retryAfter < 60 ? `${retryAfter} с` : `${Math.ceil(retryAfter / 60)} мин`}.`,
		),
		{ status: 429, code: "ai_rate_limited", retryAfter },
	);
}
