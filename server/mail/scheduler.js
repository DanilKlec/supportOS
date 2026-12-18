// Worker batches are coordinated in Postgres. Return only after finishing the
// leased wave; do not depend on a serverless process surviving its response.
const batchSize = 6;
const reserveMs = 7_000;
const startWaveMs = 5_000;
const maxPerTick = 240;

function outcome(error) {
	if (error?.code === 'mail-cases-recovery-pending') return 'pending';
	if (error?.code === 'mail-cases-busy' || error?.name === 'AbortError' || error?.name === 'TimeoutError') return 'busy';
	return 'error';
}

/**
 * @param {{claim: (size:number)=>Promise<any>, finish:(outcomes:any[])=>Promise<number>,
 * status:()=>Promise<any>, sync:(mailbox:any,signal:AbortSignal,stop:number)=>Promise<any>, budget:number,
 * dryRun?:boolean, now?:()=>number, onError?:(error:any)=>void}} args
 */
export async function scheduleMailboxes({ claim, finish, status, sync, budget, dryRun = false, now = Date.now, onError = () => {} }) {
	const start = now();
	const stop = start + budget - reserveMs;
	const signal = AbortSignal.timeout(Math.max(0, budget - reserveMs));
	let processed = 0, succeeded = 0, failed = 0, deferred = 0;
	while (!dryRun && processed < maxPerTick && now() + startWaveMs <= stop) {
		const wave = await claim(batchSize);
		if (!Array.isArray(wave)) throw new Error('Mail scheduler requires an array lease result');
		if (!wave.length) break;
		const updates = await Promise.all(wave.map(async ({ lease, ...mailbox }) => {
			let result = 'ok';
			try {
				signal.throwIfAborted();
				await sync(mailbox, signal, stop);
			} catch (error) {
				result = outcome(error);
				if (result === 'error') onError(error);
			}
			return { id: mailbox.id, lease, outcome: result };
		}));
		const saved = await finish(updates);
		if (saved !== updates.length) throw new Error('Mail scheduler lease expired before completion');
		processed += updates.length;
		succeeded += updates.filter((entry) => entry.outcome === 'ok').length;
		failed += updates.filter((entry) => entry.outcome === 'error').length;
		deferred += updates.filter((entry) => entry.outcome === 'pending' || entry.outcome === 'busy').length;
	}
	const state = await status();
	if (!state || !['mailboxes', 'due', 'stale', 'retrying'].every((key) => Number.isInteger(state[key])))
		throw new Error('Mail scheduler returned invalid health counts');
	return {
		...state, processed, succeeded, failed, deferred,
		healthy: !dryRun && failed === 0 && deferred === 0 && state.due === 0 && state.stale === 0 && state.retrying === 0,
	};
}
