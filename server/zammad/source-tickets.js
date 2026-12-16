import { createHash } from 'node:crypto';
import { validAddress } from '../mail/google.js';
import { db } from '../supabase-rest.js';
import { loadSettings, zammad, zammadError } from './client.js';
import { loadSourceFiles } from './source-files.js';
import { syncTicket } from './sync.js';

const priorities = { low: 1, normal: 2, high: 3, urgent: 3 };
const requestTable = 'supportos_zammad_source_requests';
const confirmedRejection = new Set(['token', 'forbidden', 'not-found', 'rejected']);

function unconfirmed(requestId) {
	return zammadError(`Zammad не подтвердил создание тикета. Проверьте очередь по идентификатору запроса ${requestId} перед созданием нового тикета.`, 409, 'unconfirmed-create');
}

async function reserveRequest(env, draft) {
	const { actorId, requestId, type, team, priority, assignee, title, details, fields, player, sourceKind, source } = draft;
	const fingerprint = createHash('sha256')
		.update(JSON.stringify([type.id, team, priority, assignee, title, details, fields, player, sourceKind, source]))
		.digest('hex');
	const path = `${requestTable}?actor_id=eq.${actorId}&request_id=eq.${requestId}`;
	try {
		await db(env, requestTable, { actor_id: actorId, request_id: requestId, fingerprint });
		return { path, result: null };
	} catch (error) {
		if (error.storageCode !== '23505') throw error;
		const [saved] = await db(env, `${path}&select=fingerprint,result`);
		if (!saved) throw zammadError('Создание тикета прервалось. Повторите запрос.', 409);
		if (saved.fingerprint !== fingerprint)
			throw zammadError('Содержимое заявки изменилось после отправки. Проверьте предыдущий запрос перед созданием нового тикета.', 409, 'create-request-changed');
		if (!saved.result) throw unconfirmed(requestId);
		return { path, result: saved.result };
	}
}

const quoteTime = new Intl.DateTimeFormat('ru-RU', {
	day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
});

/**
 * The player's messages in the ticket's first note, quoted line by line so
 * Zammad shows them as they are and SupportOS can show them as cards.
 */
export function quoteBlock(quotes, kind) {
	if (!Array.isArray(quotes) || !quotes.length) return '';
	const where = kind === 'mail' ? 'письмо' : 'чат';
	return ['Обращение игрока:', ...quotes.flatMap((quote) => [
		`— ${quote.from}${quote.at ? ` · ${quoteTime.format(new Date(quote.at))} UTC` : ''} (${where}):`,
		...quote.text.split('\n').map((line) => `> ${line}`),
	])].join('\n');
}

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
		draft.requestId && `Идентификатор запроса SupportOS: ${draft.requestId}`,
		source.subject && `Тема письма: ${source.subject}`,
		sourceUrl && `Источник в SupportOS: ${sourceUrl}`,
		...draft.type.fields.filter((field) => draft.fields[field.id]).map((field) => `${field.label}: ${draft.fields[field.id]}`),
		quoteBlock(source.quotes, draft.sourceKind),
		draft.details && `Подробности:\n${draft.details}`,
	].filter(Boolean).join('\n');

	const reservation = draft.requestId ? await reserveRequest(env, draft) : null;
	const files = reservation?.result || !source.files?.length
		? { attachments: [], missing: [] }
		: await loadSourceFiles(env, draft.sourceKind, source);
	const noteBody = files.missing.length ? `${body}\nНе удалось приложить файлы: ${files.missing.join(', ')}` : body;
	const withUrl = (result) => ({ ...result, url: `${cfg.baseUrl}/#ticket/zoom/${result.id}` });
	if (reservation?.result) return withUrl(reservation.result);
	let ticket;
	try {
		// The integration account can escalate to other teams' groups.
		ticket = await zammad(cfg, 'tickets?expand=true', {
			method: 'POST',
			body: {
				title: draft.title,
				group_id: groups[0].id,
				customer_id: customerId,
				priority_id: priorities[draft.priority],
				tags: `supportos-type-${draft.type.id}, supportos-source-${draft.sourceKind}`,
				...(ownerId ? { owner_id: ownerId } : {}),
				article: {
					subject: draft.title, body: noteBody, type: 'note', internal: true, content_type: 'text/plain',
					...(files.attachments.length ? { attachments: files.attachments } : {}),
				},
			},
		});
	} catch (error) {
		if (!reservation) throw error;
		// On transport failures Zammad may have committed before the response was lost.
		if (!confirmedRejection.has(error.code)) throw unconfirmed(draft.requestId);
		await db(env, reservation.path, undefined, 'DELETE');
		throw error;
	}
	if (!Number.isSafeInteger(ticket?.id) || !ticket.number)
		throw reservation ? unconfirmed(draft.requestId) : zammadError('Ответ Zammad не подтвердил номер тикета. Проверьте очередь перед повторной отправкой.', 502, 'unconfirmed-create');
	const result = { id: String(ticket.id), number: String(ticket.number), title: draft.title };
	if (reservation) {
		await db(env, reservation.path, { result }, 'PATCH').catch((error) => {
			console.warn('zammad: could not confirm the source request', ticket.id, error?.storageCode ?? '');
		});
	}

	// A mirror failure must not turn a successful remote creation into a retry.
	await syncTicket(env, cfg, ticket.id, { ticket }).catch((error) => {
		console.warn('zammad: could not copy created ticket', ticket.id, error?.code ?? error?.status ?? '');
	});
	return withUrl(result);
}
