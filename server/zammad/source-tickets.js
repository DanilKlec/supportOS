import { validAddress } from '../mail/google.js';
import { db } from '../supabase-rest.js';
import { loadSettings, zammad, zammadError } from './client.js';
import { syncTicket } from './sync.js';

const priorities = { low: 1, normal: 2, high: 3, urgent: 3 };

/** Create an escalation in the Zammad group linked to the receiving team. */
export async function createSourceTicket(env, draft) {
	const cfg = await loadSettings(env);
	if (!cfg.connected) throw zammadError('Zammad не подключён. Подключите его в админке.', 409, 'not-connected');

	const groups = await db(env, `supportos_zammad_groups?select=id&team_id=eq.${draft.team}&active=is.true&limit=2`);
	if (groups.length !== 1)
		throw zammadError('Для команды должна быть настроена одна активная группа Zammad.', 409, 'group-mapping');

	let ownerId;
	if (draft.assignee) {
		const [owner] = await db(env, `supportos_zammad_users?select=id&user_id=eq.${draft.assignee}&agent=is.true&active=is.true&limit=1`);
		if (!owner) throw zammadError('Исполнитель ещё не синхронизирован с Zammad.', 409, 'assignee-mapping');
		ownerId = owner.id;
	}

	const { player, source } = draft;
	if (player.email && !validAddress(player.email)) throw zammadError('Почта клиента указана неверно.');
	// Some chat contacts have a login only. The internal ticket still needs a Zammad customer.
	const customerId = player.email ? `guess:${player.email}` : (await zammad(cfg, 'users/me')).id;
	const appUrl = env.SUPPORTOS_APP_URL || 'https://support-os-psi.vercel.app';
	const sourceUrl = draft.sourceKind === 'chat'
		? new URL(`/inbox?${new URLSearchParams({ chatId: String(source.conversationId) })}`, appUrl).href
		: draft.sourceKind === 'mail'
			? new URL(`/mail?${new URLSearchParams({ mailboxId: source.mailboxId, threadId: source.threadId })}`, appUrl).href
			: null;
	const body = [
		`Тип: ${draft.type.name}`,
		player.name && `Имя клиента: ${player.name}`,
		player.login && `Логин: ${player.login}`,
		player.project && `Проект: ${player.project}`,
		player.language && `Язык: ${player.language}`,
		draft.author && `Создал в SupportOS: ${draft.author}`,
		source.subject && `Тема письма: ${source.subject}`,
		sourceUrl && `Источник в SupportOS: ${sourceUrl}`,
		...draft.type.fields.filter((field) => draft.fields[field.id]).map((field) => `${field.label}: ${draft.fields[field.id]}`),
		draft.details && `Подробности:\n${draft.details}`,
	].filter(Boolean).join('\n');

	// Use the integration account so agents can escalate to other teams' groups.
	const ticket = await zammad(cfg, 'tickets?expand=true', {
		method: 'POST',
		body: {
			title: draft.title,
			group_id: groups[0].id,
			customer_id: customerId,
			priority_id: priorities[draft.priority],
			...(ownerId ? { owner_id: ownerId } : {}),
			article: { subject: draft.title, body, type: 'note', internal: true, content_type: 'text/plain' },
		},
	});
	if (!Number.isSafeInteger(ticket?.id) || !ticket.number)
		throw zammadError('Ответ Zammad не подтвердил номер тикета. Проверьте очередь перед повторной отправкой.', 502, 'unconfirmed-create');

	// A mirror failure must not turn a successful remote creation into a retry.
	await syncTicket(env, cfg, ticket.id, { ticket }).catch((error) => {
		console.warn('zammad: could not copy created ticket', ticket.id, error?.code ?? error?.status ?? '');
	});
	return { id: String(ticket.id), number: String(ticket.number), title: draft.title, url: `${cfg.baseUrl}/#ticket/zoom/${ticket.id}` };
}
