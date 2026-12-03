import { beforeEach, describe, expect, it, vi } from "vitest";

const fetcher = vi.hoisted(() => vi.fn());
vi.mock("./authenticated-fetch", () => ({ authenticatedFetch: fetcher }));

import {
	DEFAULT_LINGVA_ENDPOINT,
	DEFAULT_TRANSLATOR_ENDPOINT,
	useTranslatorStore,
} from "@/store/translator.store";
import {
	TranslatorServiceError,
	translatorService,
} from "./translator.service";

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});

function useProvider(
	provider: "mymemory" | "lingva" | "libretranslate",
	extra: Partial<ReturnType<typeof useTranslatorStore.getState>> = {},
) {
	useTranslatorStore.setState({
		provider,
		endpoint: DEFAULT_TRANSLATOR_ENDPOINT,
		lingvaEndpoint: DEFAULT_LINGVA_ENDPOINT,
		apiKey: "",
		email: "",
		...extra,
	});
}

const lingvaText = (url: string) =>
	decodeURIComponent(new URL(url).pathname.split("/").at(-1) ?? "");

beforeEach(() => {
	fetcher.mockReset();
});

describe("detectLanguage", () => {
	it.each([
		["Привет, как дела?", "ru"],
		["Привіт, як справи? Є питання", "uk"],
		["Καλημέρα", "el"],
		["Grüße aus München", "de"],
		["Dzień dobry, proszę", "pl"],
		["Teşekkür ederim", "tr"],
		["Obrigado, você ajudou", "pt"],
		["Hola, gracias", "es"],
		["Merci beaucoup", "fr"],
		["Ciao, grazie", "it"],
		["こんにちは", "ja"],
		["你好", "zh"],
		["안녕하세요", "ko"],
		["مرحبا", "ar"],
		["Hello there", "en"],
	])("detects %s as %s", (text, language) => {
		expect(translatorService.detectLanguage(text)).toBe(language);
	});
});

