import { loadEnv } from 'vite';
import handler from './_http.js';
import { chatwootInstance } from './instance.js';

export function chatwootPlugin() {
	return {
		name: 'supportos-chatwoot-api',
		config(config, { mode }) {
			const env = loadEnv(mode, config.envDir ?? config.root ?? process.cwd(), 'CHATWOOT_');
			return { define: { 'import.meta.env.SUPPORTOS_CHATWOOT_INSTANCE': JSON.stringify(chatwootInstance(env)) } };
		},
		configureServer(server) {
			const env = loadEnv(server.config.mode, server.config.root, '');
			for (const [key, value] of Object.entries(env)) {
				if (/^(CHATWOOT_|MAIL_)/.test(key) && process.env[key] === undefined) process.env[key] = value;
			}
			server.middlewares.use(async (req, res, next) => {
				const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
				if (!['/api/chatwoot', '/api/chatwoot/webhook', '/api/mail', '/api/mail/callback', '/api/tickets', '/api/teams', '/api/zammad', '/api/zammad/webhook'].includes(pathname)) return next();
				return handler(req, res);
			});
		},
	};
}
