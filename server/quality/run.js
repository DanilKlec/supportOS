import { db } from '../supabase-rest.js';
import { generateAIJson, getAIStatus } from '../ai/_provider.js';
import { reviewConversation } from './review.js';
import { closedLetters, resolvedChats } from './sources.js';

/**
 * Reviews a few closed conversations that have no review yet. Runs from the minute timer
 * and from the "Check now" button; a conversation is reviewed once.
 * @param {any} env
 * @param {{ max?: number, budgetMs?: number, now?: number, generate?: Function, letters?: Function, chats?: Function, status?: Function }} [options]
 */
export async function runQuality(env, { max = 3, budgetMs = 25_000, now = Date.now(), generate = generateAIJson, letters = closedLetters, chats = resolvedChats, status = getAIStatus } = {}) {
	if (!status().configured) return { skipped: 'ai' };
	const limit = dailyLimit(env);
	if (!limit) return { skipped: 'off' };
	const dayStart = new Date(now - 24 * 3_600_000).toISOString();
	const today = await db(env, `supportos_quality_reviews?select=source_key&created_at=gte.${dayStart}&skipped=eq.false&limit=${limit}`) ?? [];
	if (today.length >= limit) return { skipped: 'limit' };
	const started = Date.now();
	const found = (await Promise.all([
		letters(env, now).catch((error) => { console.error('quality letters failed', error?.status ?? '', error?.message); return []; }),
		chats(env, now).catch((error) => { console.error('quality chats failed', error?.status ?? '', error?.message); return []; }),
	])).flat();
	if (!found.length) return { reviewed: 0 };
	const keys = found.map((item) => `"${item.key.replaceAll('"', '')}"`).join(',');
	const done = new Set((await db(env, `supportos_quality_reviews?select=source_key&source_key=in.(${keys})`) ?? []).map((row) => row.source_key));
	// The oldest first, so a busy day does not starve the morning's conversations.
	const queue = found.filter((item) => !done.has(item.key)).sort((a, b) => String(a.closedAt).localeCompare(String(b.closedAt))).slice(0, Math.min(max, limit - today.length));
	const emails = [...new Set(queue.map((item) => item.agentEmail).filter(Boolean))];
	const people = emails.length
		? new Map((await db(env, `supportos_users?select=id,email&email=in.(${emails.map((email) => `"${email}"`).join(',')})`) ?? []).map((row) => [String(row.email).toLowerCase(), row.id]))
		: new Map();
	let reviewed = 0;
	for (const item of queue) {
		if (Date.now() - started > budgetMs) break;
		const agentId = item.agentId ?? people.get(item.agentEmail) ?? null;
		let review;
		try {
			review = await reviewConversation(await item.load(), generate);
		} catch (error) {
			console.error('quality review failed', item.source, error?.status ?? '', error?.message);
			if (error?.status === 429 || error?.status === 503) break;
			continue; // Tried again on the next run.
		}
		await db(env, 'rpc/supportos_quality_review_save', {
			p_review: {
				source_key: item.key,
				source: item.source,
				agent_id: agentId,
				title: item.title.slice(0, 200),
				player: item.player.slice(0, 200),
				closed_at: item.closedAt,
				skipped: !review,
				score: review?.score ?? null,
				flagged: review?.flagged ?? false,
				criteria: review?.criteria ?? {},
				summary: review?.summary ?? '',
				topic: review?.topic ?? '',
				model: review?.model ?? '',
			},
		});
		if (review) reviewed += 1;
	}
	return { reviewed };
}

/** Reviews per day: QUALITY_DAILY_LIMIT, 300 by default, 0 turns the review off. */
export function dailyLimit(env) {
	const value = Number(env?.QUALITY_DAILY_LIMIT ?? process.env.QUALITY_DAILY_LIMIT ?? 300);
	return Number.isFinite(value) ? Math.max(0, Math.min(5000, Math.floor(value))) : 300;
}
