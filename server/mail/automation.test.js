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
	expect(settingsView(null)).toEqual({ slaMinutes: 30, autocloseDays: 0, autoassign: false });
	expect(settingsView({ sla_minutes: 15, autoclose_days: 3, autoassign: true })).toEqual({ slaMinutes: 15, autocloseDays: 3, autoassign: true });
});
