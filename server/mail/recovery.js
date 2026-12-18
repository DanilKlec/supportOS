import { db } from '../supabase-rest.js';
import { mailError } from './google.js';

const threadsPerStep = 24;
const parallel = 6;
const cursorPattern = /^\d{1,30}$/;
const threadPattern = /^[a-z0-9_-]{1,1600}$/i;
const day = 86_400_000;
const fields = encodeURIComponent('messages(id,threadId,labelIds,snippet,internalDate,payload(headers))');
const table = 'supportos_mail_recovery';
const missing = (error) => ['PGRST205','42P01','PGRST202','42883'].includes(error?.storageCode);

export const recoveryPending = (lockReleased = false) => Object.assign(mailError(
	'Почта догружается. Последняя завершённая позиция сохранена.', 503, 'mail-cases-recovery-pending',
), { lockReleased });

/**
 * @param {{env:any,mailbox:any,base:string|null,g:(path:string)=>Promise<any>,
 * toItem:(message:any,address:string)=>any,write?:typeof db,now?:number}} args
 */
export async function recoverMailboxPage({ env, mailbox, base, g, toItem, write = db, now = Date.now() }) {
	const path = `${table}?mailbox_id=eq.${mailbox.id}`;
	let recovery;
	try {
		[recovery] = await write(env, `${path}&select=base_history_id,target_history_id,from_epoch,before_epoch,page_token,pages&limit=1`) ?? [];
	} catch (error) {
		// Existing test and local stacks can deploy the application before this additive migration.
		if (missing(error)) return null;
		throw error;
	}
	if (!recovery || String(recovery.base_history_id ?? '') !== String(base ?? '')) {
		const { historyId } = await g('/profile');
		const target = String(historyId ?? '');
		if (!cursorPattern.test(target)) throw mailError('Gmail не вернул историю ящика.', 502);
		const last = base ? Date.parse(mailbox.cases_synced_at ?? '') : NaN;
		if (base && cursorPattern.test(base) && BigInt(target) < BigInt(base)) {
			throw mailError('Gmail вернул устаревший курсор.', 503, 'mail-cases-stale-profile');
		}
		recovery = await write(env, 'rpc/supportos_mail_recovery_start', {
			mail_box: mailbox.id, base_cursor: base, target_cursor: target,
			span_from: Math.max(0, Math.floor((Number.isFinite(last) ? Math.min(last - day, now - 3 * day) : now - 3 * day) / 1000)),
			span_before: Math.floor(now / 1000) + 1,
		});
		if (!recovery) throw recoveryPending();
	}
	const query = new URLSearchParams({
		q: `after:${recovery.from_epoch} before:${recovery.before_epoch}`,
		includeSpamTrash: 'false', maxResults: String(threadsPerStep), fields: 'nextPageToken,threads(id)',
	});
	if (recovery.page_token) query.set('pageToken', recovery.page_token);
	let list;
	try {
		list = await g(`/threads?${query}`);
	} catch (error) {
		if (error?.status === 400 && recovery.page_token) {
			const reset = await write(env, 'rpc/supportos_mail_recovery_restart', {
				mail_box: mailbox.id, target_cursor: recovery.target_history_id, invalid_token: recovery.page_token,
			});
			if (reset === true) throw recoveryPending(true);
		}
		throw error;
	}
	const next = list.nextPageToken ? String(list.nextPageToken) : null;
	if (next && (next === recovery.page_token || next.length > 4000 || recovery.pages >= 4999)) {
		throw mailError('Gmail не завершил выдачу страниц.', 503, 'mail-cases-backfill-incomplete');
	}
	const ids = [...new Set((list.threads ?? []).map(({ id }) => id).filter((id) => threadPattern.test(id ?? '')))];
	const unique = new Map();
	for (let i = 0; i < ids.length; i += parallel) {
		const threads = await Promise.all(ids.slice(i, i + parallel).map((id) =>
			g(`/threads/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=To&fields=${fields}`)
				.catch((error) => { if (error?.status === 404) return null; throw error; }),
		));
		for (const thread of threads) for (const message of thread?.messages ?? []) {
			const item = toItem(message, mailbox.address);
			if (item) unique.set(item.id, item);
		}
	}
	const items = [...unique.values()];
	const step = await write(env, 'rpc/supportos_mail_recovery_step', {
		mail_box: mailbox.id, target_cursor: recovery.target_history_id, current_page: recovery.pages,
		current_token: recovery.page_token, next_token: next, items,
	});
	if (!step?.accepted) throw recoveryPending();
	return { ...step, items, cursor: recovery.target_history_id };
}
