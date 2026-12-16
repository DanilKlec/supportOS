import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cleanHistory, creditMacros, handoffTag, isHandoffTag, macroNote, macrosFor } from './history.js';

// Real history of a ticket from a Zammad 7.3 test server: created by a mail filter, then moved by «Спорт чек».
const recorded = JSON.parse(readFileSync(new URL('./fixtures/ticket-history.json', import.meta.url), 'utf8'));
const names = { 7: 'Анна', 14: 'player@gmail.test' };

describe('cleanHistory', () => {
	const history = cleanHistory(recorded, { userName: (id) => names[id] ?? null });

	it('keeps only what people changed, grouped by moment and source', () => {
		expect(history.map((entry) => [entry.actor, entry.via?.name ?? null, entry.changes.map((change) => change.field)])).toEqual([
			['player@gmail.test', 'KYC: письма на support+kyc@project.com (to)', ['created', 'group']],
			['Анна', null, ['state', 'owner']],
			['Анна', 'Спорт чек', ['tag', 'group', 'owner']],
		]);
	});

	it('drops notifications, sent letters and timestamps', () => {
		const fields = history.flatMap((entry) => entry.changes.map((change) => change.field));
		expect(fields).not.toContain('last_owner_update_at');
		expect(fields).not.toContain('last_contact_at');
		expect(JSON.stringify(history)).not.toContain('online');
	});

	it('shows an empty owner instead of Zammad\'s dash', () => {
		expect(history[2].changes.at(-1)).toEqual({ field: 'owner', from: 'КУС Тест', to: '' });
	});

	it('names no person for Zammad and the integration token', () => {
		const [entry] = cleanHistory([{ object: 'Ticket', type: 'updated', attribute: 'group', value_from: 'KYC', value_to: 'Sport', created_by_id: 5, created_at: '2026-12-14T10:00:00Z' }], {
			userName: () => 'Владелец токена',
			systemIds: [1, 5],
		});
		expect(entry.actor).toBeNull();
	});

	it('hides the tags that remember a hand-over', () => {
		const entries = cleanHistory([{ object: 'Ticket', type: 'added', attribute: 'tag', value_to: handoffTag('KYC'), created_by_id: 1, created_at: '2026-12-14T10:00:00Z' }]);
		expect(entries).toEqual([]);
	});

	it('hides the tags SupportOS puts on the tickets it creates', () => {
		const entries = cleanHistory([
			{ object: 'Ticket', type: 'added', attribute: 'tag', value_to: 'supportos-type-account_closure', created_by_id: 1, created_at: '2026-12-14T10:00:00Z' },
			{ object: 'Ticket', type: 'added', attribute: 'tag', value_to: 'supportos-source-mail', created_by_id: 1, created_at: '2026-12-14T10:00:00Z' },
		]);
		expect(entries).toEqual([]);
	});
});

describe('handoffTag', () => {
	it('names the team the ticket left', () => {
		expect(handoffTag('KYC')).toBe('из-kyc');
		expect(handoffTag('VIP Team')).toBe('из-vip-team');
		expect(isHandoffTag('из-kyc')).toBe(true);
		expect(isHandoffTag('спорт-чек')).toBe(false);
	});
});

describe('macrosFor', () => {
	const macros = [
		{ id: 1, name: 'Спорт чек', active: true, group_ids: [3] },
		{ id: 2, name: 'Бездеп: на рассмотрение Shift', active: true, group_ids: [2, 3, 4] },
		{ id: 3, name: 'Закрыть как спам', active: true, group_ids: [] },
		{ id: 4, name: 'Старый', active: false, group_ids: [] },
	];

	it('offers the macros of the ticket\'s group and the shared ones, sorted', () => {
		expect(macrosFor(macros, 3).map((macro) => macro.name)).toEqual(['Бездеп: на рассмотрение Shift', 'Закрыть как спам', 'Спорт чек']);
		expect(macrosFor(macros, 5).map((macro) => macro.name)).toEqual(['Закрыть как спам']);
	});

	it('names the team a macro sends the ticket to', () => {
		const moving = [
			{ id: 7, name: 'Бездеп: на рассмотрение Shift', group_ids: [], perform: { 'ticket.group_id': { value: '8' } } },
			{ id: 8, name: 'Закрыть', group_ids: [], perform: { 'ticket.state_id': { value: '4' } } },
			{ id: 9, name: 'Передать в Support', group_ids: [], perform: { 'ticket.group_id': { value: '6' } } },
		];
		const names = new Map([[6, 'Support'], [8, 'Shift']]);
		expect(macrosFor(moving, 6, (id) => names.get(id))).toEqual([
			{ id: '7', name: 'Бездеп: на рассмотрение Shift', group: 'Shift' },
			{ id: '8', name: 'Закрыть' },
			{ id: '9', name: 'Передать в Support' },
		]);
	});
});

describe('creditMacros', () => {
	const run = { at: '2026-12-14T10:00:00.000Z', actor: null, via: { kind: 'macro', name: 'Спорт чек' }, changes: [{ field: 'group', from: 'KYC', to: 'Sport' }] };

	it('names the person from the note SupportOS writes after a macro', () => {
		const [entry] = creditMacros([run], [{ internal: true, author: 'Анна', body: macroNote('Спорт чек'), created_at: '2026-12-14T10:00:01.000Z' }]);
		expect(entry.actor).toBe('Анна');
	});

	it('reads the signature when the note had to be written by the token', () => {
		const [entry] = creditMacros([run], [{ internal: true, author: 'Интеграция', body: `${macroNote('Спорт чек')}\n\n— Анна`, created_at: '2026-12-14T10:00:02.000Z' }]);
		expect(entry.actor).toBe('Анна');
	});

	it('leaves the entry alone without a matching note', () => {
		const [entry] = creditMacros([run], [{ internal: true, author: 'Анна', body: macroNote('Другой'), created_at: '2026-12-14T10:00:01.000Z' }]);
		expect(entry.actor).toBeNull();
	});
});
