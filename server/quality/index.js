import { requireUser } from '../_auth.js';
import { config, db } from '../supabase-rest.js';
import { can } from '../../shared/access.js';
import { getAIStatus } from '../ai/_provider.js';
import { criteria, flagBelow } from './review.js';
import { runQuality } from './run.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const verdicts = new Set(['agree', 'disagree']);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

/**
 * AI quality review of closed letters and chats. A manager (team statistics) sees everyone,
 * agrees or disagrees with a review and can start a check; a staff member sees their own.
 */
export default async function quality(req, res, { run = runQuality } = {}) {
	res.setHeader('Cache-Control', 'private, no-store');
	res.setHeader('Content-Type', 'application/json; charset=utf-8');
	const send = (status, data) => { res.statusCode = status; return res.end(JSON.stringify(data)); };
	try {
		const url = new URL(req.url ?? '/', 'http://localhost');
		const action = url.searchParams.get('action') ?? '';
		const write = action === 'verdict' || action === 'run';
		if (action !== 'list' && !write) return send(400, { error: 'Неизвестное действие.' });
		if (req.method !== (write ? 'POST' : 'GET')) return send(405, { error: 'Метод не поддерживается.' });
		const user = await requireUser(req, { permission: null });
		const manager = can(user.access, 'team.stats');
		if (!manager && !/** @type {const} */ (['tickets.use', 'chats.use', 'mail.use']).some((permission) => can(user.access, permission)))
			return send(403, { error: 'Нет доступа к проверке качества.' });
		const env = config();
		const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body ?? {});
		if (action === 'list') return send(200, await list(env, user, manager, url.searchParams));
		if (!manager) return send(403, { error: 'Только для руководителей.' });
		if (action === 'run') return send(200, await run(env, { max: 5, budgetMs: 40_000 }));
		return send(200, await setVerdict(env, user, body));
	} catch (error) {
		if (['PGRST205', 'PGRST202', '42P01'].includes(error?.storageCode))
			return send(200, { ready: false, reviews: [], agents: [], error: 'Заработает после миграции 20261217090000_work_background.sql.' });
		const status = error?.status && error.status < 500 ? error.status : 500;
		if (status >= 500) console.error('quality failed', error?.storageCode ?? error?.message);
		return send(status, { error: status >= 500 ? 'Не удалось выполнить действие. Попробуйте ещё раз.' : error.message });
	}
}

async function list(env, user, manager, params) {
	const days = Math.min(90, Math.max(1, Number(params.get('days')) || 7));
	const since = new Date(Date.now() - days * 86_400_000).toISOString();
	const wanted = params.get('agent') ?? '';
	if (wanted && !uuid.test(wanted)) throw fail('Сотрудник не найден.', 404);
	const agent = manager ? wanted : user.id;
	const scope = agent ? `&agent_id=eq.${agent}` : '';
	const rows = await db(env, `supportos_quality_reviews?select=source_key,source,agent_id,title,player,closed_at,score,flagged,criteria,summary,topic,verdict,verdict_note,verdict_at,created_at&skipped=eq.false&closed_at=gte.${since}${scope}&order=closed_at.desc&limit=500`) ?? [];
	const people = [...new Set(rows.map((row) => row.agent_id).filter(Boolean))];
	const names = people.length
		? new Map((await db(env, `supportos_users?select=id,display_name,email&id=in.(${people.join(',')})`) ?? []).map((row) => [row.id, row.display_name?.trim() || row.email]))
		: new Map();
	const byAgent = new Map();
	for (const row of rows) {
		const key = row.agent_id ?? '';
		const entry = byAgent.get(key) ?? { id: row.agent_id, name: names.get(row.agent_id) ?? 'Без сотрудника', count: 0, total: 0, flagged: 0, fails: {} };
		entry.count += 1;
		entry.total += row.score ?? 0;
		// A review the manager disagreed with does not count against the person.
		if (row.flagged && row.verdict !== 'disagree') entry.flagged += 1;
		for (const [id, item] of Object.entries(row.criteria ?? {}))
			if (item?.verdict === 'fail' && row.verdict !== 'disagree') entry.fails[id] = (entry.fails[id] ?? 0) + 1;
		byAgent.set(key, entry);
	}
	const agents = [...byAgent.values()]
		.map(({ total, ...entry }) => ({ ...entry, average: entry.count ? Math.round(total / entry.count) : null }))
		.sort((a, b) => (a.average ?? 101) - (b.average ?? 101));
	return {
		ai: getAIStatus().configured,
		manager,
		flagBelow,
		criteria: criteria.map(({ id, label, critical }) => ({ id, label, critical: Boolean(critical) })),
		agents,
		reviews: rows.slice(0, 200).map((row) => ({
			key: row.source_key,
			source: row.source,
			agent: row.agent_id ? { id: row.agent_id, name: names.get(row.agent_id) ?? 'Сотрудник' } : null,
			title: row.title,
			player: row.player,
			closedAt: row.closed_at,
			score: row.score,
			flagged: row.flagged,
			criteria: row.criteria ?? {},
			summary: row.summary,
			topic: row.topic,
			verdict: row.verdict,
			verdictNote: row.verdict_note,
		})),
	};
}

async function setVerdict(env, user, body) {
	const key = String(body?.key ?? '');
	if (!/^(mail|chat):[A-Za-z0-9:_-]{1,400}$/.test(key)) throw fail('Проверка не найдена.', 404);
	const verdict = body?.verdict ?? null;
	if (verdict !== null && !verdicts.has(verdict)) throw fail('Выберите «Согласен» или «Не согласен».');
	const note = String(body?.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
	await db(env, 'rpc/supportos_quality_verdict', { p_key: key, p_verdict: verdict, p_note: note, p_user: user.id });
	return { ok: true };
}
