import { createPublicKey, createVerify } from 'node:crypto';
import { config, db } from '../supabase-rest.js';
import { addressOf, gmail, googleConfig, mailboxToken, validAddress } from './google.js';
import { syncMailboxCases } from './cases.js';

// Gmail push through Google Cloud Pub/Sub. Gmail publishes "something changed in
// this mailbox" to a topic; a push subscription POSTs it here with a Google-signed
// OIDC token. We only record the time of the change: the mail screens notice it
// within seconds and read the fresh state from Gmail as usual.
//
// MAIL_PUBSUB_TOPIC           projects/<project>/topics/<topic>
// MAIL_PUSH_AUDIENCE          the audience set on the push subscription
// MAIL_PUSH_SERVICE_ACCOUNT   the service account the subscription signs tokens with

const topicPattern = /^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/topics\/[A-Za-z][\w.~+%-]{2,254}$/;
const certsUrl = 'https://www.googleapis.com/oauth2/v3/certs';
const issuers = new Set(['https://accounts.google.com', 'accounts.google.com']);
// A watch lives 7 days; renew it a day before it ends.
const renewBefore = 24 * 60 * 60_000;
const watchAttempts = new Map();
let certs = { keys: new Map(), expires: 0, fetchedAt: 0 };

// Values pasted into a dashboard often keep quotes, spaces or the full API URL around them.
const clean = (value) => String(value ?? '').trim().replace(/^(["'`])(.*)\1$/s, '$2').trim();
const topicOf = (value) => /projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/topics\/[A-Za-z][\w.~+%-]{2,254}/.exec(clean(value))?.[0] ?? '';

/** Names of the push variables that are missing or unusable; empty when push is configured. */
export function pushProblems(env = process.env) {
	const problems = [];
	if (!topicPattern.test(topicOf(env.MAIL_PUBSUB_TOPIC))) problems.push('MAIL_PUBSUB_TOPIC');
	if (!/^https:\/\/\S+$/.test(clean(env.MAIL_PUSH_AUDIENCE))) problems.push('MAIL_PUSH_AUDIENCE');
	if (!validAddress(clean(env.MAIL_PUSH_SERVICE_ACCOUNT).toLowerCase())) problems.push('MAIL_PUSH_SERVICE_ACCOUNT');
	return problems;
}

export function pushConfig(env = process.env) {
	if (pushProblems(env).length) return null;
	return {
		topic: topicOf(env.MAIL_PUBSUB_TOPIC),
		audience: clean(env.MAIL_PUSH_AUDIENCE),
		account: clean(env.MAIL_PUSH_SERVICE_ACCOUNT).toLowerCase(),
	};
}

async function googleKeys(kid) {
	const now = Date.now();
	// Refetch when the cache ended, or once a minute when Google rotated to a key we don't know yet.
	if (certs.expires > now && (certs.keys.has(kid) || now - certs.fetchedAt < 60_000)) return certs.keys;
	const response = await fetch(certsUrl, { signal: AbortSignal.timeout(5_000), redirect: 'error' });
	if (!response.ok) throw Object.assign(new Error('Google certs unavailable'), { status: 503 });
	const body = await response.json();
	const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get('cache-control') ?? '')?.[1] ?? 3600);
	const keys = new Map();
	for (const jwk of body.keys ?? []) {
		if (jwk?.kty !== 'RSA' || typeof jwk.kid !== 'string') continue;
		try { keys.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' })); } catch { /* skip a malformed key */ }
	}
	certs = { keys, expires: now + Math.min(Math.max(maxAge, 60), 24 * 3600) * 1000, fetchedAt: now };
	return keys;
}

const unauthorized = () => Object.assign(new Error('Unauthorized push'), { status: 401 });

/** Checks the Google-signed OIDC token of a Pub/Sub push request. */
export async function verifyPushToken(push, header, now = Date.now()) {
	const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(header ?? '')?.[1];
	if (!token || token.length > 4096) throw unauthorized();
	const [rawHeader, rawPayload, signature] = token.split('.');
	let head;
	let claims;
	try {
		head = JSON.parse(Buffer.from(rawHeader, 'base64url').toString('utf8'));
		claims = JSON.parse(Buffer.from(rawPayload, 'base64url').toString('utf8'));
	} catch { throw unauthorized(); }
	if (head?.alg !== 'RS256' || typeof head.kid !== 'string') throw unauthorized();
	const key = (await googleKeys(head.kid)).get(head.kid);
	if (!key) throw unauthorized();
	const valid = createVerify('RSA-SHA256').update(`${rawHeader}.${rawPayload}`).verify(key, Buffer.from(signature, 'base64url'));
	const seconds = now / 1000;
	if (!valid || !issuers.has(claims?.iss) || claims.aud !== push.audience ||
		String(claims.email ?? '').toLowerCase() !== push.account || claims.email_verified !== true ||
		!(Number(claims.exp) > seconds - 30) || !(Number(claims.iat) < seconds + 300)) throw unauthorized();
	return claims;
}

/** Decodes the Gmail notification inside a Pub/Sub push body. */
export function gmailNotification(body) {
	const data = body?.message?.data;
	if (typeof data !== 'string' || data.length > 4096) return null;
	try {
		const value = JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
		const address = addressOf(value?.emailAddress);
		return validAddress(address) ? { address, historyId: String(value.historyId ?? '') } : null;
	} catch { return null; }
}

/** POST /api/mail/push: Pub/Sub push endpoint. Acknowledge after persisting the change for the worker. */
export default async function mailPush(req, res) {
	res.setHeader('Cache-Control', 'no-store');
	const done = (status) => { res.statusCode = status; return res.end(); };
	if (req.method !== 'POST') return done(405);
	const push = pushConfig();
	if (!push) return done(404);
	try {
		await verifyPushToken(push, req.headers?.authorization);
	} catch (error) {
		if (error.status !== 401) console.error('Mail push token check failed', error.status ?? error.name);
		return done(error.status === 401 ? 401 : 503);
	}
	const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body); } catch { return null; } })() : req.body;
	const change = gmailNotification(body);
	if (!change) return done(204);
	try {
		const env = config();
		try {
			// The signed notification only makes its known mailbox eligible; the leased worker performs the read.
			await db(env, 'rpc/supportos_mail_schedule_hint', { box_address: change.address });
			return done(204);
		} catch (error) {
			if (!['PGRST202','42883'].includes(error?.storageCode)) throw error;
		}
		const [mailbox] = await db(env, `supportos_mailboxes?provider=eq.gmail&address=eq.${encodeURIComponent(change.address)}&select=id,address,encrypted_token,auth_status`,
			{ pushed_at: new Date().toISOString() }, 'PATCH', { returnRows: true }) ?? [];
		// The new letter becomes a case right away, even when nobody has SupportOS open.
		const cfg = googleConfig();
		if (mailbox && cfg) {
			try {
				await syncMailboxCases(env, cfg, mailbox, { throwIfBusy: true });
			} catch (error) {
				if (error?.code !== 'reconnect') return done(503);
			}
		}
		return done(204);
	} catch (error) {
		// Let Pub/Sub retry: the change would otherwise wait for the next poll.
		console.error('Mail push store failed', error.storageCode ?? error.name);
		return done(500);
	}
}

