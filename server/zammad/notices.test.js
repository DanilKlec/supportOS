import { expect, test } from 'vitest';
import { mentionedUsers } from './notices.js';

const dir = {
	users: [
		{ id: 1, name: 'Анна', email: 'anna@x.com', agent: true, active: true, user_id: 'u-anna' },
		{ id: 2, name: 'Анна Котова', email: 'kotova@x.com', agent: true, active: true, user_id: 'u-kotova' },
		{ id: 3, name: 'Олег', email: 'oleg@x.com', agent: true, active: true, user_id: null },
		{ id: 4, name: 'Игрок', email: 'p@x.com', agent: false, active: true, user_id: 'u-player' },
	],
};

test('finds colleagues mentioned by name, only whole names, never the author', () => {
	expect(mentionedUsers('@Анна Котова посмотри паспорт', dir, 'u-me')).toEqual(['u-kotova']);
	expect(mentionedUsers('@анна, глянь', dir, 'u-me')).toEqual(['u-anna']);
	expect(mentionedUsers('@Анна глянь', dir, 'u-anna')).toEqual([]);
	// Not linked to SupportOS, or not an agent: nobody to tell.
	expect(mentionedUsers('@Олег @Игрок', dir, 'u-me')).toEqual([]);
	expect(mentionedUsers('без упоминаний', dir, 'u-me')).toEqual([]);
});
