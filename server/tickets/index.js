import { requireUser } from '../_auth.js';
import { config, db } from '../supabase-rest.js';
import { can } from '../../shared/access.js';
import { openTicketStatuses, ticketNumber, ticketPriorities, ticketStatuses, ticketType, ticketTypes } from '../../shared/ticket-types.js';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const teamId = /^[a-z][a-z0-9_-]{1,39}$/;
const person = (field) => `${field}:supportos_users!supportos_tickets_${field}_id_fkey(id,display_name,email)`;
const ticketSelect = ['id', 'number', 'type', 'team_id', 'status', 'priority', 'title', 'details', 'fields', 'player',
	'source_kind', 'source', 'resolution', 'created_at', 'updated_at', 'resolved_at', person('author'), person('assignee')].join(',');
const listSelect = ['id', 'number', 'type', 'team_id', 'status', 'priority', 'title', 'player', 'source_kind',
	'created_at', 'updated_at', person('author'), person('assignee')].join(',');
const postActions = new Set(['create', 'update', 'comment', 'team-add', 'team-remove']);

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

function sourceInput(kind, raw) {
	const input = raw && typeof raw === 'object' ? raw : {};
	if (kind === 'chat') {
		const conversationId = Number(input.conversationId);
		if (!Number.isSafeInteger(conversationId) || conversationId <= 0) throw fail('Не удалось определить чат.');
		return { conversationId, ...(typeof input.url === 'string' && input.url.startsWith('/') && input.url.length <= 300 ? { url: input.url } : {}) };
	}
	if (kind === 'mail') {
		if (!uuid.test(input.mailboxId ?? '') || !/^[a-z0-9_-]{1,1600}$/i.test(input.threadId ?? ''))
			throw fail('Не удалось определить письмо.');
		return { mailboxId: input.mailboxId, threadId: input.threadId, subject: text(input.subject ?? '', 300, 'Тема'), address: text(input.address ?? '', 254, 'Ящик') };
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
	const rows = await db(env, `supportos_ticket_team_members?select=team_id&user_id=eq.${user.id}`);
	return { admin, teams: new Set((rows ?? []).map((row) => row.team_id)) };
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

async function isTeamMember(env, team, userId) {
	const [row] = await db(env, `supportos_ticket_team_members?select=user_id&team_id=eq.${team}&user_id=eq.${userId}&limit=1`) ?? [];
	return Boolean(row);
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
			const teams = await db(env, 'supportos_ticket_teams?select=id,name&order=name');
			const queue = ctx.admin ? [] : [...ctx.teams];
			let waiting = 0;
			if (ctx.admin || queue.length) {
				const filter = ctx.admin ? '' : `&team_id=in.(${queue.join(',')})`;
				waiting = (await db(env, `supportos_tickets?select=id&status=eq.new${filter}&limit=200`) ?? []).length;
			}
			return send(200, {
				types: ticketTypes, statuses: ticketStatuses, priorities: ticketPriorities,
				teams: teams ?? [], myTeams: [...ctx.teams], admin: ctx.admin, waiting,
			});
		}

		if (action === 'list') {
			const scope = url.searchParams.get('scope') ?? 'team';
			const state = url.searchParams.get('state') ?? 'open';
			const params = new URLSearchParams({ select: listSelect, order: 'created_at.desc', limit: '100' });
			if (state === 'open') params.set('status', `in.(${openTicketStatuses.join(',')})`);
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
			const events = await db(env, `supportos_ticket_events?select=id,kind,body,data,created_at,actor:supportos_users!supportos_ticket_events_actor_id_fkey(id,display_name,email)&ticket_id=eq.${row.id}&order=id`);
			return send(200, {
				ticket, canWork: canWork(ctx, row),
				events: (events ?? []).map((event) => ({ id: event.id, kind: event.kind, body: event.body, data: event.data, createdAt: event.created_at, actor: name(event.actor) })),
			});
		}

		if (action === 'create') {
			const type = ticketType(body.type);
			if (!type) throw fail('Выберите тип тикета.');
			const sourceKind = ['chat', 'mail', 'manual'].includes(body.sourceKind) ? body.sourceKind : 'manual';
			const priority = Object.hasOwn(ticketPriorities, body.priority) ? body.priority : type.priority;
			const player = playerInput(body.player);
			if (!player.login && !player.email) throw fail('Укажите логин или email игрока.');
			const [row] = await db(env, `supportos_tickets?select=${ticketSelect}`, {
				type: type.id, team_id: type.team, priority,
				title: text(body.title, 200, 'Суть запроса', true), details: text(body.details, 8000, 'Подробности'),
				fields: fieldsInput(type, body.fields), player, source_kind: sourceKind, source: sourceInput(sourceKind, body.source),
				author_id: user.id,
			}, 'POST', { returnRows: true });
			await addEvent(env, row.id, user.id, 'created');
			return send(201, { ticket: shape(row) });
		}

		if (action === 'comment') {
			const row = await loadTicket(env, body.id);
			if (!canSee(ctx, user, row)) throw fail('Нет доступа к тикету.', 403);
			const comment = text(body.body, 4000, 'Комментарий', true);
			await addEvent(env, row.id, user.id, 'comment', comment);
			const patch = { updated_at: new Date().toISOString() };
			// An answer from the author brings a "need info" ticket back to the team.
			if (row.status === 'need_info' && !canWork(ctx, row)) patch.status = 'in_progress';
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
			const [saved] = await db(env, `supportos_tickets?select=${ticketSelect}&id=eq.${row.id}`, patch, 'PATCH', { returnRows: true });
			for (const { kind, data } of events) await addEvent(env, row.id, user.id, kind, '', data);
			if (comment) await addEvent(env, row.id, user.id, 'comment', comment);
			return send(200, { ticket: shape(saved) });
		}

		if (action === 'team') {
			const team = url.searchParams.get('team') ?? '';
			if (!teamId.test(team) || (!ctx.admin && !ctx.teams.has(team))) throw fail('Нет доступа к команде.', 403);
			const rows = await db(env, `supportos_ticket_team_members?select=user:supportos_users!supportos_ticket_team_members_user_id_fkey(id,display_name,email)&team_id=eq.${team}&order=created_at`);
			return send(200, { members: (rows ?? []).map(({ user: member }) => name(member)).filter(Boolean) });
		}

		if (action === 'team-add' || action === 'team-remove') {
			if (!ctx.admin) throw fail('Состав команд меняет администратор.', 403);
			const team = typeof body.team === 'string' && teamId.test(body.team) ? body.team : null;
			if (!team) throw fail('Выберите команду.');
			if (action === 'team-add') {
				const email = text(body.email, 254, 'Почта', true).toLowerCase();
				const [member] = await db(env, `supportos_users?select=id&email=eq.${encodeURIComponent(email)}&status=eq.active&limit=1`) ?? [];
				if (!member) throw fail('Активный сотрудник с такой почтой не найден.', 404);
				await db(env, 'supportos_ticket_team_members', { team_id: team, user_id: member.id, added_by: user.id })
					.catch((error) => { if (error.storageCode !== '23505') throw error; });
			} else {
				if (!uuid.test(body.userId ?? '')) throw fail('Выберите сотрудника.');
				await db(env, `supportos_ticket_team_members?team_id=eq.${team}&user_id=eq.${body.userId}`, undefined, 'DELETE');
			}
			return send(200, { ok: true });
		}

		return send(404, { error: 'Неизвестное действие.' });
	} catch (error) {
		if (error instanceof SyntaxError) return send(400, { error: 'Некорректный запрос.' });
		return send(error.status ?? 502, { error: error.status ? error.message : 'Сервис тикетов временно недоступен.', code: error.code });
	}
}
