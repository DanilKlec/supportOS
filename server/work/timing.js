/** Requests slower than this are written to the function log, so slow screens can be found. */
export const SLOW_MS = 1_500;

/** Logs one line when the response took longer than SLOW_MS: which screen action, how long, status. */
export function watchSlow(req, res, { now = Date.now, log = console.warn } = {}) {
	const started = now();
	res.once?.('finish', () => {
		const ms = now() - started;
		if (ms < SLOW_MS) return;
		const url = new URL(req.url ?? '/', 'http://localhost');
		// Only the route and action names: no ids, addresses or search text.
		const surface = url.searchParams.get('surface') ?? url.pathname;
		const action = (url.searchParams.get('action') ?? '').replace(/[^a-z0-9_-]/gi, '').slice(0, 40);
		log(`slow api ${surface}${action ? `:${action}` : ''} ${ms}ms status=${res.statusCode}`);
	});
}
