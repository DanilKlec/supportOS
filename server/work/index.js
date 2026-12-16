import { requireUser } from '../_auth.js';
import { config } from '../supabase-rest.js';
import { userTeamIds } from '../teams/store.js';
import { listHandovers, readHandover, saveHandover } from './handover.js';
import { setStatus, teamStatus } from './status.js';

const reads = new Set(['handovers', 'status']);
const writes = new Set(['handover-save', 'handover-read', 'status-set']);

/** The shift: hand-overs between shifts and where each person is (on the line, break…). */
export default async function work(req, res) {
	res.setHeader('Cache-Control', 'private, no-store');
	res.setHeader('Content-Type', 'application/json; charset=utf-8');
	const send = (status, data) => { res.statusCode = status; return res.end(JSON.stringify(data)); };
	try {
		const url = new URL(req.url ?? '/', 'http://localhost');
		const action = url.searchParams.get('action') ?? '';
		if (!reads.has(action) && !writes.has(action)) return send(400, { error: 'Неизвестное действие.' });
		if (req.method !== (writes.has(action) ? 'POST' : 'GET')) return send(405, { error: 'Метод не поддерживается.' });
		const user = await requireUser(req, { permission: 'work' });
		const env = config();
		const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body ?? {});
		const teams = action === 'handovers' || action === 'handover-save' || action === 'status' ? await userTeamIds(env, user.id) : [];
		if (action === 'handovers') return send(200, { handovers: await listHandovers(env, user, teams) });
		if (action === 'handover-save') return send(200, await saveHandover(env, user, teams, body));
		if (action === 'handover-read') return send(200, await readHandover(env, user, body));
		if (action === 'status') return send(200, await teamStatus(env, user, teams));
		return send(200, await setStatus(env, user, body));
	} catch (error) {
		if (['PGRST205', 'PGRST202', '42P01'].includes(error?.storageCode))
			return send(200, { ready: false, handovers: [], people: [], me: null, error: 'Заработает после миграции 20261217090000_work_background.sql.' });
		const status = error?.status && error.status < 500 ? error.status : 500;
		if (status >= 500) console.error('work failed', error?.storageCode ?? error?.message);
		return send(status, { error: status >= 500 ? 'Не удалось выполнить действие. Попробуйте ещё раз.' : error.message });
	}
}
