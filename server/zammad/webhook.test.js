import { createHmac } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import { sealSecret } from './client.js';
import { handleWebhook } from './index.js';

const mock = vi.hoisted(() => ({ syncTicket: vi.fn() }));
vi.mock('./sync.js', async (load) => ({ ...await load(), syncTicket: mock.syncTicket }));

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	mock.syncTicket.mockReset();
});

test('retries a failed signed delivery and skips it only after a successful copy', async () => {
	const env = { SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test-only' };
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
	vi.stubEnv('ZAMMAD_ENCRYPTION_KEY', '');
	const secret = 'test webhook key';
	const settings = {
		base_url: 'https://tickets.invalid',
		token_sealed: sealSecret(env, 'zammad-api-test', 'zammad-token'),
		webhook_secret_sealed: sealSecret(env, secret, 'zammad-webhook'),
	};
	let delivery;
	vi.stubGlobal('fetch', async (input, options) => {
		const table = new URL(input).pathname.split('/').at(-1);
		if (table === 'supportos_zammad_settings') return Response.json([settings]);
		expect(table).toBe('supportos_zammad_deliveries');
		if (options.method === 'GET') return Response.json(delivery ? [delivery] : []);
		const data = JSON.parse(options.body);
		delivery = Array.isArray(data) ? data[0] : data;
		return new Response(null, { status: 204 });
	});
	mock.syncTicket.mockRejectedValueOnce(new Error('temporary storage failure')).mockResolvedValue(undefined);
	const body = '{"ticket":{"id":71}}';
	const signature = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
	const send = async (signed) => {
		const res = { setHeader() {}, end(text) { this.body = JSON.parse(text); } };
		await handleWebhook({ method: 'POST', rawBody: body, headers: { 'x-zammad-delivery': 'retry-me', 'x-hub-signature-256': signed } }, res);
		return { status: res.statusCode, body: res.body };
	};

	expect((await send('sha256=invalid')).status).toBe(401);
	expect((await send(signature)).status).toBe(502);
	expect(delivery).toMatchObject({ id: 'retry-me', ticket_id: 71, ok: false });
	expect((await send(signature)).status).toBe(200);
	expect(delivery).toMatchObject({ id: 'retry-me', ticket_id: 71, ok: true, note: '' });
	expect(await send(signature)).toEqual({ status: 200, body: { ok: true, duplicate: true } });
	expect(mock.syncTicket).toHaveBeenCalledTimes(2);
});
