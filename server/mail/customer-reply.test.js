import { describe, expect, it } from 'vitest';
import { withCustomerReply } from './thread-states.js';

const at = '2026-12-04T10:00:00.000Z';
const later = Date.parse(at) + 60_000;
const earlier = Date.parse(at) - 60_000;

describe('withCustomerReply', () => {
	it('reopens closed and pending threads when the customer wrote after the last change', () => {
		const assignee = { id: 'a', name: 'Айдар' };
		for (const status of ['closed', 'pending'])
			expect(withCustomerReply({ status, assignee }, { customerLast: true, date: later }, at))
				.toEqual({ status: 'open', assignee, reopened: true });
	});
	it('keeps the status when our reply is last or the message is older', () => {
		const state = { status: 'closed', assignee: null };
		expect(withCustomerReply(state, { customerLast: false, date: later }, at)).toBe(state);
		expect(withCustomerReply(state, { customerLast: true, date: earlier }, at)).toBe(state);
		expect(withCustomerReply(state, { customerLast: true, date: later }, undefined)).toBe(state);
	});
	it('leaves open threads alone', () => {
		const state = { status: 'open', assignee: null };
		expect(withCustomerReply(state, { customerLast: true, date: later }, at)).toBe(state);
	});
});
