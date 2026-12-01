import { canPublishTeamNotice } from '../../shared/notification-access.js';
import { requireUser } from '../_auth.js';
import { config, db } from '../supabase-rest.js';

const columns = 'id,title,message,author_id,author_name,created_at';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function visibleNotice(row, userId) {
	const { author_id, ...notice } = row;
	return { ...notice, own: author_id === userId };
}

function acceptsOrigin(req) {
	try {
		const origin = new URL(req.headers.origin);
		return ['https:', 'http:'].includes(origin.protocol) && origin.host === req.headers.host;
	} catch {
		return false;
	}
}

export default async function handler(req, res) {
	res.setHeader('Cache-Control', 'private, no-store');
	res.setHeader('Content-Type', 'application/json; charset=utf-8');
	const send = (status, body) => { res.statusCode = status; return res.end(JSON.stringify(body)); };

	try {
		if (req.method !== 'GET' && req.method !== 'POST') {
			res.setHeader('Allow', 'GET, POST');
			return send(405, { error: 'Метод не поддерживается.' });
		}
		if (req.method === 'POST' && !acceptsOrigin(req)) return send(403, { error: 'Недопустимый источник запроса.' });
		const actor = await requireUser(req, { permission: 'work' });
		if (req.method === 'GET') {
			const rows = await db(config(), `supportos_team_announcements?select=${columns}&order=created_at.desc,id.desc&limit=100`);
			return send(200, { notices: rows.map((row) => visibleNotice(row, actor.id)) });
		}
		if (!canPublishTeamNotice(actor.access)) return send(403, { error: 'Публиковать объявления могут QC, Admin и Creator.' });
		let input;
		try { input = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; }
		catch { return send(400, { error: 'Некорректное объявление.' }); }
		const id = typeof input?.id === 'string' ? input.id.toLowerCase() : '';
		const title = typeof input?.title === 'string' ? input.title.trim() : '';
		const message = typeof input?.message === 'string' ? input.message.trim() : '';
		if (!uuid.test(id) || !title || title.length > 120 || !message || message.length > 2000 || /\u0000/.test(title + message))
			return send(400, { error: 'Введите заголовок до 120 символов и сообщение до 2000 символов.' });

		const env = config();
		try {
			const [row] = await db(env, `supportos_team_announcements?select=${columns}`, {
				id, title, message, author_id: actor.id, author_name: actor.access.display_name?.trim().slice(0, 120) || 'Команда SupportOS',
			}, 'POST', { returnRows: true });
			return send(201, { notice: visibleNotice(row, actor.id) });
		} catch (error) {
			if (error.storageCode !== '23505') throw error;
			const [row] = await db(env, `supportos_team_announcements?select=${columns}&id=eq.${id}`);
			if (row?.author_id !== actor.id || row.title !== title || row.message !== message)
				return send(409, { error: 'Объявление с этим идентификатором уже существует.' });
			return send(200, { notice: visibleNotice(row, actor.id) });
		}
	} catch (error) {
		return send(error.status ?? 500, { error: error.status ? error.message : 'Не удалось выполнить запрос к уведомлениям.' });
	}
}
