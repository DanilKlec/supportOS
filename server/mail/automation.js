import { db } from '../supabase-rest.js';
import { mailError } from './google.js';

// Automation of players' letters: rules tag a new letter and hand it to a
// team, the letter goes to the least busy person who can answer it, a letter
// waiting for the player too long is closed. Every step is best effort: a
// letter is never lost because automation failed.

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const teamId = /^[a-z][a-z0-9_-]{1,39}$/;
export const ruleFields = new Set(['any', 'subject', 'text', 'from', 'to']);
const ruleColumns = 'id,name,position,enabled,match_field,match_text,mailbox_id,tag_ids,team_id';
export const defaultSettings = { slaMinutes: 30, autocloseDays: 0, autoassign: false };

let cache = null;
const cacheMs = 30_000;
let lastAutoClose = 0;

export function forgetAutomation() {
	cache = null;
}

export function settingsView(row) {
	if (!row) return { ...defaultSettings };
	return { slaMinutes: row.sla_minutes ?? 30, autocloseDays: row.autoclose_days ?? 0, autoassign: Boolean(row.autoassign) };
}

export function ruleView(row) {
	return {
		id: row.id, name: row.name, position: row.position ?? 0, enabled: row.enabled !== false, field: row.match_field,
		text: row.match_text, mailboxId: row.mailbox_id ?? null, tagIds: Array.isArray(row.tag_ids) ? row.tag_ids : [],
		teamId: row.team_id ?? null,
	};
}

/** Rules and settings, read at most twice a minute by each server instance. */
export async function loadAutomation(env, { fresh = false } = {}) {
	if (!fresh && cache && Date.now() - cache.at < cacheMs) return cache.value;
	const [rules, settings] = await Promise.all([
		db(env, `supportos_mail_rules?select=${ruleColumns}&order=position.asc,created_at.asc`),
		db(env, 'supportos_mail_automation?select=sla_minutes,autoclose_days,autoassign&id=eq.true'),
	]);
	const value = { rules: (rules ?? []).map(ruleView), settings: settingsView(settings?.[0]) };
	cache = { at: Date.now(), value };
	return value;
}

const lower = (value) => String(value ?? '').toLowerCase();

/** Does a rule fit a new letter? Text is compared without case. */
export function ruleMatches(rule, item, mailbox) {
	if (!rule.enabled) return false;
	if (rule.mailboxId && rule.mailboxId !== mailbox.id) return false;
	const needle = lower(rule.text).trim();
	if (!needle) return false;
	const from = `${item.name ?? ''} ${item.email ?? ''}`;
	const to = `${item.to ?? ''} ${mailbox.address ?? ''}`;
	const fields = {
		subject: item.subject, text: item.snippet, from, to,
		any: [item.subject, item.snippet, from, to].join(' '),
	};
	return lower(fields[rule.field] ?? fields.any).includes(needle);
}

/** Tags of every matching rule and the team of the first one that names a team. */
export function decide(rules, item, mailbox) {
	const tags = new Set();
	let team = null;
	for (const rule of rules) {
		if (!ruleMatches(rule, item, mailbox)) continue;
		for (const tag of rule.tagIds) tags.add(tag);
		if (!team && rule.teamId) team = rule.teamId;
	}
	return { tags: [...tags], team };
}

/** The least busy of the people who can answer; ties go in turn by id so nobody is skipped. */
export function pickAssignee(candidates, load, turn = 0) {
	if (!candidates.length) return null;
	const sorted = [...candidates].sort((a, b) => (load.get(a) ?? 0) - (load.get(b) ?? 0) || a.localeCompare(b));
	const least = load.get(sorted[0]) ?? 0;
	const tied = sorted.filter((id) => (load.get(id) ?? 0) === least);
	return tied[turn % tied.length];
}

let turn = 0;

async function assignee(env, mailbox, team) {
	const access = await db(env, `supportos_mailbox_access?select=user_id&mailbox_id=eq.${mailbox.id}`) ?? [];
	let people = [...new Set(access.map((row) => row.user_id).filter((id) => uuid.test(id ?? '')))];
	if (team) {
		const members = new Set((await db(env, `supportos_team_membership?select=user_id&team_id=eq.${team}`) ?? []).map((row) => row.user_id));
		const inTeam = people.filter((id) => members.has(id));
		// A team without access to the mailbox still gets the letter: its members can be given access later.
		people = inTeam.length ? inTeam : [...members].filter((id) => uuid.test(id ?? ''));
	}
	if (!people.length) return null;
	const active = new Set((await db(env, `supportos_users?select=id&status=eq.active&id=in.(${people.slice(0, 200).join(',')})`) ?? []).map((row) => row.id));
	people = people.filter((id) => active.has(id));
	if (!people.length) return null;
	const open = await db(env, `supportos_mail_threads?select=assignee_id&status=in.(open,pending)&assignee_id=in.(${people.join(',')})&limit=10000`) ?? [];
	const load = new Map();
	for (const row of open) load.set(row.assignee_id, (load.get(row.assignee_id) ?? 0) + 1);
	return pickAssignee(people, load, turn++);
}

