import { createSign, generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import mailPush, { ensureWatch, gmailNotification, pushConfig, pushProblems, verifyPushToken } from './push.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' };
const push = { topic: 'projects/supportos-mail/topics/gmail-push', audience: 'https://support.example/api/mail/push', account: 'push@supportos-mail.iam.gserviceaccount.com' };
const env = {
	MAIL_PUBSUB_TOPIC: push.topic, MAIL_PUSH_AUDIENCE: push.audience, MAIL_PUSH_SERVICE_ACCOUNT: push.account,
	SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'service-role',
};

function token(claims = {}, kid = 'test-key') {
	const now = Math.floor(Date.now() / 1000);
	const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
	const body = `${part({ alg: 'RS256', kid, typ: 'JWT' })}.${part({
		iss: 'https://accounts.google.com', aud: push.audience, email: push.account, email_verified: true, iat: now, exp: now + 3600, ...claims,
	})}`;
	return `${body}.${createSign('RSA-SHA256').update(body).sign(privateKey, 'base64url')}`;
}

const pubsubBody = (value) => ({ message: { data: Buffer.from(JSON.stringify(value)).toString('base64'), messageId: '1' }, subscription: 'projects/x/subscriptions/y' });

function response() {
	return { statusCode: 200, headers: {}, setHeader(name, value) { this.headers[name] = value; }, end() { return this; } };
}

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('Gmail push', () => {
	it('is off until the topic, audience and service account are set', () => {
		expect(pushConfig({})).toBeNull();
		expect(pushConfig({ ...env, MAIL_PUBSUB_TOPIC: 'gmail-push' })).toBeNull();
		expect(pushConfig(env)).toEqual(push);
		expect(pushProblems({ ...env, MAIL_PUBSUB_TOPIC: 'gmail-push' })).toEqual(['MAIL_PUBSUB_TOPIC']);
		expect(pushProblems({})).toEqual(['MAIL_PUBSUB_TOPIC', 'MAIL_PUSH_AUDIENCE', 'MAIL_PUSH_SERVICE_ACCOUNT']);
	});

	it('reads values pasted with quotes, spaces or the full topic URL', () => {
		expect(pushConfig({
			MAIL_PUBSUB_TOPIC: ` "https://pubsub.googleapis.com/v1/${push.topic}" `,
			MAIL_PUSH_AUDIENCE: `'${push.audience}'`,
			MAIL_PUSH_SERVICE_ACCOUNT: ` ${push.account.toUpperCase()} `,
		})).toEqual(push);
	});

	it('accepts only a Google-signed token for this subscription', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Response.json({ keys: [jwk] }, { headers: { 'cache-control': 'max-age=3600' } })));
		await expect(verifyPushToken(push, `Bearer ${token()}`)).resolves.toMatchObject({ email: push.account });
		for (const bad of [
			token({ aud: 'https://evil.example' }), token({ email: 'other@x.iam.gserviceaccount.com' }),
			token({ email_verified: false }), token({ exp: Math.floor(Date.now() / 1000) - 120 }), token({ iss: 'https://evil.example' }),
			`${token().slice(0, -4)}AAAA`, token({}, 'unknown-key'),
		]) await expect(verifyPushToken(push, `Bearer ${bad}`)).rejects.toMatchObject({ status: 401 });
		await expect(verifyPushToken(push, undefined)).rejects.toMatchObject({ status: 401 });
	});

	it('decodes the Gmail notification', () => {
		expect(gmailNotification(pubsubBody({ emailAddress: 'VIP@Example.com', historyId: 99 }))).toEqual({ address: 'vip@example.com', historyId: '99' });
		expect(gmailNotification({ message: { data: 'not json' } })).toBeNull();
		expect(gmailNotification({})).toBeNull();
	});

	it('records the change of a mailbox and refuses forged requests', async () => {
		for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
		const patches = [];
		vi.stubGlobal('fetch', vi.fn(async (url, options) => {
			const parsed = new URL(url);
			if (parsed.hostname === 'www.googleapis.com') return Response.json({ keys: [jwk] });
			patches.push({ query: decodeURIComponent(parsed.search), body: JSON.parse(options.body) });
			return new Response(null, { status: 204 });
		}));
		const ok = response();
		await mailPush({ method: 'POST', headers: { authorization: `Bearer ${token()}` }, body: pubsubBody({ emailAddress: 'vip@example.com', historyId: 5 }) }, ok);
		expect(ok.statusCode).toBe(204);
		expect(patches).toHaveLength(1);
		expect(patches[0].query).toBe('?provider=eq.gmail&address=eq.vip@example.com&select=id,address,encrypted_token,auth_status');
		expect(Date.parse(patches[0].body.pushed_at)).toBeGreaterThan(Date.now() - 5_000);
		const forged = response();
		await mailPush({ method: 'POST', headers: { authorization: `Bearer ${token({ aud: 'x' })}` }, body: pubsubBody({ emailAddress: 'vip@example.com' }) }, forged);
		expect(forged.statusCode).toBe(401);
		expect(patches).toHaveLength(1);
		const get = response();
		await mailPush({ method: 'GET', headers: {} }, get);
		expect(get.statusCode).toBe(405);
	});

	it('starts a watch when missing and renews it only near its end', async () => {
		const calls = [];
		const expiration = Date.now() + 7 * 24 * 3600_000;
		vi.stubGlobal('fetch', vi.fn(async (url, options) => {
			const parsed = new URL(url);
			calls.push(`${options?.method ?? 'GET'} ${parsed.hostname}${parsed.pathname}`);
			if (parsed.pathname.endsWith('/watch')) {
				expect(JSON.parse(options.body)).toEqual({ topicName: push.topic });
				return Response.json({ historyId: '1', expiration: String(expiration) });
			}
			return new Response(null, { status: 204 });
		}));
		const tokenFor = async () => 'access-token';
		const cfg = { key: Buffer.alloc(32) };
		const box = (id, watch) => ({ id: `40000000-0000-4000-8000-0000000000${id}`, address: 'a@example.com', encrypted_token: 'x', watch_topic: push.topic, ...watch });
		const day = 24 * 3600_000;
		expect(await ensureWatch({}, cfg, box('f1', { watch_expires_at: new Date(Date.now() + 3 * day).toISOString() }), push, tokenFor)).toBe(false);
		expect(calls).toEqual([]);
		const missing = box('f2', { watch_expires_at: null, watch_topic: null });
		expect(await ensureWatch({ SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'k' }, cfg, missing, push, tokenFor)).toBe(true);
		expect(calls).toEqual(['POST gmail.googleapis.com/gmail/v1/users/me/watch', 'PATCH database.invalid/rest/v1/supportos_mailboxes']);
		expect(missing.watch_expires_at).toBe(new Date(expiration).toISOString());
		// Ending within a day: renewed; a second try within 10 minutes is skipped.
		calls.length = 0;
		const ending = box('f3', { watch_expires_at: new Date(Date.now() + 3600_000).toISOString() });
		expect(await ensureWatch({ SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'k' }, cfg, ending, push, tokenFor)).toBe(true);
		ending.watch_expires_at = null;
		expect(await ensureWatch({ SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'k' }, cfg, ending, push, tokenFor)).toBe(false);
		expect(calls).toHaveLength(2);
	});
});

describe('Gmail snippets', () => {
	it('are shown as plain text', async () => {
		const { plainSnippet } = await import('./google.js');
		expect(plainSnippet('You&#39;ve been invited &lt;a@b.c&gt; &amp; more&#x21; &bogus;')).toBe("You've been invited <a@b.c> & more! &bogus;");
		expect(plainSnippet(undefined)).toBe('');
	});
});
