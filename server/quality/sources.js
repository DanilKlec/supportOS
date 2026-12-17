import { db } from '../supabase-rest.js';
import { ticketMailThread } from '../mail/index.js';
import { config as chatwootConfig } from '../chatwoot/index.js';
import { api, listPayload } from '../chatwoot/client.js';

/**
 * Closed conversations to review: letters closed in SupportOS and chats resolved in
 * Chatwoot. Each comes with the staff member, a title and the messages as player/staff lines.
 */

const lookbackHours = 72;
const chatPages = 2;

/** Letters closed in the last three days that were answered by someone. */
export async function closedLetters(env, now = Date.now(), limit = 40) {
	const since = new Date(now - lookbackHours * 3_600_000).toISOString();
	const rows = await db(env, `supportos_mail_threads?select=mailbox_id,gmail_thread_id,case_number,subject,player_email,player_name,assignee_id,closed_by,first_reply_by,closed_at,reply_count&status=eq.closed&closed_at=gte.${since}&reply_count=gt.0&order=closed_at.desc&limit=${limit}`) ?? [];
	return rows.map((row) => ({
		source: 'mail',
		key: `mail:${row.mailbox_id}:${row.gmail_thread_id}`,
		agentId: row.assignee_id ?? row.closed_by ?? row.first_reply_by ?? null,
		agentEmail: null,
		title: row.subject || `#${row.case_number}`,
		player: row.player_name || row.player_email || '',
		closedAt: row.closed_at,
		load: async () => (await ticketMailThread(env, row.mailbox_id, row.gmail_thread_id)).map((message) => ({
			from: message.sent ? 'staff' : 'player',
			text: stripQuoted(message.text),
		})),
	}));
}

/** Old letters quoted under a reply ("On … wrote:", "> …") are not part of the answer. */
export function stripQuoted(text) {
	const lines = String(text ?? '').split('\n');
	const out = [];
	for (const line of lines) {
		if (/^\s*>/.test(line)) continue;
		if (/^\s*(On .+ wrote:|.+ написал\(а\):|-{2,}\s*Original Message|-{2,}\s*Пересылаемое сообщение)/i.test(line)) break;
		out.push(line);
	}
	return out.join('\n').trim();
}

/** Chats resolved in the last three days, with the person they were assigned to. */
export async function resolvedChats(env, now = Date.now(), { cfg = chatwootConfig(env), request = api } = {}) {
	if (!cfg) return [];
	const since = now / 1000 - lookbackHours * 3600;
	const prefix = `/accounts/${cfg.accountId}/conversations`;
	const found = [];
	for (let page = 1; page <= chatPages; page += 1) {
		const data = await request(cfg, `${prefix}?status=resolved&assignee_type=all&page=${page}`, { timeout: 10_000 });
		const rows = listPayload(data?.data ?? data) ?? [];
		for (const row of rows) {
			const at = Number(row.last_activity_at ?? row.timestamp ?? 0);
			if (!row.id || at < since) continue;
			const assignee = row.meta?.assignee;
			if (!assignee?.email) continue;
			found.push({
				source: 'chat',
				key: `chat:${row.id}`,
				agentId: null,
				agentEmail: String(assignee.email).toLowerCase(),
				title: String(row.messages?.[0]?.content ?? row.last_non_activity_message?.content ?? '').slice(0, 120) || `#${row.id}`,
				player: row.meta?.sender?.name ?? '',
				closedAt: new Date(at * 1000).toISOString(),
				load: async () => {
					const messages = await request(cfg, `${prefix}/${row.id}/messages`, { timeout: 10_000 });
					return chatLines(listPayload(messages) ?? []);
				},
			});
		}
		if (rows.length < 25) break;
	}
	return found;
}

/** Player and staff messages of a chat; private notes, bot answers and system lines are left out. */
export function chatLines(messages) {
	return [...messages]
		.sort((a, b) => Number(a.created_at ?? 0) - Number(b.created_at ?? 0))
		.filter((message) => !message.private && message.sender_type !== 'AgentBot' && (message.message_type === 0 || message.message_type === 1) && message.content)
		.map((message) => ({ from: message.message_type === 0 ? 'player' : 'staff', text: String(message.content) }));
}
