import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authorize: vi.fn() }));
vi.mock("../_auth.js", () => ({ authorize: mocks.authorize }));

const { default: handler, fetchGoogleSheet, readTargetUrl } = await import(
	"./fetch.js"
);

function googleResponse(status, { headers = {}, body = "" } = {}) {
	return new Response(status >= 300 && status < 400 ? null : body, {
		status,
		headers,
	});
}

function mockResponse() {
	const response = {
		headers: {},
		statusCode: 0,
		body: undefined,
		setHeader(name, value) {
			this.headers[name.toLowerCase()] = value;
		},
		status(code) {
			this.statusCode = code;
			return this;
		},
		send(body) {
			this.body = body;
			return this;
		},
	};
	return response;
}

const sheetUrl = "https://docs.google.com/spreadsheets/d/abc/export?format=csv";

describe("readTargetUrl", () => {
	it("accepts Google Sheets over HTTPS only", () => {
		expect(readTargetUrl({ query: { url: sheetUrl } }).hostname).toBe(
			"docs.google.com",
		);
		for (const url of [
			"http://docs.google.com/spreadsheets/d/abc",
			"https://docs.google.com:8443/spreadsheets/d/abc",
			"https://evil.example/spreadsheets/d/abc",
			"https://docs.google.com.evil.example/x",
			"not a url",
		]) {
			expect(() => readTargetUrl({ query: { url } })).toThrow();
		}
	});
});

describe("fetchGoogleSheet", () => {
	it("follows redirects that stay on Google", async () => {
		const fetchImpl = vi
			.fn()
			.mockResolvedValueOnce(
				googleResponse(307, {
					headers: {
						location: "https://doc-0s-sheets.googleusercontent.com/export/x",
					},
				}),
			)
			.mockResolvedValueOnce(
				googleResponse(200, {
					headers: { "content-type": "text/csv" },
					body: "a,b\n1,2",
				}),
			);

		const sheet = await fetchGoogleSheet(new URL(sheetUrl), fetchImpl);

		expect(sheet.status).toBe(200);
		expect(sheet.contentType).toBe("text/csv");
		expect(Buffer.from(sheet.bytes).toString()).toBe("a,b\n1,2");
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(fetchImpl.mock.calls[0][1]).toMatchObject({ redirect: "manual" });
	});

	it("refuses a redirect away from Google", async () => {
		const fetchImpl = vi.fn().mockResolvedValue(
			googleResponse(302, {
				headers: { location: "http://169.254.169.254/latest/meta-data" },
			}),
		);

		await expect(
			fetchGoogleSheet(new URL(sheetUrl), fetchImpl),
		).rejects.toMatchObject({ status: 502 });
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it("stops after too many redirects", async () => {
		const fetchImpl = vi.fn().mockImplementation(async () =>
			googleResponse(302, { headers: { location: sheetUrl } }),
		);

		await expect(
			fetchGoogleSheet(new URL(sheetUrl), fetchImpl),
		).rejects.toMatchObject({ status: 502 });
		expect(fetchImpl).toHaveBeenCalledTimes(6);
	});

	it("rejects a sheet larger than 10 MB", async () => {
		const declared = vi.fn().mockResolvedValue(
			googleResponse(200, { headers: { "content-length": "20000000" } }),
		);
		await expect(
			fetchGoogleSheet(new URL(sheetUrl), declared),
		).rejects.toMatchObject({ status: 413 });

		const streamed = vi
			.fn()
			.mockResolvedValue(
				googleResponse(200, { body: new Uint8Array(10 * 1024 * 1024 + 1) }),
			);
		await expect(
			fetchGoogleSheet(new URL(sheetUrl), streamed),
		).rejects.toMatchObject({ status: 413 });
	});
});

describe("handler", () => {
	beforeEach(() => {
		mocks.authorize.mockReset().mockResolvedValue(true);
	});

	it("answers without CORS headers and sandboxes the proxied page", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			googleResponse(200, {
				headers: { "content-type": "text/html" },
				body: "<html></html>",
			}),
		);
		const response = mockResponse();

		await handler({ method: "GET", query: { url: sheetUrl } }, response);

		expect(response.statusCode).toBe(200);
		expect(response.headers["access-control-allow-origin"]).toBeUndefined();
		expect(response.headers["content-security-policy"]).toContain("sandbox");
		expect(response.headers["cache-control"]).toBe("no-store");
		fetchSpy.mockRestore();
	});

	it("rejects a non-Google address before fetching", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		const response = mockResponse();

		await handler(
			{ method: "GET", query: { url: "https://evil.example/sheet" } },
			response,
		);

		expect(response.statusCode).toBe(400);
		expect(fetchSpy).not.toHaveBeenCalled();
		fetchSpy.mockRestore();
	});

	it("stops when the caller is not signed in", async () => {
		mocks.authorize.mockResolvedValue(false);
		const fetchSpy = vi.spyOn(globalThis, "fetch");

		await handler({ method: "GET", query: { url: sheetUrl } }, mockResponse());

		expect(fetchSpy).not.toHaveBeenCalled();
		fetchSpy.mockRestore();
	});
});
