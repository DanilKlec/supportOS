import { randomBytes } from 'node:crypto';
import { db } from '../supabase-rest.js';
import { ticketPriorities, ticketStatuses, ticketTypes as defaultTypes } from '../../shared/ticket-types.js';
import { ticketMacros as defaultMacros } from '../../shared/ticket-macros.js';

// Ticket types (with their list fields) and macros, edited in the admin panel.
// Until the migration runs, the lists that used to live in the code stay in use.

const idPattern = /^[a-z][a-z0-9_]{1,39}$/;
const teamPattern = /^[a-z][a-z0-9_-]{1,39}$/;
const fieldPattern = /^[a-z][a-z0-9_]{0,39}$/;
const fieldKinds = new Set(['text', 'select']);
const CACHE_MS = 15_000;
let cache = null;

export function catalogError(message, status = 400) {
	return Object.assign(new Error(message), { status, expose: true });
}

const missingTable = (error) => error?.storageCode === 'PGRST205' || error?.storageCode === '42P01';

const fromCode = () => ({
	types: defaultTypes.map((type, index) => ({
		...type, fields: type.fields.map((field) => ({ required: false, options: [], ...field })), position: (index + 1) * 10, archived: false,
	})),
	macros: defaultMacros.map((macro, index) => ({ teams: null, ...macro, position: (index + 1) * 10, archived: false })),
	stored: false,
});

const typeRow = (row) => ({
	id: row.id, name: row.name, team: row.team_id, priority: row.priority, fields: Array.isArray(row.fields) ? row.fields : [],
	position: row.position, archived: row.archived,
});
const macroRow = (row) => ({
	id: row.id, name: row.name, status: row.status, comment: row.comment, teams: row.teams?.length ? row.teams : null,
	position: row.position, archived: row.archived,
});

/** Every type and macro, archived ones included, ordered as the admin set them. */
export async function loadCatalog(env, { fresh = false } = {}) {
	if (!fresh && cache && cache.at > Date.now() - CACHE_MS) return cache.value;
	let value;
	try {
		const [types, macros] = await Promise.all([
			db(env, 'supportos_ticket_types?select=id,name,team_id,priority,fields,position,archived&order=position,name'),
			db(env, 'supportos_ticket_macros?select=id,name,status,comment,teams,position,archived&order=position,name'),
		]);
		// An empty directory (not seeded yet) keeps the lists from the code, so tickets never lose their types.
		const code = fromCode();
		value = {
			types: types?.length ? types.map(typeRow) : code.types,
			macros: types?.length ? (macros ?? []).map(macroRow) : code.macros,
			stored: true,
		};
	} catch (error) {
		if (!missingTable(error)) throw error;
		value = fromCode();
	}
	cache = { at: Date.now(), value };
	return value;
}

export function forgetCatalog() {
	cache = null;
}

export const findType = (catalog, id) => catalog.types.find((type) => type.id === id) ?? null;

export const macrosFor = (catalog, team) =>
	catalog.macros.filter((macro) => !macro.archived && (!macro.teams || macro.teams.includes(team)));

const newId = (prefix) => `${prefix}_${randomBytes(4).toString('hex')}`;

function label(value, what, max = 80) {
	const text = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
	if (!text || text.length > max) throw catalogError(`${what}: от 1 до ${max} символов.`);
	return text;
}

/** Fields of a type: a text box or a list to choose from. Ids of kept fields stay, so old tickets keep their answers. */
export function checkedFields(raw) {
	if (!Array.isArray(raw)) throw catalogError('Некорректные поля.');
	if (raw.length > 12) throw catalogError('У типа может быть не больше 12 полей.');
	const seen = new Set();
	return raw.map((input) => {
		const field = input && typeof input === 'object' ? input : {};
		let id = typeof field.id === 'string' && fieldPattern.test(field.id) ? field.id : newId('f');
		while (seen.has(id)) id = newId('f');
		seen.add(id);
		const name = label(field.label, 'Название поля');
		const kind = fieldKinds.has(field.kind) ? field.kind : 'text';
		const options = kind === 'select'
			? [...new Set((Array.isArray(field.options) ? field.options : []).map((option) => typeof option === 'string' ? option.trim().replace(/\s+/g, ' ') : '').filter(Boolean))]
			: [];
		if (kind === 'select' && !options.length) throw catalogError(`Добавьте варианты для списка «${name}».`);
		if (options.length > 40 || options.some((option) => option.length > 120)) throw catalogError(`Список «${name}»: до 40 вариантов, каждый до 120 символов.`);
		return { id, label: name, kind, required: field.required === true, options };
	});
}

