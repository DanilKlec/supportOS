import { timingSafeEqual } from 'node:crypto';
import { db } from '../supabase-rest.js';

/** How long one minute timer run keeps the queues fresh for everyone. */
export const BACKGROUND_FRESH_MS = 150_000;
const CHECK_EVERY_MS = 20_000;
let known = { at: 0, fresh: false };

/**
 * True while the minute timer keeps mail and Zammad in sync on its own. Requests from the
 * screens then only read the database and never wait on Gmail or Zammad. Never throws:
 * before the migration, or when the timer stops, the screens sync the old way.
 */
export async function backgroundFresh(env, now = Date.now(), read = db) {
	if (now - known.at < CHECK_EVERY_MS) return known.fresh;
	let fresh = false;
	try {
		const [row] = await read(env, 'supportos_background_runs?select=ran_at&name=eq.work-tick&limit=1') ?? [];
		fresh = now - (Date.parse(row?.ran_at ?? '') || 0) < BACKGROUND_FRESH_MS;
	} catch {
		fresh = false;
	}
	known = { at: now, fresh };
	return fresh;
}

export function forgetBackgroundState() {
	known = { at: 0, fresh: false };
}

export async function markBackgroundRun(env, result, write = db) {
	await write(env, 'rpc/supportos_background_run_done', { p_name: 'work-tick', p_ok: !result.failed?.length, p_note: JSON.stringify(result).slice(0, 500) });
	known = { at: Date.now(), fresh: true };
}

/** The timer's secret lives only in Supabase Vault; WORK_TICK_SECRET is an optional alternative. */
export async function tickAllowed(env, given, read = db) {
	if (String(given).length < 24) return false;
	const secret = env.WORK_TICK_SECRET ?? '';
	if (secret.length >= 24 && sameSecret(given, secret)) return true;
	return (await read(env, 'rpc/supportos_work_tick_secret_ok', { p_secret: String(given) }).catch(() => false)) === true;
}

export function sameSecret(given, secret) {
	const a = Buffer.from(String(given));
	const b = Buffer.from(String(secret));
	return a.length === b.length && timingSafeEqual(a, b);
}
