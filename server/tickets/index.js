import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { requireUser } from '../_auth.js';
import { config, db } from '../supabase-rest.js';
import { can } from '../../shared/access.js';
import { hasMailboxAccess } from '../mail/access.js';
import { ticketMailAttachment, ticketMailThread } from '../mail/index.js';
import { syncTeamToChat } from '../teams/index.js';
import { addTeamMember, isTeamMember, removeTeamMember, teamUserIds, userTeamIds } from '../teams/store.js';
import {
	openTicketStatuses, ticketNumber, ticketPriorities, ticketSla, ticketSlaDeadlines, ticketStatuses,
} from '../../shared/ticket-types.js';
import { findType, loadCatalog, saveMacro, saveType } from './catalog.js';
import { createSourceTicket } from '../zammad/source-tickets.js';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const teamId = /^[a-z][a-z0-9_-]{1,39}$/;
const person = (field) => `${field}:supportos_users!supportos_tickets_${field}_id_fkey(id,display_name,email)`;
const ticketSelect = ['id', 'number', 'type', 'team_id', 'status', 'priority', 'title', 'details', 'fields', 'player',
	'source_kind', 'source', 'resolution', 'created_at', 'updated_at', 'resolved_at', ...slaColumns(), person('author'), person('assignee')].join(',');
const listSelect = ['id', 'number', 'type', 'team_id', 'status', 'priority', 'title', 'player', 'source_kind',
	'created_at', 'updated_at', ...slaColumns(), person('author'), person('assignee')].join(',');
const postActions = new Set(['create', 'update', 'comment', 'attach', 'merge', 'delete', 'team-add', 'team-remove', 'catalog-type', 'catalog-macro']);
const attachmentSelect = 'id,name,mime,size,created_at,uploaded_by:supportos_users!supportos_ticket_attachments_uploaded_by_fkey(id,display_name,email)';

function slaColumns() {
	return ['first_response_at', 'response_due_at', 'resolve_due_at', 'sla_paused_at'];
}

// Files people attach to tickets: screenshots, statements, documents.
// Anything that a browser would run (HTML, SVG, scripts) is refused.
export const ATTACHMENT_LIMIT = 2.5 * 1024 * 1024;
const MAX_ATTACHMENTS = 20;
const attachmentTypes = {
	png: { mime: 'image/png', magic: [0x89, 0x50, 0x4e, 0x47], inline: true },
	jpg: { mime: 'image/jpeg', magic: [0xff, 0xd8, 0xff], inline: true },
	jpeg: { mime: 'image/jpeg', magic: [0xff, 0xd8, 0xff], inline: true },
	webp: { mime: 'image/webp', magic: [0x52, 0x49, 0x46, 0x46], inline: true },
	gif: { mime: 'image/gif', magic: [0x47, 0x49, 0x46, 0x38], inline: true },
	pdf: { mime: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46] },
	txt: { mime: 'text/plain', text: true },
	log: { mime: 'text/plain', text: true },
	csv: { mime: 'text/csv', text: true },
	xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: [0x50, 0x4b, 0x03, 0x04] },
	docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: [0x50, 0x4b, 0x03, 0x04] },
	zip: { mime: 'application/zip', magic: [0x50, 0x4b, 0x03, 0x04] },
};

/** Checks an uploaded file's name, size and first bytes; returns what to store. */
export function decodeAttachment(rawName, rawData) {
	if (typeof rawName !== 'string' || typeof rawData !== 'string') throw fail('Выберите файл.');
	// Keep the name readable but free of path parts and control characters.
	const name = rawName.normalize('NFC').replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim().slice(-200);
	const ext = /\.([a-z0-9]{2,5})$/i.exec(name)?.[1]?.toLowerCase();
	const type = ext ? attachmentTypes[ext] : null;
	if (!name || !type) throw fail('Этот тип файла нельзя прикрепить. Подойдут изображения, PDF, TXT, CSV, XLSX, DOCX и ZIP.');
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(rawData)) throw fail('Не удалось прочитать файл.');
	const bytes = Buffer.from(rawData, 'base64');
	if (!bytes.length) throw fail('Файл пустой.');
	if (bytes.length > ATTACHMENT_LIMIT) throw fail('Файл больше 2,5 МБ. Сожмите его или загрузите в облако и вставьте ссылку.', 413);
	if (type.magic && !type.magic.every((byte, i) => bytes[i] === byte)) throw fail('Содержимое файла не совпадает с его расширением.');
	if (ext === 'webp' && bytes.subarray(8, 12).toString('latin1') !== 'WEBP') throw fail('Содержимое файла не совпадает с его расширением.');
	if (type.text && bytes.subarray(0, 4096).includes(0)) throw fail('Содержимое файла не совпадает с его расширением.');
	return { name, bytes, mime: type.mime, inline: Boolean(type.inline) };
}

