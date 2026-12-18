import { describe, expect, it, vi } from 'vitest';
import { nextMailCase } from './case-queue.js';

const box = (i) => '11111111-1111-1111-1111-' + String(i).padStart(12, '0');
const team = '22222222-2222-2222-2222-222222222222';
const row = (i, day) => ({
	mailbox_id: box(i), gmail_thread_id: 'qa' + i, first_inbound_at: '2026-01-' + day + 'T00:00:00Z',
	last_inbound_at: '2026-01-' + day + 'T08:00:00Z',
});

describe('mail queue ranks all authorized mailboxes before limiting', () => {
	it('checks all 150 boxes and returns the oldest omitted by a recent-first board', async () => {
		const boxes = new Map(Array.from({ length: 150 }, (_, i) => [box(i + 1), {}]));
		const old = row(150, '01');
		const read = vi.fn(async (_, path) => {
			const q = new URLSearchParams(path.split('?')[1]);
			expect(q.get('limit')).toBe('1');
			expect(q.get('assignee_id')).toBe('is.null');
			expect(q.get('status')).toBe('eq.open');
			expect(q.get('order')).toContain('last_inbound_at.asc');
			const scoped = q.get('mailbox_id').slice(4, -1).split(',');
			expect(scoped.every((id) => boxes.has(id))).toBe(true);
			return scoped.includes(box(150)) ? [old] : [row(10, '10')];
		});
		expect(await nextMailCase({}, boxes, [], '', read)).toEqual(old);
		expect(read).toHaveBeenCalledTimes(2);
	});

	it('applies the chosen team and excludes just the displayed conversation', async () => {
		const read = vi.fn(async (_, path) => {
			if (path.startsWith('supportos_teams?')) return [{ id: team, name: 'Risk' }];
			const q = new URLSearchParams(path.split('?')[1]);
			expect(q.get('team_id')).toBe('in.(' + team + ')');
			expect(q.get('or')).toBe('(mailbox_id.neq.' + box(1) + ',gmail_thread_id.neq.qa1)');
			return [row(2, '10')];
		});
		const boxes = new Map([[box(1), {}], [box(2), {}]]);
		expect(await nextMailCase({}, boxes, [' Risk '], 'mail:' + box(1) + ':qa1', read)).toEqual(row(2, '10'));
		expect(await nextMailCase({}, boxes, ['Unknown'], '', read)).toBeNull();
	});
});
