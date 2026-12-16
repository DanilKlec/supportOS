import { afterEach, expect, it, vi } from 'vitest';

const db = vi.fn();
vi.mock('../supabase-rest.js', () => ({ config: () => ({}), db: (...args) => db(...args) }));
const { default: ratingPage, ratingUrl, withRatingLink } = await import('./rating.js');

afterEach(() => db.mockReset());

function response() {
	const res = { headers: {}, statusCode: 200, body: '' };
	res.setHeader = (name, value) => { res.headers[name.toLowerCase()] = value; };
	res.end = (body) => { res.body = body; };
	return res;
}
const token = '0123456789abcdef0123456789abcdef';

it('adds the rating link to the text and the HTML of an answer', () => {
	const url = ratingUrl('https://support.example.test', token);
	expect(url).toBe(`https://support.example.test/api/mail/rate?t=${token}`);
	const result = withRatingLink({ text: 'Здравствуйте!', html: '<p>Здравствуйте!</p>' }, url);
	expect(result.text).toContain(`Оцените ответ / Rate this answer: ${url}`);
	expect(result.html).toContain(`<a href="${url}">`);
});

it('asks first and saves the rating only from the form, once', async () => {
	db.mockResolvedValueOnce([{ token, rated_at: null }]);
	const shown = response();
	await ratingPage({ method: 'GET', url: `/api/mail/rate?t=${token}` }, shown);
	expect(shown.statusCode).toBe(200);
	expect(shown.body).toContain('method="post"');
	expect(db).toHaveBeenCalledTimes(1);

	db.mockResolvedValueOnce([{ token, rated_at: null }]).mockResolvedValueOnce(null);
	const saved = response();
	await ratingPage({ method: 'POST', url: `/api/mail/rate?t=${token}`, body: { score: '1' } }, saved);
	expect(saved.body).toContain('Спасибо за оценку');
	expect(db).toHaveBeenLastCalledWith({}, `supportos_mail_ratings?token=eq.${token}&rated_at=is.null`, expect.objectContaining({ score: 1 }), 'PATCH');

	db.mockResolvedValueOnce([{ token, rated_at: '2026-12-16T10:00:00Z' }]);
	const again = response();
	await ratingPage({ method: 'POST', url: `/api/mail/rate?t=${token}`, body: { score: '-1' } }, again);
	expect(again.body).toContain('уже оценён');
});

it('rejects a broken link without reading the database', async () => {
	const res = response();
	await ratingPage({ method: 'GET', url: '/api/mail/rate?t=nope' }, res);
	expect(res.statusCode).toBe(404);
	expect(db).not.toHaveBeenCalled();
});
