import { describe, expect, test } from 'vitest';
import { tagFilter, userTagChanges } from './tags.js';

describe('user-facing Zammad tags', () => {
	test('normalizes typed labels and deduplicates equivalent choices', () => {
		expect(userTagChanges(['  Запрос    KYC ', 'запрос kyc', 'Finance, EUR'])).toEqual(['запрос kyc', 'finance, eur']);
	});

	test('preserves exact native spelling when removing a label', () => {
		expect(userTagChanges(['PAIEMENT', 'missing'], { existing: ['Paiement', 'billing'] })).toEqual(['Paiement']);
	});

	test('only ordinary user labels can be edited or selected as a filter', () => {
		expect(() => userTagChanges(['SupportOS-Note'])).toThrow();
		expect(() => userTagChanges(['из-финансы'], { existing: ['из-финансы'] })).toThrow();
		expect(() => tagFilter('из-финансы')).toThrow();
		expect(() => userTagChanges(['a'.repeat(61)])).toThrow();
	});

	test('treats a multiword or punctuated label as a single array item', () => {
		const encoded = tagFilter('Finance, EUR');
		const url = new URL(`https://example.test/?select=id${encoded}`);
		expect(url.searchParams.get('tags')).toBe('ov.{"Finance, EUR","finance, eur"}');
	});
});
