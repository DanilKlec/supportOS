import { expect, it, vi } from 'vitest';

const { bonus, projects } = vi.hoisted(() => ({ bonus: vi.fn(), projects: vi.fn() }));
vi.mock('./index.js', () => ({ default: bonus }));
vi.mock('../projects/index.js', () => ({ default: projects }));

import handler from '../../api/projects/index.js';
import config from '../../vercel.json';

it('keeps the bonus API on the existing Vercel function without changing the projects endpoint', () => {
 const rewrite = config.rewrites.find((rule) => rule.source === '/api/bonus-catalog');
 expect(rewrite?.destination).toBe('/api/projects?surface=bonus-catalog');
 const original = { url: '/api/bonus-catalog?project=TEST' };
 const rewritten = { url: '/api/projects?surface=bonus-catalog&project=TEST' };
 const vercelQuery = { url: '/api/projects?project=TEST', query: { surface: 'bonus-catalog' } };
 const request = { url: '/api/projects' };
 const res = {};
 for (const req of [original, rewritten, vercelQuery, request]) handler(req, res);
 expect(bonus.mock.calls).toEqual([[original, res], [rewritten, res], [vercelQuery, res]]);
 expect(projects).toHaveBeenCalledExactlyOnceWith(request, res);
});