/**
 * Runs the rules on letters that just opened a case: tags, team and, when it is
 * on, a person to answer. `created` are the ingest RPC's rows, `items` what the sync read.
 */
export async function automateCases(env, mailbox, created, items) {
	const fresh = created.filter((row) => row.created);
	if (!fresh.length) return;
	let automation;
	try {
		automation = await loadAutomation(env);
	} catch {
		return; // Before the migration there is nothing to apply.
	}
	const { rules, settings } = automation;
	if (!rules.length && !settings.autoassign) return;
	const byThread = new Map();
	for (const item of items) if (item.direction === 'in' && !byThread.has(item.threadId)) byThread.set(item.threadId, item);
	for (const row of fresh) {
		try {
			const item = byThread.get(row.gmail_thread_id) ?? { subject: row.subject, email: row.player_email, name: row.player_name };
			const { tags, team } = decide(rules, item, mailbox);
			const change = {};
			if (tags.length) change.tag_ids = tags;
			if (team) change.team_id = team;
			if (settings.autoassign) {
				const person = await assignee(env, mailbox, team);
				if (person) change.assignee_id = person;
			}
			if (!Object.keys(change).length) continue;
			await db(env, `supportos_mail_threads?mailbox_id=eq.${mailbox.id}&gmail_thread_id=eq.${encodeURIComponent(row.gmail_thread_id)}&assignee_id=is.null`,
				change, 'PATCH');
		} catch (error) {
			console.error('Mail automation failed', error?.storageCode ?? error?.name);
		}
	}
}

/** Closes letters that wait for the player longer than the setting allows. At most every 10 minutes. */
export async function autoCloseCases(env, { now = Date.now() } = {}) {
	if (now - lastAutoClose < 10 * 60_000) return 0;
	lastAutoClose = now;
	try {
		const { settings } = await loadAutomation(env);
		if (!settings.autocloseDays) return 0;
		const before = new Date(now - settings.autocloseDays * 86_400_000).toISOString();
		const rows = await db(env, `supportos_mail_threads?status=eq.pending&first_inbound_at=not.is.null&updated_at=lt.${before}`,
			{ status: 'closed', updated_at: new Date(now).toISOString() }, 'PATCH', { returnRows: true }) ?? [];
		return rows.length;
	} catch {
		return 0;
	}
}

function text(value, max, message) {
	const result = String(value ?? '').trim();
	if (!result || result.length > max) throw mailError(message);
	return result;
}

export async function saveRule(env, body, actor) {
	const field = ruleFields.has(body.field) ? body.field : 'any';
	const row = {
		name: text(body.name, 80, 'Название правила: от 1 до 80 символов.'),
		match_text: text(body.text, 200, 'Текст для поиска: от 1 до 200 символов.'),
		match_field: field,
		enabled: body.enabled !== false,
		position: Number.isSafeInteger(body.position) ? body.position : 0,
		mailbox_id: body.mailboxId && uuid.test(body.mailboxId) ? body.mailboxId : null,
		tag_ids: (Array.isArray(body.tagIds) ? body.tagIds : []).filter((id) => uuid.test(id ?? '')).slice(0, 20),
		team_id: body.teamId && teamId.test(body.teamId) ? body.teamId : null,
		updated_at: new Date().toISOString(),
	};
	if (!row.tag_ids.length && !row.team_id) throw mailError('Правило должно ставить тег или передавать письмо команде.');
	forgetAutomation();
	if (body.id) {
		if (!uuid.test(body.id)) throw mailError('Правило не найдено.', 404);
		const [saved] = await db(env, `supportos_mail_rules?id=eq.${body.id}`, row, 'PATCH', { returnRows: true }) ?? [];
		if (!saved) throw mailError('Правило не найдено.', 404);
		return ruleView(saved);
	}
	const [saved] = await db(env, 'supportos_mail_rules', { ...row, created_by: actor }, 'POST', { returnRows: true }) ?? [];
	return ruleView(saved);
}

export async function deleteRule(env, id) {
	if (!uuid.test(id ?? '')) throw mailError('Правило не найдено.', 404);
	forgetAutomation();
	await db(env, `supportos_mail_rules?id=eq.${id}`, undefined, 'DELETE');
	return { ok: true };
}

export async function saveSettings(env, body, actor) {
	const sla = Number(body.slaMinutes);
	const days = Number(body.autocloseDays);
	if (!Number.isSafeInteger(sla) || sla < 0 || sla > 10080) throw mailError('Время на ответ: от 0 до 10080 минут.');
	if (!Number.isSafeInteger(days) || days < 0 || days > 60) throw mailError('Автозакрытие: от 0 до 60 дней.');
	forgetAutomation();
	// The migration adds the only row of settings.
	const [saved] = await db(env, 'supportos_mail_automation?id=eq.true', {
		sla_minutes: sla, autoclose_days: days, autoassign: body.autoassign === true,
		updated_by: actor, updated_at: new Date().toISOString(),
	}, 'PATCH', { returnRows: true }) ?? [];
	return settingsView(saved);
}
