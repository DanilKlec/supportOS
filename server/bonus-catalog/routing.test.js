import { expect, it, vi } from 'vitest';

const { bonus, slack, projects } = vi.hoisted(() => ({ bonus: vi.fn(), slack: vi.fn(), projects: vi.fn() }));
vi.mock('./index.js', () => ({ default: bonus }));
vi.mock('./slack.js', () => ({ default: slack }));
vi.mock('../projects/index.js', () => ({ default: projects }));

import handler from '../../api/projects/index.js';
import config from '../../vercel.json';

it('keeps the bonus API and the Slack endpoint on the existing Vercel function', () => {
 expect(config.rewrites.find((rule) => rule.source === '/api/bonus-catalog')?.destination).toBe('/api/projects?surface=bonus-catalog');
 expect(config.rewrites.find((rule) => rule.source === '/api/slack/bonus')?.destination).toBe('/api/projects?surface=bonus-slack');
 const res = {};
 const catalog = [{ url: '/api/bonus-catalog?project=TEST' }, { url: '/api/projects?surface=bonus-catalog&project=TEST' }, { url: '/api/projects?project=TEST', query: { surface: 'bonus-catalog' } }];
 const events = [{ url: '/api/slack/bonus' }, { url: '/api/projects', query: { surface: 'bonus-slack' } }];
 const request = { url: '/api/projects' };
 for (const req of [...catalog, ...events, request]) handler(req, res);
 expect(bonus.mock.calls).toEqual(catalog.map((req) => [req, res]));
 expect(slack.mock.calls).toEqual(events.map((req) => [req, res]));
 expect(projects).toHaveBeenCalledExactlyOnceWith(request, res);
});
