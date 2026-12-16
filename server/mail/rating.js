import { randomBytes } from 'node:crypto';

import { config, db } from '../supabase-rest.js';

// The player rates an answer from a link at the end of the letter. The link
// opens a page with two buttons: a mail scanner that follows links cannot rate.

const token = /^[0-9a-f]{32}$/;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function ratingUrl(origin, value) {
	return `${origin}/api/mail/rate?t=${value}`;
}

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Adds the rating line to the answer, in Russian and English: the player's language is not known here. */
export function withRatingLink(input, url) {
	const line = 'Оцените ответ / Rate this answer';
	const text = input.text ? `${input.text}\n\n—\n${line}: ${url}` : input.text;
	const html = input.html?.trim()
		? `${input.html}<p style="margin-top:16px;color:#666;font-size:13px">— ${line}: <a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>`
		: input.html;
	return { ...input, text: text || (html ? text : `${line}: ${url}`), html };
}

/** A token for the answer that is being sent, or null when ratings are off or not set up. */
export async function createRating(env, { mailboxId, threadId, agentId }) {
	if (!uuid.test(mailboxId ?? '') || !threadId) return null;
	const value = randomBytes(16).toString('hex');
	try {
		await db(env, 'supportos_mail_ratings', { token: value, mailbox_id: mailboxId, thread_id: String(threadId).slice(0, 200), agent_id: agentId ?? null });
		return value;
	} catch (error) {
		console.error('Mail rating link failed', error?.storageCode ?? error?.name);
		return null;
	}
}

const copy = {
	ask: ['Помог ли вам наш ответ?', 'Did our answer help you?'],
	good: ['Да, помог', 'Yes, it helped'],
	bad: ['Нет', 'No'],
	thanks: ['Спасибо за оценку!', 'Thank you for your feedback!'],
	done: ['Ответ уже оценён. Спасибо!', 'This answer has already been rated. Thank you!'],
	missing: ['Ссылка не найдена или устарела.', 'This link is not valid any more.'],
};

function page(res, status, body) {
	res.statusCode = status;
	res.setHeader('Content-Type', 'text/html; charset=utf-8');
	res.setHeader('Cache-Control', 'no-store');
	res.setHeader('X-Robots-Tag', 'noindex');
	res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");
	const both = ([ru, en]) => `<span lang="ru">${ru}</span><br><span lang="en">${en}</span>`;
	const content = typeof body === 'string' ? `<p>${both(copy[body])}</p>` : body(both);
	res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rating</title>
<style>body{font-family:system-ui,sans-serif;background:#f4f5f7;color:#1f2328;display:grid;place-items:center;min-height:100vh;margin:0}
main{background:#fff;border-radius:16px;padding:32px;max-width:420px;text-align:center;box-shadow:0 4px 24px #0001}
p{font-size:17px;line-height:1.5}form{display:flex;gap:12px;justify-content:center;margin-top:20px}
button{font:inherit;padding:12px 20px;border-radius:10px;border:1px solid #d0d7de;background:#fff;cursor:pointer}
button[value="1"]{background:#1f883d;color:#fff;border-color:#1f883d}</style></head><body><main>${content}</main></body></html>`);
}

async function readForm(req) {
	if (req.body && typeof req.body === 'object') return req.body;
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size > 2000) break;
		chunks.push(chunk);
	}
	return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
}

/** GET shows the question, POST saves the answer. No sign-in: the token is the key. */
export default async function ratingPage(req, res) {
	const url = new URL(req.url ?? '/', 'http://localhost');
	const value = url.searchParams.get('t') ?? '';
	if (!token.test(value)) return page(res, 404, 'missing');
	const env = config();
	let row;
	try {
		[row] = await db(env, `supportos_mail_ratings?select=token,rated_at&token=eq.${value}&limit=1`) ?? [];
	} catch {
		return page(res, 404, 'missing');
	}
	if (!row) return page(res, 404, 'missing');
	if (row.rated_at) return page(res, 200, 'done');
	if (req.method === 'POST') {
		const form = await readForm(req);
		const score = form.score === '1' ? 1 : form.score === '-1' ? -1 : null;
		if (score === null) return page(res, 400, 'missing');
		await db(env, `supportos_mail_ratings?token=eq.${value}&rated_at=is.null`, { score, rated_at: new Date().toISOString() }, 'PATCH');
		return page(res, 200, 'thanks');
	}
	if (req.method !== 'GET') return page(res, 405, 'missing');
	return page(res, 200, (both) => `<p>${both(copy.ask)}</p><form method="post" action="/api/mail/rate?t=${value}">
<button name="score" value="1">${copy.good[0]} / ${copy.good[1]}</button><button name="score" value="-1">${copy.bad[0]} / ${copy.bad[1]}</button></form>`);
}

/** Ratings in a period, by the person who answered. */
export async function ratingStats(env, { from, to, mailboxes, agent }) {
	try {
		const filters = [`rated_at=gte.${from}`, `rated_at=lt.${to}`, 'score=not.is.null'];
		if (mailboxes) filters.push(`mailbox_id=in.(${mailboxes.join(',')})`);
		if (agent) filters.push(`agent_id=eq.${agent}`);
		const rows = await db(env, `supportos_mail_ratings?select=agent_id,score&${filters.join('&')}&limit=10000`) ?? [];
		const byAgent = new Map();
		let good = 0;
		for (const row of rows) {
			if (row.score > 0) good += 1;
			const entry = byAgent.get(row.agent_id) ?? { good: 0, bad: 0 };
			entry[row.score > 0 ? 'good' : 'bad'] += 1;
			byAgent.set(row.agent_id, entry);
		}
		return { total: rows.length, good, bad: rows.length - good, byAgent };
	} catch {
		return { total: 0, good: 0, bad: 0, byAgent: new Map() };
	}
}
