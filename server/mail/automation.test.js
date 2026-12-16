import { describe, expect, it } from 'vitest';
import { decide, pickAssignee, ruleMatches, ruleView, settingsView } from './automation.js';

const box = { id: 'b1', address: 'support@example.test' };
const rule = (extra) => ruleView({ id: 'r', name: 'r', match_field: 'any', match_text: 'вывод', tag_ids: ['t1'], ...extra });
const letter = { subject: 'Не пришёл ВЫВОД', snippet: 'Здравствуйте', email: 'player@example.test', name: 'Игрок', to: 'support+risk@example.test' };

describe('mail rules', () => {
	it('finds the text without case in the chosen part of the letter', () => {
		expect(ruleMatches(rule(), letter, box)).toBe(true);
		expect(ruleMatches(rule({ match_field: 'text' }), letter, box)).toBe(false);
		expect(ruleMatches(rule({ match_field: 'to', match_text: '+risk@' }), letter, box)).toBe(true);
		expect(ruleMatches(rule({ match_field: 'from', match_text: 'player@' }), letter, box)).toBe(true);
		expect(ruleMatches(rule({ mailbox_id: 'other' }), letter, box)).toBe(false);
		expect(ruleMatches(rule({ enabled: false }), letter, box)).toBe(false);
	});

	it('adds the tags of every match and the team of the first one', () => {
		const rules = [
			rule({ team_id: null }),
			rule({ match_field: 'to', match_text: '+risk@', tag_ids: ['t2'], team_id: 'risk' }),
			rule({ match_text: 'игрок', tag_ids: ['t1'], team_id: 'vip' }),
		];
		expect(decide(rules, letter, box)).toEqual({ tags: ['t1', 't2'], team: 'risk' });
		expect(decide(rules, { ...letter, subject: 'Бонус', to: '', name: '' }, box)).toEqual({ tags: [], team: null });
	});
});

describe('assignment', () => {
	it('gives the letter to the least busy, taking turns among equals', () => {
		const load = new Map([['a', 3], ['b', 1], ['c', 1]]);
		expect(pickAssignee(['a', 'b', 'c'], load, 0)).toBe('b');
		expect(pickAssignee(['a', 'b', 'c'], load, 1)).toBe('c');
		expect(pickAssignee([], load)).toBeNull();
	});
});

it('falls back to the default settings before they are saved', () => {
	const allDay = { days: [1, 2, 3, 4, 5, 6, 7], from: 0, to: 24, timeZone: 'Europe/Bucharest' };
	expect(settingsView(null)).toEqual({ slaMinutes: 30, autocloseDays: 0, autoassign: false, workingHours: allDay, csat: false });
	expect(settingsView({ sla_minutes: 15, autoclose_days: 3, autoassign: true })).toEqual({
		slaMinutes: 15, autocloseDays: 3, autoassign: true, workingHours: allDay, csat: false,
	});
	expect(settingsView({ sla_minutes: 15, sla_days: [1, 2, 3, 4, 5], sla_from_hour: 9, sla_to_hour: 18, sla_timezone: 'UTC', csat: true })).toMatchObject({
		workingHours: { days: [1, 2, 3, 4, 5], from: 9, to: 18, timeZone: 'UTC' }, csat: true,
	});
});

describe('working on the same letter', () => {
	it('rejects a thread id that is not Gmail\'s', async () => {
		const { drafting } = await import('./automation.js');
		await expect(drafting({}, { mailboxId: '00000000-0000-4000-8000-000000000001', threadId: '../x', userId: 'u', writing: true }))
			.rejects.toThrow('Обращение не найдено.');
	});
});
