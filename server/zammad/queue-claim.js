import { randomUUID } from 'node:crypto';
import { db } from '../supabase-rest.js';
import { zammadError } from './client.js';

export const queueConflict = () =>
	zammadError('Обращение уже взял коллега или оно вышло из очереди.', 409, 'queue-conflict');

/** A conditional PostgreSQL update means only one SupportOS worker reaches the upstream write. */
export async function withQueueClaim(env, id, take, write = db) {
	const token = randomUUID();
	const now = Date.now();
	const filter = `supportos_zammad_tickets?id=eq.${id}`;
	const rows = await write(env,
		`${filter}&or=(queue_claim_until.is.null,queue_claim_until.lt.${encodeURIComponent(new Date(now).toISOString())})&select=id`,
		{ queue_claim_id: token, queue_claim_until: new Date(now + 120_000).toISOString() },
		'PATCH', { returnRows: true },
	);
	if (!rows?.length) throw queueConflict();
	try {
		return await take();
	} finally {
		await write(env, `${filter}&queue_claim_id=eq.${token}`,
			{ queue_claim_id: null, queue_claim_until: null }, 'PATCH',
		).catch(() => {});
	}
}

/** Consult the upstream ticket: its owner and state can be newer than our database mirror. */
export function queueAssignment(ticket, states, actorId, groupAgents) {
	const owner = Number(ticket.owner_id ?? 1);
	const state = states.get(ticket.state_id);
	if ((owner && owner !== 1) || !['new', 'open'].includes(state?.type)) throw queueConflict();
	if (!groupAgents?.includes(actorId)) throw zammadError('Вы не участник команды этого обращения.', 403, 'owner-group');
	const opened = state.type === 'new' ? [...states.values()].find((item) => item.type === 'open') : null;
	return { owner_id: actorId, ...(opened ? { state_id: opened.id } : {}) };
}
