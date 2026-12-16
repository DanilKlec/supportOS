import { config } from '../supabase-rest.js';
import { backgroundMailSync } from '../mail/index.js';
import { backgroundZammadSync } from '../zammad/index.js';
import { markBackgroundRun, tickAllowed } from './background.js';
import { runQuality } from '../quality/run.js';

/**
 * Called every minute by the Supabase timer (pg_cron, see migration 20261217090000_work_background.sql).
 * Syncs the mailboxes and Zammad for everyone; the screens then only read the database, and
 * Supabase Realtime tells them when something changed.
 * Also reviews a few closed conversations for quality (see server/quality).
 * @param {{ env?: any, mail?: Function, zammad?: Function, quality?: Function, allowed?: Function, mark?: Function }} [deps]
 */
export function createTickHandler({ env: given, mail = backgroundMailSync, zammad = backgroundZammadSync, quality = runQuality, allowed = tickAllowed, mark = markBackgroundRun } = {}) {
	return async (req, res) => {
		const send = (status, data) => {
			res.statusCode = status;
			res.setHeader('Content-Type', 'application/json; charset=utf-8');
			res.setHeader('Cache-Control', 'no-store');
			res.end(JSON.stringify(data));
		};
		if (req.method !== 'POST') {
			res.setHeader('Allow', 'POST');
			return send(405, { error: 'Method not allowed' });
		}
		const env = given ?? config();
		if (!(await allowed(env, req.headers?.['x-cron-secret'] ?? ''))) return send(401, { error: 'Unauthorized' });
		const started = Date.now();
		const failed = [];
		const run = (name, job) => job(env).catch((error) => {
			failed.push(name);
			console.error('work tick failed', name, error?.status ?? error?.storageCode ?? '', error?.message ?? error);
			return null;
		});
		const [mailResult, zammadResult, qualityResult] = await Promise.all([run('mail', mail), run('zammad', zammad), run('quality', quality)]);
		const result = { mail: mailResult, zammad: zammadResult, quality: qualityResult, failed, ms: Date.now() - started };
		// A run where both syncs failed does not count: the screens go back to syncing themselves.
		if (failed.filter((name) => name !== 'quality').length < 2) await mark(env, result).catch((error) => console.error('work tick mark failed', error?.storageCode ?? error?.message));
		if (result.ms > 20_000) console.warn('work tick slow', JSON.stringify(result));
		return send(200, { ok: !failed.length, ...result });
	};
}

export default createTickHandler();