/**
 * Starts or renews the Gmail watch of a mailbox when it is missing or ends within
 * a day. Called while the mailbox is in use; tried at most every 10 minutes per mailbox.
 */
export async function ensureWatch(env, cfg, mailbox, push = pushConfig(), tokenFor = mailboxToken) {
	if (!push || !mailbox?.encrypted_token) return false;
	const expires = Date.parse(mailbox.watch_expires_at ?? '');
	if (Number.isFinite(expires) && expires - Date.now() > renewBefore && mailbox.watch_topic === push.topic) return false;
	const last = watchAttempts.get(mailbox.id);
	if (last && Date.now() - last < 10 * 60_000) return false;
	if (watchAttempts.size >= 1000) watchAttempts.delete(watchAttempts.keys().next().value);
	watchAttempts.set(mailbox.id, Date.now());
	try {
		const token = await tokenFor(cfg, mailbox);
		const watch = await gmail(token, '/watch', { method: 'POST', body: { topicName: push.topic }, signal: AbortSignal.timeout(10_000) });
		const until = Number(watch?.expiration);
		if (!Number.isFinite(until)) return false;
		await db(env, `supportos_mailboxes?id=eq.${mailbox.id}`, { watch_expires_at: new Date(until).toISOString(), watch_topic: push.topic }, 'PATCH');
		mailbox.watch_expires_at = new Date(until).toISOString();
		mailbox.watch_topic = push.topic;
		return true;
	} catch (error) {
		console.error('Gmail watch failed', error.status ?? error.code ?? error.name);
		return false;
	}
}

