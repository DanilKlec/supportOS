import proxy from './index.js';
import webhook from './webhook.js';
import { readBytes } from './_body.js';
import mail from '../mail/index.js';
import mailCallback from '../mail/callback.js';
import mailPush from '../mail/push.js';
import mailRating from '../mail/rating.js';
import tickets from '../tickets/index.js';
import teams from '../teams/index.js';
import zammad, { handleWebhook as zammadWebhook } from '../zammad/index.js';
import workTick from '../work/tick.js';
import players from '../players/index.js';
import work from '../work/index.js';
import quality from '../quality/index.js';
import { watchSlow } from '../work/timing.js';

export default async function chatwootHttp(req, res) {
	const url = new URL(req.url ?? '/', 'http://localhost');
	const surface = url.searchParams.get('surface');
	watchSlow(req, res);
	if (url.pathname === '/api/mail/callback' || surface === 'mail-callback') return mailCallback(req, res);
	// The player's rating page: a plain form post, read by the page itself.
	if (url.pathname === '/api/mail/rate' || surface === 'mail-rate') return mailRating(req, res);
	// The minute timer: syncs mail and Zammad in the background, checked by its own secret.
	if (url.pathname === '/api/work/tick' || surface === 'work-tick') return workTick(req, res);
	// The Zammad webhook is signed over its original bytes: it reads the body
	// itself, from the request as it came (a wrapped stream cannot be read).
	if (url.pathname === '/api/zammad/webhook' || (surface === 'zammad' && url.searchParams.get('action') === 'webhook'))
		return zammadWebhook(req, res);
	const proxyHandler = url.pathname === '/api/mail/push' || surface === 'mail-push' ? mailPush
		: url.pathname === '/api/mail' || surface === 'mail' ? mail
		: url.pathname === '/api/tickets' || surface === 'tickets' ? tickets
		: url.pathname === '/api/teams' || surface === 'teams' ? teams
		: url.pathname === '/api/zammad' || surface === 'zammad' ? zammad
		: url.pathname === '/api/players' || surface === 'players' ? players
		: url.pathname === '/api/work' || surface === 'work' ? work
		: url.pathname === '/api/quality' || surface === 'quality' ? quality : proxy;
	if (proxyHandler === proxy && (url.pathname === '/api/chatwoot/webhook' || url.searchParams.get('action') === 'webhook')) {
		return webhook(req, res);
	}
	let body;
	try {
		const supplied = Object.getOwnPropertyDescriptor(req, 'body')?.value;
		if (supplied && typeof supplied === 'object' && !Buffer.isBuffer(supplied)) {
			body = supplied;
		} else if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
			const bytes = await readBytes(req, 4_000_000);
			body = bytes.length ? JSON.parse(bytes.toString('utf8')) : {};
		}
	} catch (error) {
		res.statusCode = error.status === 413 ? 413 : 400;
		res.setHeader('Content-Type', 'application/json; charset=utf-8');
		res.setHeader('Cache-Control', 'no-store');
		return res.end(JSON.stringify({ error: res.statusCode === 413 ? 'Размер запроса превышает 4 МБ' : 'Некорректный запрос' }));
	}
	return proxyHandler(Object.create(req, { body: { value: body ?? {} } }), res);
}
