import { requireUser } from '../_auth.js';
import { can } from '../../shared/access.js';
import { findPlayer } from './backoffice.js';

const email = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const plain = /^[\p{L}\p{N}._@+-]{1,80}$/u;

/** One player's money, bonuses and verification from the back office, for tickets, letters and chats. */
export default async function players(req, res) {
	res.setHeader('Cache-Control', 'private, no-store');
	res.setHeader('Content-Type', 'application/json; charset=utf-8');
	const send = (status, data) => { res.statusCode = status; return res.end(JSON.stringify(data)); };
	try {
		if (req.method !== 'GET') return send(405, { error: 'Метод не поддерживается.' });
		const user = await requireUser(req, { permission: null });
		if (!/** @type {const} */ (['tickets.use', 'chats.use', 'mail.use']).some((permission) => can(user.access, permission)))
			return send(403, { error: 'Нет доступа к данным игроков.' });
		const url = new URL(req.url ?? '/', 'http://localhost');
		const query = {
			email: (url.searchParams.get('email') ?? '').trim().toLowerCase(),
			login: (url.searchParams.get('login') ?? '').trim(),
			project: (url.searchParams.get('project') ?? '').trim(),
		};
		if (query.email && !email.test(query.email)) query.email = '';
		if (query.login && !plain.test(query.login)) query.login = '';
		if (query.project && !plain.test(query.project)) query.project = '';
		if (!query.email && !query.login) return send(400, { error: 'Нужен email или логин игрока.' });
		return send(200, await findPlayer(query));
	} catch (error) {
		const status = error?.status && error.status < 600 ? error.status : 500;
		if (status >= 500) console.error('players failed', error?.message ?? error);
		return send(status, { error: status >= 500 && !error?.status ? 'Не удалось получить данные игрока.' : error.message });
	}
}
