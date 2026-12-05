import { db } from '../supabase-rest.js';
import { gmail, mailboxToken } from './google.js';

// Fast change detection without Pub/Sub: Gmail's historyId grows on every change
// in a mailbox (new letter, read, label, sent). The browser asks every few seconds;
// the server reads the historyId of each mailbox at most once per probeEvery and,
// when it moved, stamps pushed_at like a Gmail push would. Every cache that already
// honours pushed_at then reads the fresh state on the next request.

const probeEvery = 3_000;
const probes = new Map();

/** Reads the mailbox's historyId and records a change; never throws. */
export function probeMailbox(env, cfg, mailbox, tokenFor = mailboxToken) {
	if (!mailbox?.encrypted_token || mailbox.auth_status === 'reconnect') return Promise.resolve(false);
	const known = probes.get(mailbox.id);
	if (known && known.version === mailbox.encrypted_token && Date.now() - known.at < probeEvery) return known.promise;
	const entry = { version: mailbox.encrypted_token, at: Date.now(), history: known?.history };
	entry.promise = (async () => {
		try {
			const token = await tokenFor(cfg, mailbox);
			const profile = await gmail(token, '/profile', { signal: AbortSignal.timeout(5_000) });
			const history = /^\d{1,30}$/.test(String(profile?.historyId ?? '')) ? String(profile.historyId) : '';
			if (!history) return false;
			const previous = entry.history ?? mailbox.history_id ?? null;
			entry.history = history;
			if (previous === history) return false;
			const pushed = new Date().toISOString();
			// Only an actual change writes: a quiet mailbox costs one Gmail call per probe and no database write.
			await db(env, `supportos_mailboxes?id=eq.${mailbox.id}`, previous === null ? { history_id: history } : { history_id: history, pushed_at: pushed }, 'PATCH');
			mailbox.history_id = history;
			if (previous !== null) mailbox.pushed_at = pushed;
			return previous !== null;
		} catch (error) {
			if (error?.code !== 'reconnect') console.error('Mail probe failed', error?.status ?? error?.name);
			return false;
		}
	})();
	if (probes.size >= 1000) probes.delete(probes.keys().next().value);
	probes.set(mailbox.id, entry);
	return entry.promise;
}

export const resetProbes = () => probes.clear();
