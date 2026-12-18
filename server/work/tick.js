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
		// Authenticated operational probe: no sync, Gmail calls, auto-close or heartbeat writes.
		const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body); } catch { return null; } })() : req.body;
		if (body?.dryRun === true) {
			try {
				return send(200, { dryRun: true, mail: await mail(env, { dryRun: true }) });
			} catch (error) {
				console.warn('mail scheduler probe failed', error?.storageCode ?? error?.name ?? 'unknown');
				return send(503, { dryRun: true, error: 'Состояние очереди недоступно.' });
			}
		}
		const started = Date.now();
		const failed = [];
		const run = (name, job) => job(env).catch((error) => {
			failed.push(name);
			console.error('work tick failed', name, error?.status ?? error?.storageCode ?? error?.name ?? 'unknown');
			return null;
		});
		const [mailResult, zammadResult, qualityResult] = await Promise.all([run('mail', mail), run('zammad', zammad), run('quality', quality)]);
		const health = {
			mail: failed.includes('mail') ? 'failed' : mailResult?.healthy === true ? 'healthy'
				: mailResult?.skipped === 'gmail-not-configured' ? 'disabled' : 'degraded',
			zammad: failed.includes('zammad') ? 'failed' : ['synced', 'fresh'].includes(zammadResult?.zammad) ? 'healthy'
				: ['off', 'paused'].includes(zammadResult?.zammad) ? 'disabled' : 'degraded',
		};
		const result = { mail: mailResult, zammad: zammadResult, quality: qualityResult, failed, health, ms: Date.now() - started };
		// Publish failures too: a previous healthy sample must not mask this failed cycle.
		await mark(env, result).catch((error) => console.error('work tick mark failed', error?.storageCode ?? error?.name ?? 'unknown'));
		if (result.ms > 20_000) console.warn('work tick slow', JSON.stringify(result));
		return send(200, { ok: !failed.length && !Object.values(health).includes('degraded'), ...result });
	};
}

export default createTickHandler();
