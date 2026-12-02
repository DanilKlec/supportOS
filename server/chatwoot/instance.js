import { createHash } from 'node:crypto';

export function chatwootEnvironment(env) {
	if (env.CHATWOOT_CONNECTION !== 'next') return env;
	return {
		...env,
		CHATWOOT_BASE_URL: env.CHATWOOT_NEXT_BASE_URL,
		CHATWOOT_ACCOUNT_ID: env.CHATWOOT_NEXT_ACCOUNT_ID,
		CHATWOOT_ACCESS_TOKEN: env.CHATWOOT_NEXT_ACCESS_TOKEN,
		CHATWOOT_AGENT_TOKENS: env.CHATWOOT_NEXT_AGENT_TOKENS,
		CHATWOOT_PLATFORM_APP_TOKEN: env.CHATWOOT_NEXT_PLATFORM_APP_TOKEN,
		CHATWOOT_PLATFORM_PILOT_EMAIL: env.CHATWOOT_NEXT_PLATFORM_PILOT_EMAIL,
	};
}

export function chatwootInstance(env) {
	env = chatwootEnvironment(env);
	const base = env.CHATWOOT_BASE_URL?.trim().replace(/\/+$/, '');
	const account = env.CHATWOOT_ACCOUNT_ID?.trim();
	return base && account ? createHash('sha256').update(`${base}\n${account}`).digest('hex') : '';
}

export function requireChatwootInstance(req, env) {
	if (env.CHATWOOT_CUTOVER_PAUSE === '1') {
		throw Object.assign(new Error('Чаты временно недоступны во время переключения Chatwoot.'), { status: 503 });
	}
	if (env.CHATWOOT_REQUIRE_CLIENT_INSTANCE === '1') {
		const instance = chatwootInstance(env);
		if (!instance || req.headers?.['x-supportos-chatwoot-instance'] !== instance) {
			throw Object.assign(new Error('Подключение к Chatwoot изменилось. Обновите страницу.'), { status: 409 });
		}
	}
}