function bucket(env) {
	return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
		.storage.from('ticket-attachments');
}

const iso = (ms) => new Date(ms).toISOString();

/**
 * PostgREST filters for a search box: a ticket number ("T-12" or "12") or
 * words found in the title, details, player login or email.
 */
export function searchFilter(raw) {
	if (typeof raw !== 'string') return null;
	const query = raw.trim().slice(0, 100);
	if (!query) return null;
	const number = /^(?:t-?)?(\d{1,12})$/i.exec(query)?.[1];
	if (number) return { number: `eq.${number}` };
	// Characters that carry meaning in PostgREST filters or LIKE patterns become spaces.
	const words = query.replace(/[,()"\\*%_:.]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 5);
	if (!words.length) return null;
	// Every word must match one of the fields.
	const fields = ['title', 'details', 'player->>login', 'player->>email', 'player->>name'];
	return { and: `(${words.map((word) => `or(${fields.map((field) => `${field}.ilike.*${word}*`).join(',')})`).join(',')})` };
}

/** Numbers for one team over the period: workload, SLA hits and reaction time. */
export function teamReport(rows, now = Date.now()) {
	const open = rows.filter((row) => openTicketStatuses.includes(row.status));
	const late = (row) => !row.sla_paused_at && (Date.parse(row.resolve_due_at) < now || (!row.first_response_at && Date.parse(row.response_due_at) < now));
	const finished = rows.filter((row) => row.resolved_at && row.resolve_due_at);
	const reacted = rows.filter((row) => row.first_response_at && row.response_due_at);
	const minutes = reacted.map((row) => (Date.parse(row.first_response_at) - Date.parse(row.created_at)) / 60_000).sort((a, b) => a - b);
	const share = (part, all) => (all ? Math.round((part / all) * 100) : null);
	return {
		created: rows.length,
		open: open.length,
		overdue: open.filter(late).length,
		resolved: finished.length,
		resolvedOnTime: share(finished.filter((row) => Date.parse(row.resolved_at) <= Date.parse(row.resolve_due_at)).length, finished.length),
		reactionOnTime: share(reacted.filter((row) => Date.parse(row.first_response_at) <= Date.parse(row.response_due_at)).length, reacted.length),
		medianReactionMinutes: minutes.length ? Math.round(minutes[Math.floor((minutes.length - 1) / 2)]) : null,
	};
}

/**
 * Moves the SLA clocks for a change made at `now`: the team's first action
 * stops the reaction clock, "need_info" pauses the resolution clock, and a new
 * priority recounts both deadlines from creation, keeping time already paused.
 */
export function applySla(row, patch, byTeam, now = Date.now()) {
	if (byTeam && !row.first_response_at) patch.first_response_at = iso(now);
	let resolveDue = row.resolve_due_at;
	const to = patch.status ?? row.status;
	if (row.sla_paused_at && to !== 'need_info') {
		if (resolveDue) resolveDue = iso(Date.parse(resolveDue) + Math.max(0, now - Date.parse(row.sla_paused_at)));
		patch.sla_paused_at = null;
		if (resolveDue) patch.resolve_due_at = resolveDue;
	} else if (!row.sla_paused_at && to === 'need_info') patch.sla_paused_at = iso(now);
	if (patch.priority && patch.priority !== row.priority) {
		const before = ticketSla[row.priority] ?? ticketSla.normal;
		const pausedMs = resolveDue ? Math.max(0, Date.parse(resolveDue) - Date.parse(row.created_at) - before.resolve * 60_000) : 0;
		const next = ticketSlaDeadlines(patch.priority, row.created_at, pausedMs);
		patch.response_due_at = next.responseDueAt;
		patch.resolve_due_at = next.resolveDueAt;
	}
	return patch;
}

const fail = (message, status = 400, code) => Object.assign(new Error(message), { status, code });
const name = (user) => user ? { id: user.id, name: (user.display_name?.trim() || user.email?.trim() || 'Сотрудник').slice(0, 120) } : null;

function text(value, max, label, required = false) {
	if (value == null || value === '') {
		if (required) throw fail(`Заполните поле «${label}».`);
		return '';
	}
	if (typeof value !== 'string' || /\u0000/.test(value)) throw fail(`Некорректное поле «${label}».`);
	const trimmed = value.trim();
	if (required && !trimmed) throw fail(`Заполните поле «${label}».`);
	if (trimmed.length > max) throw fail(`Поле «${label}» длиннее ${max} символов.`);
	return trimmed;
}

function shape(row) {
	return {
		id: row.id, number: row.number, type: row.type, teamId: row.team_id, status: row.status, priority: row.priority,
		title: row.title, details: row.details ?? '', fields: row.fields ?? {}, player: row.player ?? {},
		sourceKind: row.source_kind, source: row.source ?? {}, resolution: row.resolution ?? '',
		author: name(row.author), assignee: name(row.assignee),
		createdAt: row.created_at, updatedAt: row.updated_at, resolvedAt: row.resolved_at ?? null,
		firstResponseAt: row.first_response_at ?? null, responseDueAt: row.response_due_at ?? null,
		resolveDueAt: row.resolve_due_at ?? null, slaPausedAt: row.sla_paused_at ?? null,
	};
}

function playerInput(raw) {
	const input = raw && typeof raw === 'object' ? raw : {};
	const player = {};
	for (const [key, label] of [['login', 'Логин'], ['email', 'Email'], ['name', 'Имя'], ['project', 'Проект'], ['language', 'Язык']]) {
		const value = text(input[key] == null ? '' : String(input[key]), 200, label);
		if (value) player[key] = key === 'email' ? value.toLowerCase() : value;
	}
	return player;
}

/** The player's own messages attached to the ticket, so the team reads them without opening the chat or letter. */
export function quotesInput(raw) {
	if (raw == null) return [];
	if (!Array.isArray(raw) || raw.length > 10) throw fail('Приложите до 10 сообщений.');
	return raw.map((item) => {
		const quote = item && typeof item === 'object' ? item : {};
		const at = typeof quote.at === 'string' && !Number.isNaN(Date.parse(quote.at)) ? new Date(quote.at).toISOString() : null;
		const body = text(quote.text ?? '', 4000, 'Сообщение', true).replaceAll('\r', '');
		return { from: text(quote.from ?? '', 200, 'Автор сообщения') || 'Игрок', at, text: body };
	});
}

/** Files of the attached messages: chat files by their link, letter files by their ids. */
export function filesInput(kind, raw) {
	if (raw == null) return [];
	if (!Array.isArray(raw) || raw.length > 5) throw fail('Приложите до 5 файлов.');
	return raw.map((item) => {
		const file = item && typeof item === 'object' ? item : {};
		const name = text(file.name ?? '', 200, 'Имя файла') || 'file';
		if (kind === 'chat') {
			if (typeof file.url !== 'string' || file.url.length > 2000 || !URL.canParse(file.url) || !/^https?:$/.test(new URL(file.url).protocol))
				throw fail('Файл из чата указан неверно.');
			return { name, url: file.url };
		}
		if (!/^[a-z0-9_-]{1,100}$/i.test(file.messageId ?? '') || typeof file.fileId !== 'string' || !file.fileId || file.fileId.length > 1000)
			throw fail('Файл из письма указан неверно.');
		return { name, messageId: file.messageId, fileId: file.fileId };
	});
}

function sourceInput(kind, raw) {
	const input = raw && typeof raw === 'object' ? raw : {};
	if (kind === 'chat') {
		const conversationId = Number(input.conversationId);
		if (!Number.isSafeInteger(conversationId) || conversationId <= 0) throw fail('Не удалось определить чат.');
		const quotes = quotesInput(input.quotes);
		const files = filesInput('chat', input.files);
		return {
			...(files.length ? { files } : {}),
			conversationId, ...(typeof input.url === 'string' && input.url.startsWith('/') && input.url.length <= 300 ? { url: input.url } : {}),
			...(quotes.length ? { quotes } : {}),
		};
	}
	if (kind === 'mail') {
		if (!uuid.test(input.mailboxId ?? '') || !/^[a-z0-9_-]{1,1600}$/i.test(input.threadId ?? ''))
			throw fail('Не удалось определить письмо.');
		const quotes = quotesInput(input.quotes);
		const files = filesInput('mail', input.files);
		return {
			...(files.length ? { files } : {}),
			mailboxId: input.mailboxId, threadId: input.threadId, subject: text(input.subject ?? '', 300, 'Тема'), address: text(input.address ?? '', 254, 'Ящик'),
			...(quotes.length ? { quotes } : {}),
		};
	}
	return {};
}

function fieldsInput(type, raw) {
	const input = raw && typeof raw === 'object' ? raw : {};
	const fields = {};
	for (const field of type.fields) {
		const value = text(input[field.id] == null ? '' : String(input[field.id]), 500, field.label, field.required);
		if (field.kind === 'select' && value && !field.options.includes(value)) throw fail(`Выберите значение поля «${field.label}» из списка.`);
		if (value) fields[field.id] = value;
	}
	return fields;
}

async function context(env, user) {
	const admin = can(user.access, 'tickets.manage');
	return { admin, canDelete: can(user.access, 'tickets.delete'), teams: new Set(await userTeamIds(env, user.id)) };
}

const canWork = (ctx, ticket) => ctx.admin || ctx.teams.has(ticket.team_id);
const canSee = (ctx, user, ticket) => canWork(ctx, ticket) || ticket.author?.id === user.id || ticket.assignee?.id === user.id;

async function loadTicket(env, id) {
	if (!uuid.test(id ?? '')) throw fail('Некорректный тикет.');
	const [row] = await db(env, `supportos_tickets?select=${ticketSelect}&id=eq.${id}&limit=1`) ?? [];
	if (!row) throw fail('Тикет не найден.', 404);
	return row;
}

async function addEvent(env, ticketId, actor, kind, body = '', data = {}) {
	await db(env, 'supportos_ticket_events', { ticket_id: ticketId, actor_id: actor, kind, body, data });
}

export default async function handler(req, res) {
	res.setHeader('Cache-Control', 'private, no-store');
	res.setHeader('Content-Type', 'application/json; charset=utf-8');
	res.setHeader('X-Content-Type-Options', 'nosniff');
	const send = (status, data) => { res.statusCode = status; return res.end(JSON.stringify(data)); };
	try {
		const url = new URL(req.url ?? '/', 'http://localhost');
		const action = url.searchParams.get('action') ?? 'meta';
		if (req.method !== (postActions.has(action) ? 'POST' : 'GET')) return send(405, { error: 'Метод не поддерживается.' });
		const user = await requireUser(req, { permission: 'tickets.use' });
		const env = config();
		const ctx = await context(env, user);
		const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body ?? {});

		if (action === 'meta') {
			const [teams, catalog] = await Promise.all([db(env, 'supportos_teams?select=id,name&order=name'), loadCatalog(env)]);
			const queue = ctx.admin ? [] : [...ctx.teams];
			let waiting = 0;
			let overdue = 0;
			if (ctx.admin || queue.length) {
				const filter = ctx.admin ? '' : `&team_id=in.(${queue.join(',')})`;
				const now = new Date().toISOString();
				const late = new URLSearchParams({
					select: 'id', status: `in.(${openTicketStatuses.join(',')})`, sla_paused_at: 'is.null', limit: '200',
					or: `(resolve_due_at.lt.${now},and(first_response_at.is.null,response_due_at.lt.${now}))`,
				});
				[waiting, overdue] = await Promise.all([
					db(env, `supportos_tickets?select=id&status=eq.new${filter}&limit=200`),
					db(env, `supportos_tickets?${late}${filter}`),
				]).then((lists) => lists.map((rows) => (rows ?? []).length));
			}
			return send(200, {
				types: catalog.types, macros: catalog.macros, catalogStored: catalog.stored, statuses: ticketStatuses, priorities: ticketPriorities, sla: ticketSla,
				teams: teams ?? [], myTeams: [...ctx.teams], admin: ctx.admin, waiting, overdue,
			});
		}

		if (action === 'list') {
			const scope = url.searchParams.get('scope') ?? 'team';
			const state = url.searchParams.get('state') ?? 'open';
			const params = new URLSearchParams({ select: listSelect, order: 'created_at.desc', limit: '100' });
			// Open tickets come nearest deadline first, so the limit never hides an overdue one.
			if (state === 'open') {
				params.set('status', `in.(${openTicketStatuses.join(',')})`);
				params.set('order', 'resolve_due_at.asc.nullslast,created_at.desc');
			}
			else if (state === 'done') params.set('status', `not.in.(${openTicketStatuses.join(',')})`);
			else if (state !== 'all') throw fail('Неизвестный фильтр.');
			if (scope === 'mine') params.set('author_id', `eq.${user.id}`);
			else if (scope === 'assigned') params.set('assignee_id', `eq.${user.id}`);
			else if (scope === 'team') {
				const team = url.searchParams.get('team');
				if (team) {
					if (!teamId.test(team) || (!ctx.admin && !ctx.teams.has(team))) throw fail('Нет доступа к очереди команды.', 403);
					params.set('team_id', `eq.${team}`);
				} else if (!ctx.admin) {
					if (!ctx.teams.size) return send(200, { tickets: [] });
					params.set('team_id', `in.(${[...ctx.teams].join(',')})`);
				}
			} else throw fail('Неизвестный список.');
			const search = searchFilter(url.searchParams.get('q'));
			if (search) for (const [key, value] of Object.entries(search)) params.set(key, value);
			const rows = await db(env, `supportos_tickets?${params}`);
			return send(200, { tickets: (rows ?? []).map(shape) });
		}

		if (action === 'feed') {
			// Ticket events meant for this person, after the last event id the client saw.
			const after = url.searchParams.get('after');
			if (after == null || after === '') {
				const [last] = await db(env, 'supportos_ticket_events?select=id&order=id.desc&limit=1') ?? [];
				return send(200, { cursor: last?.id ?? 0, events: [] });
			}
			const cursor = Number(after);
			if (!Number.isSafeInteger(cursor) || cursor < 0) throw fail('Некорректный курсор.');
			const mine = [`author_id.eq.${user.id}`, `assignee_id.eq.${user.id}`, ...(ctx.teams.size ? [`team_id.in.(${[...ctx.teams].join(',')})`] : [])];
			const params = new URLSearchParams({
				select: 'id,kind,data,created_at,actor:supportos_users!supportos_ticket_events_actor_id_fkey(id,display_name,email),ticket:supportos_tickets!inner(id,number,title,team_id,author_id,assignee_id)',
				// A long absence brings back the last three days, not the whole history.
				id: `gt.${cursor}`, created_at: `gt.${new Date(Date.now() - 3 * 86_400_000).toISOString()}`, actor_id: `neq.${user.id}`, 'ticket.or': `(${mine.join(',')})`, order: 'id', limit: '50',
			});
			const rows = await db(env, `supportos_ticket_events?${params}`) ?? [];
			const events = [];
			for (const row of rows) {
				const ticket = row.ticket;
				const involved = ticket.author_id === user.id || ticket.assignee_id === user.id;
				const number = ticketNumber(ticket.number);
				const who = name(row.actor)?.name ?? 'Сотрудник';
				let title = '';
				if (row.kind === 'created' && ctx.teams.has(ticket.team_id)) title = `Новый тикет ${number} в очереди команды`;
				else if (row.kind === 'comment' && involved) title = `${who} ответил(а) в тикете ${number}`;
				else if (row.kind === 'attachment' && involved) title = `${who} прикрепил(а) файл в тикете ${number}`;
				else if (row.kind === 'status' && involved) title = `Тикет ${number}: ${ticketStatuses[row.data?.to] ?? 'статус изменён'}`;
				else if (row.kind === 'assignee' && row.data?.to === user.id) title = `Вам назначен тикет ${number}`;
				if (title) events.push({ id: row.id, ticketId: ticket.id, title, detail: ticket.title, createdAt: row.created_at });
			}
			return send(200, { cursor: rows.at(-1)?.id ?? cursor, events, more: rows.length === 50 });
		}

		if (action === 'player') {
			// Open tickets for the same player, so the agent adds to one instead of opening a duplicate.
			const login = text(url.searchParams.get('login') ?? '', 200, 'Логин');
			const email = text(url.searchParams.get('email') ?? '', 200, 'Email').toLowerCase();
			if (!login && !email) return send(200, { tickets: [] });
			const quote = (value) => `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
			const or = [login && `player->>login.eq.${quote(login)}`, email && `player->>email.eq.${quote(email)}`].filter(Boolean).join(',');
			const params = new URLSearchParams({
				select: 'id,number,type,team_id,status,title,created_at,author_id,assignee_id', status: `in.(${openTicketStatuses.join(',')})`,
				or: `(${or})`, order: 'created_at.desc', limit: '20',
			});
			const rows = await db(env, `supportos_tickets?${params}`);
			// The agent learns that a ticket exists; its title stays with the people who may open it.
			const visible = (row) => canWork(ctx, row) || row.author_id === user.id || row.assignee_id === user.id;
			return send(200, { tickets: (rows ?? []).map((row) => ({
				id: row.id, number: row.number, type: row.type, teamId: row.team_id, status: row.status,
				title: visible(row) ? row.title : null, createdAt: row.created_at,
			})) });
		}

		if (action === 'get') {
			const row = await loadTicket(env, url.searchParams.get('id'));
			const ticket = shape(row);
			if (!canSee(ctx, user, row)) throw fail('Нет доступа к тикету.', 403);
			const [events, attachments] = await Promise.all([
				db(env, `supportos_ticket_events?select=id,kind,body,data,created_at,actor:supportos_users!supportos_ticket_events_actor_id_fkey(id,display_name,email)&ticket_id=eq.${row.id}&order=id`),
				db(env, `supportos_ticket_attachments?select=${attachmentSelect}&ticket_id=eq.${row.id}&order=created_at`),
			]);
			return send(200, {
				ticket, canWork: canWork(ctx, row), canDelete: ctx.canDelete,
				events: (events ?? []).map((event) => ({ id: event.id, kind: event.kind, body: event.body, data: event.data, createdAt: event.created_at, actor: name(event.actor) })),
				attachments: (attachments ?? []).map((file) => ({
					id: file.id, name: file.name, mime: file.mime, size: file.size, createdAt: file.created_at, uploadedBy: name(file.uploaded_by),
				})),
			});
		}

		if (action === 'create') {
			if (body.requestId != null && (typeof body.requestId !== 'string' || !uuid.test(body.requestId)))
				throw fail('Некорректный идентификатор запроса.');
			const type = findType(await loadCatalog(env), body.type);
			if (!type || type.archived) throw fail('Выберите тип тикета.');
			const sourceKind = ['chat', 'mail', 'manual'].includes(body.sourceKind) ? body.sourceKind : 'manual';
			const priority = Object.hasOwn(ticketPriorities, body.priority) ? body.priority : type.priority;
			const player = playerInput(body.player);
			if (sourceKind !== 'chat' && !player.login && !player.email) throw fail('Укажите логин или email игрока.');
			const source = sourceInput(sourceKind, body.source);
			// The ticket lets its team read the letter, so only someone who sees the mailbox may link one.
			if (sourceKind === 'mail' && !can(user.access, 'mail.manage') && !await hasMailboxAccess(env, source.mailboxId, user.id))
				throw fail('К этому ящику нет доступа.', 403);
			// The type suggests the team; the author may send the ticket to another one.
			let team = type.team;
			if (body.team != null && body.team !== '' && body.team !== type.team) {
				if (typeof body.team !== 'string' || !teamId.test(body.team)) throw fail('Выберите команду.');
				const [known] = await db(env, `supportos_teams?select=id&id=eq.${body.team}&limit=1`) ?? [];
				if (!known) throw fail('Выберите команду.');
				team = body.team;
			}
			// The author may hand the ticket straight to one person on the receiving team.
			let assignee = null;
			if (body.assignee != null && body.assignee !== '') {
				if (typeof body.assignee !== 'string' || !uuid.test(body.assignee)) throw fail('Выберите сотрудника.');
				if (!await isTeamMember(env, team, body.assignee)) throw fail('Сотрудник не состоит в команде.', 409);
				assignee = body.assignee;
			}
			const ticket = await createSourceTicket(env, {
				actorId: user.id, requestId: body.requestId?.toLowerCase(),
				type, team, priority, assignee,
				title: text(body.title, 200, 'Суть запроса', true), details: text(body.details, 8000, 'Подробности'),
				fields: fieldsInput(type, body.fields), player, sourceKind, source,
				author: user.access?.display_name || user.email,
			});
			return send(201, { ticket });
		}

		if (action === 'comment') {
			const row = await loadTicket(env, body.id);
			if (!canSee(ctx, user, row)) throw fail('Нет доступа к тикету.', 403);
			const comment = text(body.body, 4000, 'Комментарий', true);
			await addEvent(env, row.id, user.id, 'comment', comment);
			const patch = { updated_at: new Date().toISOString() };
			// An answer from the author brings a "need info" ticket back to the team.
			if (row.status === 'need_info' && !canWork(ctx, row)) patch.status = 'in_progress';
			applySla(row, patch, canWork(ctx, row));
			await db(env, `supportos_tickets?id=eq.${row.id}`, patch, 'PATCH');
			if (patch.status) await addEvent(env, row.id, user.id, 'status', '', { from: row.status, to: patch.status });
			return send(200, { ok: true });
		}

		if (action === 'update') {
			const row = await loadTicket(env, body.id);
			if (!canWork(ctx, row)) throw fail('Менять тикет может команда-исполнитель.', 403);
			const patch = {};
			const events = [];
			if (body.status != null) {
				if (!Object.hasOwn(ticketStatuses, body.status)) throw fail('Выберите статус из списка.');
				if (body.status !== row.status) {
					patch.status = body.status;
					patch.resolved_at = ['resolved', 'rejected', 'closed'].includes(body.status) ? new Date().toISOString() : null;
					events.push({ kind: 'status', data: { from: row.status, to: body.status } });
				}
			}
			if (body.priority != null) {
				if (!Object.hasOwn(ticketPriorities, body.priority)) throw fail('Выберите приоритет из списка.');
				if (body.priority !== row.priority) {
					patch.priority = body.priority;
					events.push({ kind: 'priority', data: { from: row.priority, to: body.priority } });
				}
			}
			if (Object.hasOwn(body, 'assignee')) {
				let next = body.assignee === 'me' ? user.id : body.assignee;
				if (next !== null) {
					if (typeof next !== 'string' || !uuid.test(next)) throw fail('Выберите сотрудника.');
					if (next !== user.id && !await isTeamMember(env, row.team_id, next)) throw fail('Сотрудник не состоит в команде.', 409);
				} else next = null;
				if (next !== (row.assignee?.id ?? null)) {
					patch.assignee_id = next;
					events.push({ kind: 'assignee', data: { from: row.assignee?.id ?? null, to: next } });
					if (next && row.status === 'new' && !patch.status) {
						patch.status = 'in_progress';
						events.push({ kind: 'status', data: { from: 'new', to: 'in_progress' } });
					}
				}
			}
			if (body.resolution != null) patch.resolution = text(body.resolution, 4000, 'Итог');
			const comment = body.comment ? text(body.comment, 4000, 'Комментарий') : '';
			if (!Object.keys(patch).length && !comment) return send(200, { ticket: shape(row) });
			patch.updated_at = new Date().toISOString();
			applySla(row, patch, true);
			const [saved] = await db(env, `supportos_tickets?select=${ticketSelect}&id=eq.${row.id}`, patch, 'PATCH', { returnRows: true });
			for (const { kind, data } of events) await addEvent(env, row.id, user.id, kind, '', data);
			if (comment) await addEvent(env, row.id, user.id, 'comment', comment);
			return send(200, { ticket: shape(saved) });
		}

		if (action === 'attach') {
			const row = await loadTicket(env, body.id);
			if (!canSee(ctx, user, row)) throw fail('Нет доступа к тикету.', 403);
			const file = decodeAttachment(body.name, body.data);
			const existing = await db(env, `supportos_ticket_attachments?select=id&ticket_id=eq.${row.id}&limit=${MAX_ATTACHMENTS}`) ?? [];
			if (existing.length >= MAX_ATTACHMENTS) throw fail(`К тикету можно прикрепить не больше ${MAX_ATTACHMENTS} файлов.`, 409);
			const id = randomUUID();
			const path = `${row.id}/${id}`;
			const { error } = await bucket(env).upload(path, file.bytes, { contentType: file.mime, upsert: false });
			if (error) throw fail('Не удалось загрузить файл. Повторите попытку.', 502);
			try {
				await db(env, 'supportos_ticket_attachments', { id, ticket_id: row.id, name: file.name, mime: file.mime, size: file.bytes.length, path, uploaded_by: user.id });
			} catch (failure) {
				await bucket(env).remove([path]).catch(() => {});
				throw failure;
			}
			await addEvent(env, row.id, user.id, 'attachment', file.name, { attachmentId: id, size: file.bytes.length });
			const patch = applySla(row, { updated_at: new Date().toISOString() }, canWork(ctx, row));
			await db(env, `supportos_tickets?id=eq.${row.id}`, patch, 'PATCH');
			return send(201, { attachment: { id, name: file.name, mime: file.mime, size: file.bytes.length, createdAt: new Date().toISOString(), uploadedBy: name({ id: user.id, display_name: user.access?.display_name, email: user.email }) } });
		}

		if (action === 'attachment') {
			const id = url.searchParams.get('id') ?? '';
			if (!uuid.test(id)) throw fail('Некорректный файл.');
			const [file] = await db(env, `supportos_ticket_attachments?select=id,ticket_id,name,mime,path&id=eq.${id}&limit=1`) ?? [];
			if (!file) throw fail('Файл не найден.', 404);
			const row = await loadTicket(env, file.ticket_id);
			if (!canSee(ctx, user, row)) throw fail('Нет доступа к тикету.', 403);
			// Pictures open in the browser; every other file downloads under its own name.
			const inline = file.mime.startsWith('image/') && url.searchParams.get('download') !== '1';
			const { data, error } = await bucket(env).createSignedUrl(file.path, 120, inline ? undefined : { download: file.name });
			if (error || !data?.signedUrl) throw fail('Не удалось открыть файл. Повторите попытку.', 502);
			return send(200, { url: data.signedUrl });
		}

		if (action === 'mail' || action === 'mail-attachment') {
			// The letter behind the ticket, for everyone who may see the ticket, mailbox access or not.
			const row = await loadTicket(env, url.searchParams.get('id'));
			if (!canSee(ctx, user, row)) throw fail('Нет доступа к тикету.', 403);
			const { mailboxId, threadId } = row.source ?? {};
			if (row.source_kind !== 'mail' || !mailboxId || !threadId) throw fail('Тикет создан не из письма.', 404);
			if (action === 'mail') return send(200, { messages: await ticketMailThread(env, mailboxId, threadId) });
			return send(200, await ticketMailAttachment(env, mailboxId, threadId, url.searchParams.get('message'), url.searchParams.get('file') ?? ''));
		}

		if (action === 'merge') {
			// A duplicate is closed and points to the ticket that carries on.
			const row = await loadTicket(env, body.id);
			if (!canWork(ctx, row)) throw fail('Менять тикет может команда-исполнитель.', 403);
			const number = Number(String(body.into ?? '').replace(/^t-?/i, ''));
			if (!Number.isSafeInteger(number) || number <= 0) throw fail('Укажите номер тикета, например T-12.');
			const [target] = await db(env, `supportos_tickets?select=${ticketSelect}&number=eq.${number}&limit=1`) ?? [];
			if (!target) throw fail('Тикет не найден.', 404);
			if (target.id === row.id) throw fail('Нельзя объединить тикет с самим собой.');
			if (!canSee(ctx, user, target)) throw fail('Нет доступа к тикету.', 403);
			if (!openTicketStatuses.includes(row.status)) throw fail('Тикет уже завершён.', 409);
			const at = new Date().toISOString();
			const patch = applySla(row, { status: 'closed', resolved_at: at, updated_at: at, resolution: `Дубликат ${ticketNumber(target.number)}` }, true);
			const [saved] = await db(env, `supportos_tickets?select=${ticketSelect}&id=eq.${row.id}`, patch, 'PATCH', { returnRows: true });
			await addEvent(env, row.id, user.id, 'status', '', { from: row.status, to: 'closed' });
			await addEvent(env, row.id, user.id, 'comment', `Объединён с ${ticketNumber(target.number)}`, { mergedInto: target.id });
			await addEvent(env, target.id, user.id, 'comment',
				`Присоединён дубликат ${ticketNumber(row.number)}: ${row.title}${row.details ? `\n\n${row.details}` : ''}`.slice(0, 4000), { mergedFrom: row.id });
			await db(env, `supportos_tickets?id=eq.${target.id}`, { updated_at: at }, 'PATCH');
			return send(200, { ticket: shape(saved), into: { id: target.id, number: target.number } });
		}

		if (action === 'delete') {
			// Gone for good: the ticket, its history and its files. Only roles with
			// "tickets.delete" (admin, creator); the database checks the permission again.
			if (!ctx.canDelete) throw fail('Удалять тикеты может администратор.', 403);
			if (!uuid.test(body.id ?? '')) throw fail('Некорректный тикет.');
			const removed = await db(env, 'rpc/supportos_delete_ticket', { p_actor: user.id, p_ticket: body.id });
			if (!removed) throw fail('Тикет не найден.', 404);
			// Files go after the rows: a file left behind is only storage, a row without its file would break the ticket.
			const paths = Array.isArray(removed.paths) ? removed.paths.filter((path) => typeof path === 'string') : [];
			if (paths.length) await bucket(env).remove(paths).catch(() => {});
			return send(200, { ok: true, number: removed.number });
		}

		if (action === 'report') {
			// Team leads and admins see how their queues keep up over the last 30 days.
			const queue = ctx.admin ? null : [...ctx.teams];
			if (queue && !queue.length) throw fail('Отчёт доступен командам-исполнителям.', 403);
			const days = Math.min(90, Math.max(1, Number(url.searchParams.get('days')) || 30));
			const since = new Date(Date.now() - days * 86_400_000).toISOString();
			const params = new URLSearchParams({
				select: 'team_id,status,created_at,first_response_at,response_due_at,resolve_due_at,resolved_at,sla_paused_at',
				created_at: `gte.${since}`, order: 'created_at.desc', limit: '5000',
			});
			if (queue) params.set('team_id', `in.(${queue.join(',')})`);
			const [rows, teams] = await Promise.all([
				db(env, `supportos_tickets?${params}`),
				db(env, 'supportos_teams?select=id,name&order=name'),
			]);
			const visible = (teams ?? []).filter((team) => !queue || queue.includes(team.id));
			return send(200, {
				days, total: teamReport(rows ?? []),
				teams: visible.map((team) => ({ id: team.id, name: team.name, ...teamReport((rows ?? []).filter((row) => row.team_id === team.id)) })),
			});
		}

		if (action === 'catalog-type' || action === 'catalog-macro') {
			// Ticket types, their list fields and macros are edited by those who manage tickets.
			if (!ctx.admin) throw fail('Справочник тикетов меняют только те, кто управляет тикетами.', 403);
			if (action === 'catalog-type') return send(200, { type: await saveType(env, user.id, body) });
			return send(200, { macro: await saveMacro(env, user.id, body) });
		}

		if (action === 'team') {
			// Anyone who creates tickets may see who is on a team, to hand a ticket to one person.
			const team = url.searchParams.get('team') ?? '';
			if (!teamId.test(team)) throw fail('Выберите команду.');
			const ids = await teamUserIds(env, team);
			const rows = ids.length ? await db(env, `supportos_users?select=id,display_name,email&status=eq.active&id=in.(${ids.join(',')})`) : [];
			const members = (rows ?? []).map(name).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
			return send(200, { members });
		}

		if (action === 'team-add' || action === 'team-remove') {
			if (!ctx.admin) throw fail('Состав команд меняет администратор.', 403);
			const team = typeof body.team === 'string' && teamId.test(body.team) ? body.team : null;
			if (!team) throw fail('Выберите команду.');
			if (action === 'team-add') {
				const email = text(body.email, 254, 'Почта', true).toLowerCase();
				const [member] = await db(env, `supportos_users?select=id&email=eq.${encodeURIComponent(email)}&status=eq.active&limit=1`) ?? [];
				if (!member) throw fail('Активный сотрудник с такой почтой не найден.', 404);
				await addTeamMember(env, user.id, team, member.id);
			} else {
				if (!uuid.test(body.userId ?? '')) throw fail('Выберите сотрудника.');
				await removeTeamMember(env, team, body.userId);
			}
			// Tickets, chats and mail share the team: its chat team follows the change.
			await syncTeamToChat(env, team);
			return send(200, { ok: true });
		}

		return send(404, { error: 'Неизвестное действие.' });
	} catch (error) {
		if (error instanceof SyntaxError) return send(400, { error: 'Некорректный запрос.' });
		return send(error.status ?? 502, { error: error.status ? error.message : 'Сервис тикетов временно недоступен.', code: error.code });
	}
}
