import { db } from '../supabase-rest.js';
import { gmail, mailboxToken } from './google.js';
import { workPool } from './work-pool.js';

// Fast change detection without Pub/Sub: Gmail's historyId grows on every change
// in a mailbox (new letter, read, label, sent). The browser asks every few seconds;
// the server reads the historyId of each mailbox at most once per probeEvery and,
// when it moved, stamps pushed_at like a Gmail push would. Every cache that already
// honours pushed_at then reads the fresh state on the next request.

const probes = new Map();
const withProbeSlot = workPool(8);
const historyId = (value) => /^\d{1,30}$/.test(String(value ?? '')) ? String(value) : null;

/** Reads the mailbox's historyId and records a change; never throws. */
export function probeMailbox(env, cfg, mailbox, tokenFor = mailboxToken, interval = 3_000) {
	if (!mailbox?.encrypted_token || mailbox.auth_status === 'reconnect') return Promise.resolve(false);
	const known = probes.get(mailbox.id);
	const sameVersion = known?.version === mailbox.encrypted_token;
	const apply = ({ history, pushed }) => {
		if (history) mailbox.history_id = history;
		if (pushed && !(Date.parse(mailbox.pushed_at ?? '') >= Date.parse(pushed))) mailbox.pushed_at = pushed;
		return Boolean(pushed);
	};
	if (sameVersion && (known.at === null || Date.now() - known.at < interval)) return known.promise.then(apply);
	const entry = { version: mailbox.encrypted_token, at: null, history: sameVersion ? known.history : undefined };
	entry.promise = withProbeSlot(async () => {
		try {
			const token = await tokenFor(cfg, mailbox);
			const profile = await gmail(token, '/profile', { signal: AbortSignal.timeout(5_000) });
			const history = historyId(profile?.historyId);
			if (!history) return {};
			const stored = historyId(mailbox.history_id);
			const previous = entry.history && (!stored || BigInt(entry.history) > BigInt(stored)) ? entry.history : stored;
			if (previous && BigInt(history) <= BigInt(previous)) return { history: previous };
			const pushed = previous === null ? undefined : new Date().toISOString();
			// Don't overwrite a newer history recorded by another server instance.
			const condition = stored === null ? 'is.null' : `eq.${stored}`;
			await db(env, `supportos_mailboxes?id=eq.${mailbox.id}&history_id=${condition}`, { history_id: history, pushed_at: pushed }, 'PATCH');
			entry.history = history;
			return { history, pushed };
		} catch (error) {
			if (error?.code !== 'reconnect') console.error('Mail probe failed', error?.status ?? error?.name);
			return {};
		} finally {
			entry.at = Date.now();
		}
	});
	if (probes.size >= 1000) probes.delete(probes.keys().next().value);
	probes.set(mailbox.id, entry);
	return entry.promise.then(apply);
}

export const resetProbes = () => probes.clear();
