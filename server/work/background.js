import { timingSafeEqual } from 'node:crypto';
import { db } from '../supabase-rest.js';

/** How long one minute timer run keeps the queues fresh for everyone. */
export const BACKGROUND_FRESH_MS = 150_000;
const CHECK_EVERY_MS = 20_000;
const names = { mail: 'mail-tick', zammad: 'zammad-tick' };
const known = new Map();

/** Only a recent and successful run of this source may suppress its fallback. */
/** @param {any} env @param {string} source */
export async function backgroundFresh(env, source, now = Date.now(), read = db) {
	const key = source === "mail" || source === "zammad" ? names[source] : undefined;
	if (!key) return false;
	const previous = known.get(key);
	if (previous && now >= previous.at && now - previous.at < CHECK_EVERY_MS) return previous.fresh;
	let fresh = false;
	try {
		const [row] = await read(env, `supportos_background_runs?select=ran_at,ok&name=eq.${key}&limit=1`) ?? [];
		const age = now - Date.parse(row?.ran_at ?? '');
		fresh = row?.ok === true && age >= 0 && age < BACKGROUND_FRESH_MS;
	} catch {
		fresh = false;
	}
	known.set(key, { at: now, fresh });
	return fresh;
}

export function forgetBackgroundState() {
	known.clear();
}

export async function markBackgroundRun(env, result, write = db) {
	const mail = result.mail?.healthy === true && !result.failed?.includes('mail');
	const zammad = ['fresh', 'synced'].includes(result.zammad?.zammad) && !result.failed?.includes('zammad');
	const rows = [
		{ name: names.mail, ok: mail, note: { failed: result.failed?.includes('mail'), result: result.mail } },
		{ name: names.zammad, ok: zammad, note: { failed: result.failed?.includes('zammad'), result: result.zammad } },
		// Retain the general pulse for operators, never use it to suppress per-source fallback.
		{ name: 'work-tick', ok: !result.failed?.length && mail && zammad, note: { failed: result.failed, ms: result.ms, mail, zammad } },
	];
	for (const row of rows) if (!row.ok) known.delete(row.name);
	const settled = await Promise.allSettled(rows.map(async ({ name, ok, note }) => {
		await write(env, 'rpc/supportos_background_run_done', { p_name: name, p_ok: ok, p_note: JSON.stringify(note).slice(0, 500) });
		if (name !== 'work-tick') known.set(name, { at: Date.now(), fresh: ok });
	}));
	const rejected = settled.find((write) => write.status === 'rejected');
	if (rejected) throw rejected.reason;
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
