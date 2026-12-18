import { zammadError } from './client.js';

/** @param {string} value */
export const tagKey = (value) => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/** @param {string} value */
export function isReservedTag(value) {
	const key = tagKey(value);
	return key.startsWith('из-') || key.startsWith('supportos-');
}

/** @param {unknown} value */
function validTag(value) {
	return typeof value === 'string' && Boolean(tagKey(value)) && value.length <= 60 && !/[\p{Cc}]/u.test(value) && !isReservedTag(value);
}

/**
 * The user edits labels, not the internal markers maintained by hand-offs.
 * @param {unknown} value
 * @param {{existing?: string[]}} [options]
 */
export function userTagChanges(value, { existing } = {}) {
	if (value == null) return [];
	if (!Array.isArray(value) || value.length > 20 || !value.every(validTag)) {
		throw zammadError('Используйте обычные теги длиной до 60 символов.', 400);
	}
	return [...new Set(existing
		? value.flatMap((name) => existing.filter((tag) => !isReservedTag(tag) && tagKey(tag) === tagKey(name)))
		: value.map(tagKey))];
}

/** @param {string} tag */
export function tagFilter(tag) {
	if (!validTag(tag)) throw zammadError('Выберите тег.', 400);
	// Quote candidates as text[] items before URL encoding the PostgREST argument.
	const format = (/** @type {string} */ item) => `"${item.replace(/["\\]/g, '\\$&')}"`;
	const values = [...new Set([tag, tagKey(tag)])].map(format);
	return `&tags=ov.${encodeURIComponent(`{${values.join(',')}}`)}`;
}
