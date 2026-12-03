import { beforeEach, describe, expect, it, vi } from "vitest";

const fetcher = vi.hoisted(() => vi.fn());
vi.mock("./authenticated-fetch", () => ({ authenticatedFetch: fetcher }));

import { mailService } from "./mail.service";

const reply = (status: number, body: unknown) => ({
	ok: status >= 200 && status < 300,
	status,
	json: async () => body,
});

beforeEach(() => {
	vi.resetAllMocks();
	fetcher.mockResolvedValue(reply(200, { ok: true }));
});

describe("mailService", () => {
	it("reads with a bounded GET and encodes every query value", async () => {
		fetcher.mockResolvedValue(reply(200, { rows: [], next: null }));
		await expect(
			mailService.folder("box-1", "INBOX", "from:a@b.c & x", "p2"),
		).resolves.toEqual({ rows: [], next: null });

		const [url, init] = fetcher.mock.calls[0];
		const parsed = new URL(url, "https://app.example");
		expect(parsed.pathname).toBe("/api/mail");
		expect(Object.fromEntries(parsed.searchParams)).toEqual({
			action: "folder",
			box: "box-1",
			label: "INBOX",
			q: "from:a@b.c & x",
			page: "p2",
		});
		expect(init.method).toBeUndefined();
		expect(init.body).toBeUndefined();
		expect(init.signal).toBeInstanceOf(AbortSignal);
	});

	it("aborts a read when the caller's signal aborts", async () => {
		const controller = new AbortController();
		await mailService.thread("box", "t1", "", controller.signal);
		const { signal } = fetcher.mock.calls[0][1];
		expect(signal.aborted).toBe(false);
		controller.abort();
		expect(signal.aborted).toBe(true);
	});

	it("writes with a JSON POST and no timer", async () => {
		const draft = {
			to: "client@example.com",
			cc: "",
			bcc: "",
			subject: "Тема",
			text: "Текст",
			attachments: [],
		};
		await mailService.send("box", draft);

		const [url, init] = fetcher.mock.calls[0];
		expect(url).toBe("/api/mail?action=send&box=box");
		expect(init).toEqual({
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(draft),
		});
	});

	it("spreads label changes into the thread change request", async () => {
		await mailService.change("box", "t1", "labels", undefined, "INBOX", {
			add: ["L1"],
			remove: ["L2"],
		});
		expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
			id: "t1",
			operation: "labels",
			source: "INBOX",
			add: ["L1"],
			remove: ["L2"],
		});
	});

	it("passes the template offset as a string", async () => {
		await mailService.templates("box", "personal", "", 40);
		const params = new URL(fetcher.mock.calls[0][0], "https://app.example")
			.searchParams;
		expect(params.get("offset")).toBe("40");
		expect(params.get("scope")).toBe("personal");
	});

	it("surfaces the server error with its code and HTTP status", async () => {
		fetcher.mockResolvedValue(
			reply(409, { error: "Подключите ящик заново.", code: "reconnect" }),
		);
		await expect(mailService.stats()).rejects.toMatchObject({
			message: "Подключите ящик заново.",
			code: "reconnect",
			status: 409,
		});
	});

	it("falls back to a generic message when the error body is not JSON", async () => {
		fetcher.mockResolvedValue({
			ok: false,
			status: 502,
			json: async () => {
				throw new SyntaxError("Unexpected token <");
			},
		});
		await expect(mailService.list()).rejects.toMatchObject({
			message: "Не удалось загрузить почту.",
			status: 502,
		});
	});
});