describe("translate", () => {
	it("validates text and languages before calling a provider", async () => {
		useProvider("lingva");
		const call = (text: string, from: string, to: string) =>
			translatorService.translate({ text, fromLanguage: from, toLanguage: to });
		await expect(call("  ", "en", "ru")).rejects.toThrow("Text is required");
		await expect(call("Hi", " ", "ru")).rejects.toThrow(
			"Source language is required",
		);
		await expect(call("Hi", "en", "auto")).rejects.toThrow(
			"Target language is required",
		);
		expect(fetcher).not.toHaveBeenCalled();
	});

	it("keeps code, links, e-mails and template fields untouched", async () => {
		useProvider("lingva");
		fetcher.mockImplementation(async (url: string) =>
			json({ translation: `[${lingvaText(url)}]` }),
		);

		const text =
			"Write to help@example.com, open https://site.example/a?b=1 and run `npm ci` for {{player.name}} ##bonus##";
		const result = await translatorService.translate({
			text,
			fromLanguage: "english",
			toLanguage: "ru",
		});

		const sent = lingvaText(fetcher.mock.calls[0][0]);
		for (const fragment of [
			"help@example.com",
			"https://site.example",
			"npm ci",
			"{{player.name}}",
			"##bonus##",
		])
			expect(sent).not.toContain(fragment);
		expect(result).toEqual({
			text: `[${text}]`,
			fromLanguage: "en",
			toLanguage: "ru",
			model: "Lingva Free",
		});
	});

	it("rejects a translation that drops a protected fragment when asked", async () => {
		useProvider("lingva");
		fetcher.mockResolvedValue(json({ translation: "без ссылки" }));
		await expect(
			translatorService.translate(
				{
					text: "see https://site.example",
					fromLanguage: "en",
					toLanguage: "ru",
				},
				{ requireIntact: true },
			),
		).rejects.toThrow("Translation modified a protected fragment");
	});

	it("splits long MyMemory text between words and keeps the spaces", async () => {
		useProvider("mymemory", { email: " ops@example.com ", apiKey: " key " });
		const sent: string[] = [];
		fetcher.mockImplementation(async (url: string) => {
			const q = new URL(url).searchParams.get("q") ?? "";
			sent.push(q);
			return json({ responseStatus: 200, responseData: { translatedText: q } });
		});

		const words = Array.from({ length: 80 }, (_, index) => `слово${index}`);
		const text = words.join(" ");
		const result = await translatorService.translate({
			text,
			fromLanguage: "auto",
			toLanguage: "en",
		});

		expect(sent.length).toBeGreaterThan(1);
		for (const chunk of sent) {
			expect(new TextEncoder().encode(chunk).length).toBeLessThanOrEqual(450);
			expect(chunk).toBe(chunk.trim());
			for (const piece of chunk.split(" ")) expect(words).toContain(piece);
		}
		expect(result.text).toBe(text);
		expect(result.fromLanguage).toBe("ru");
		const params = new URL(fetcher.mock.calls[0][0]).searchParams;
		expect(params.get("langpair")).toBe("ru|en");
		expect(params.get("de")).toBe("ops@example.com");
		expect(params.get("key")).toBe("key");
	});

	it("splits a single oversized word by character as a last resort", async () => {
		useProvider("mymemory");
		fetcher.mockImplementation(async (url: string) =>
			json({
				responseStatus: 200,
				responseData: {
					translatedText: new URL(url).searchParams.get("q"),
				},
			}),
		);
		const text = "я".repeat(300);
		const result = await translatorService.translate({
			text,
			fromLanguage: "ru",
			toLanguage: "en",
		});
		expect(fetcher).toHaveBeenCalledTimes(2);
		expect(result.text).toBe(text);
	});

	it("reports MyMemory quota errors with their status", async () => {
		useProvider("mymemory");
		fetcher.mockResolvedValue(
			json({ responseStatus: 429, responseDetails: "Quota exceeded" }),
		);
		const error = await translatorService
			.translate({ text: "Hi", fromLanguage: "en", toLanguage: "ru" })
			.catch((reason: unknown) => reason);
		expect(error).toBeInstanceOf(TranslatorServiceError);
		expect(error).toMatchObject({ message: "Quota exceeded", status: 429 });
	});

	it("sends JSON to the built-in LibreTranslate proxy", async () => {
		useProvider("libretranslate", { apiKey: "secret" });
		fetcher.mockResolvedValue(json({ translatedText: "Привет" }));
		const result = await translatorService.translate(
			{ text: "Hello", fromLanguage: "auto", toLanguage: "ru" },
			{ detectAtProvider: true },
		);
		const [url, init] = fetcher.mock.calls[0];
		expect(url).toBe("/api/translator/translate");
		expect(JSON.parse(init.body)).toEqual({
			text: "Hello",
			source: "auto",
			target: "ru",
			format: "text",
			apiKey: "secret",
		});
		expect(result).toMatchObject({
			text: "Привет",
			fromLanguage: "auto",
			model: "LibreTranslate Built-In",
		});
	});

	it("sends form data to a custom LibreTranslate server", async () => {
		useProvider("libretranslate", {
			endpoint: "https://lt.example/",
			apiKey: "k",
		});
		fetcher.mockResolvedValue(json({ translated_text: "Hallo" }));
		const result = await translatorService.translate({
			text: "Hello",
			fromLanguage: "en",
			toLanguage: "de",
		});
		const [url, init] = fetcher.mock.calls[0];
		expect(url).toBe("https://lt.example/translate");
		expect(init.body).toBeInstanceOf(FormData);
		expect(Object.fromEntries(init.body)).toEqual({
			q: "Hello",
			source: "en",
			target: "de",
			format: "text",
			api_key: "k",
		});
		expect(result).toMatchObject({ text: "Hallo", model: "LibreTranslate" });
	});

	it("maps authorization failures and network errors", async () => {
		useProvider("libretranslate");
		fetcher.mockResolvedValueOnce(json({ error: "nope" }, 403));
		await expect(
			translatorService.translate({
				text: "Hi",
				fromLanguage: "en",
				toLanguage: "ru",
			}),
		).rejects.toMatchObject({
			message: "Translator API key is required or invalid.",
			status: 403,
		});

		fetcher.mockRejectedValueOnce(new TypeError("Failed to fetch"));
		await expect(
			translatorService.translate({
				text: "Hi",
				fromLanguage: "en",
				toLanguage: "ru",
			}),
		).rejects.toMatchObject({ message: "Failed to fetch" });

		fetcher.mockResolvedValueOnce(json({ error: "Bad language" }, 400));
		await expect(
			translatorService.translate({
				text: "Hi",
				fromLanguage: "en",
				toLanguage: "xx",
			}),
		).rejects.toMatchObject({ message: "Bad language", status: 400 });
	});
});

describe("getLanguages", () => {
	it("uses the fallback list for MyMemory", async () => {
		useProvider("mymemory");
		expect(await translatorService.getLanguages()).toBe(
			translatorService.getFallbackLanguages(),
		);
		expect(fetcher).not.toHaveBeenCalled();
	});

	it("normalises Lingva languages and falls back when the list is empty", async () => {
		useProvider("lingva", { lingvaEndpoint: "https://lingva.example//" });
		fetcher.mockResolvedValueOnce(
			json({ languages: [{ code: "ru", name: "Russian" }, { code: " " }] }),
		);
		expect(await translatorService.getLanguages()).toEqual([
			{ code: "ru", name: "Russian" },
		]);
		expect(fetcher.mock.calls[0][0]).toBe(
			"https://lingva.example/api/v1/languages/target",
		);

		fetcher.mockResolvedValueOnce(json([]));
		expect(await translatorService.getLanguages()).toBe(
			translatorService.getFallbackLanguages(),
		);
	});

	it("requires a non-empty LibreTranslate list", async () => {
		useProvider("libretranslate");
		fetcher.mockResolvedValueOnce(
			json([{ code: "en", name: "English", targets: ["ru"] }]),
		);
		expect(await translatorService.getLanguages()).toEqual([
			{ code: "en", name: "English", targets: ["ru"] },
		]);

		fetcher.mockResolvedValueOnce(json([]));
		await expect(translatorService.getLanguages()).rejects.toThrow(
			"Translator returned an empty language list",
		);
		fetcher.mockResolvedValueOnce(json({ not: "a list" }));
		await expect(translatorService.getLanguages()).rejects.toThrow(
			"Translator returned an invalid language list",
		);
	});
});
