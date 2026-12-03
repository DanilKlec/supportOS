import { createHash, timingSafeEqual } from "node:crypto";

export type SupabaseConfig = NodeJS.ProcessEnv & {
	SUPABASE_URL: string;
	SUPABASE_SERVICE_ROLE_KEY: string;
};

export function equal(a: unknown, b: unknown) {
	return timingSafeEqual(
		createHash("sha256")
			.update(String(a ?? ""))
			.digest(),
		createHash("sha256")
			.update(String(b ?? ""))
			.digest(),
	);
}

export function config(
	env = process.env,
	extra: string[] = [],
): SupabaseConfig {
	const resolved: NodeJS.ProcessEnv = {
		...env,
		SUPABASE_URL: env.SUPABASE_URL || env.VITE_SUPABASE_URL,
	};
	const missing = [
		"SUPABASE_URL",
		"SUPABASE_SERVICE_ROLE_KEY",
		...extra,
	].filter((key) => !resolved[key]);
	if (missing.length)
		throw Object.assign(
			new Error("Настройте серверные переменные: " + missing.join(", ")),
			{ status: 503 },
		);
	return resolved as SupabaseConfig;
}

// TypeScript callers name the row type; the JavaScript handlers read the
// PostgREST JSON loosely, so the default stays permissive for them.
// biome-ignore lint/suspicious/noExplicitAny: default for untyped JS callers
export async function db<Result = any>(
	env: SupabaseConfig,
	path: string,
	body?: unknown,
	method = body === undefined ? "GET" : "POST",
	{ returnRows = false } = {},
): Promise<Result | null> {
	const response = await fetch(
		env.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/" + path,
		{
			method,
			headers: {
				apikey: env.SUPABASE_SERVICE_ROLE_KEY,
				Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
				"Content-Type": "application/json",
				...(returnRows ? { Prefer: "return=representation" } : {}),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(15_000),
		},
	);
	if (!response.ok) {
		const failure = await response.json().catch(() => null);
		const storageCode =
			typeof failure?.code === "string" && /^[A-Z0-9]{5,10}$/.test(failure.code)
				? failure.code
				: undefined;
		let hint = "Не удалось выполнить запрос к серверному хранилищу.";
		if (
			response.status === 404 &&
			(storageCode === "PGRST205" || storageCode === "PGRST202")
		)
			hint = "Не применены необходимые миграции серверной БД.";
		if (response.status === 401 || response.status === 403)
			hint = "Проверьте серверную конфигурацию и права доступа к хранилищу.";
		throw Object.assign(
			new Error("Ошибка хранилища (" + response.status + "). " + hint),
			{
				status: 502,
				storageStatus: response.status,
				storageCode,
			},
		);
	}
	const text = await response.text();
	return text ? (JSON.parse(text) as Result) : null;
}

export async function allRows<Row>(env: SupabaseConfig, path: string) {
	const rows: Row[] = [];
	for (let offset = 0; ; offset += 1000) {
		const page = await db<Row[]>(env, path + "&limit=1000&offset=" + offset);
		if (!Array.isArray(page))
			throw Object.assign(
				new Error("Хранилище вернуло неверный формат отчёта"),
				{ status: 502 },
			);
		rows.push(...page);
		if (page.length < 1000) return rows;
		if (rows.length >= 200_000)
			throw Object.assign(
				new Error("Слишком большой отчёт. Обратитесь к администратору."),
				{ status: 413 },
			);
	}
}