async function knownTeams(env, ids) {
	const wanted = [...new Set(ids)];
	if (!wanted.length) return [];
	if (wanted.some((id) => !teamPattern.test(id))) throw catalogError('Выберите команду.');
	const rows = await db(env, `supportos_teams?select=id&id=in.(${wanted.join(',')})`) ?? [];
	if (rows.length !== wanted.length) throw catalogError('Команда не найдена.', 404);
	return wanted;
}

const storedOnly = (catalog) => {
	if (!catalog.stored) throw catalogError('Сначала выполните миграцию справочника тикетов.', 409);
};

/** Creates or edits a ticket type. */
export async function saveType(env, actor, body) {
	storedOnly(await loadCatalog(env, { fresh: true }));
	const [team] = await knownTeams(env, [body.team]);
	if (!team) throw catalogError('Выберите команду.');
	const priority = Object.hasOwn(ticketPriorities, body.priority) ? body.priority : 'normal';
	const fields = {
		name: label(body.name, 'Название типа'), team_id: team, priority, fields: checkedFields(body.fields ?? []),
		archived: body.archived === true, updated_by: actor, updated_at: new Date().toISOString(),
	};
	if (Number.isSafeInteger(body.position)) fields.position = body.position;
	let row;
	if (body.id) {
		if (typeof body.id !== 'string' || !idPattern.test(body.id)) throw catalogError('Некорректный тип.');
		[row] = await db(env, `supportos_ticket_types?id=eq.${body.id}`, fields, 'PATCH', { returnRows: true }) ?? [];
		if (!row) throw catalogError('Тип не найден.', 404);
	} else {
		const [last] = await db(env, 'supportos_ticket_types?select=position&order=position.desc&limit=1') ?? [];
		[row] = await db(env, 'supportos_ticket_types', { id: newId('type'), position: (last?.position ?? 0) + 10, ...fields }, 'POST', { returnRows: true });
	}
	forgetCatalog();
	return typeRow(row);
}

/** Creates or edits a macro; `remove` deletes it (macros leave nothing behind in tickets). */
export async function saveMacro(env, actor, body) {
	storedOnly(await loadCatalog(env, { fresh: true }));
	if (body.remove === true) {
		if (typeof body.id !== 'string' || !idPattern.test(body.id)) throw catalogError('Некорректный макрос.');
		await db(env, `supportos_ticket_macros?id=eq.${body.id}`, undefined, 'DELETE');
		forgetCatalog();
		return null;
	}
	if (!Object.hasOwn(ticketStatuses, body.status)) throw catalogError('Выберите статус из списка.');
	const comment = typeof body.comment === 'string' ? body.comment.trim() : '';
	if (comment.length > 2000) throw catalogError('Комментарий макроса: до 2000 символов.');
	const teams = Array.isArray(body.teams) && body.teams.length ? await knownTeams(env, body.teams) : null;
	const fields = {
		name: label(body.name, 'Название макроса'), status: body.status, comment, teams,
		archived: body.archived === true, updated_by: actor, updated_at: new Date().toISOString(),
	};
	if (Number.isSafeInteger(body.position)) fields.position = body.position;
	let row;
	if (body.id) {
		if (typeof body.id !== 'string' || !idPattern.test(body.id)) throw catalogError('Некорректный макрос.');
		[row] = await db(env, `supportos_ticket_macros?id=eq.${body.id}`, fields, 'PATCH', { returnRows: true }) ?? [];
		if (!row) throw catalogError('Макрос не найден.', 404);
	} else {
		const [last] = await db(env, 'supportos_ticket_macros?select=position&order=position.desc&limit=1') ?? [];
		[row] = await db(env, 'supportos_ticket_macros', { id: newId('macro'), position: (last?.position ?? 0) + 10, ...fields }, 'POST', { returnRows: true });
	}
	forgetCatalog();
	return macroRow(row);
}
