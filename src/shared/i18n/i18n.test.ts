import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { en } from "./en";
import {
	formatDate,
	localeTag,
	plural,
	setLocaleForTests,
	t,
	translateMessage,
} from "./index";

afterEach(() => setLocaleForTests("ru"));

describe("i18n", () => {
	it("returns Russian source text by default and fills placeholders", () => {
		expect(t("Сохранить")).toBe("Сохранить");
		expect(t("Биндов: {count}", { count: 3 })).toBe("Биндов: 3");
		expect(localeTag()).toBe("ru-RU");
	});

	it("translates to English and falls back to Russian for unknown text", () => {
		setLocaleForTests("en", en);
		expect(t("Сохранить")).toBe("Save");
		expect(t("Биндов: {count}", { count: 3 })).toBe("Binds: 3");
		expect(t("Строка без перевода")).toBe("Строка без перевода");
		expect(localeTag()).toBe("en-US");
	});

	it("picks plural forms for each language", () => {
		expect(plural(1, "бинд", "бинда", "биндов")).toBe("1 бинд");
		expect(plural(3, "бинд", "бинда", "биндов")).toBe("3 бинда");
		expect(plural(11, "бинд", "бинда", "биндов")).toBe("11 биндов");
		setLocaleForTests("en", { бинд: "bind", биндов: "binds" });
		expect(plural(1, "бинд", "бинда", "биндов")).toBe("1 bind");
		expect(plural(3, "бинд", "бинда", "биндов")).toBe("3 binds");
	});

	it("translates server messages only on an exact match", () => {
		setLocaleForTests("en", en);
		expect(translateMessage("Пароли не совпадают")).toBe(
			"Passwords don't match",
		);
		expect(translateMessage("Неизвестная ошибка 42")).toBe(
			"Неизвестная ошибка 42",
		);
	});

	it("translates templated server messages and their filled-in values", () => {
		setLocaleForTests("en", en);
		expect(translateMessage("Заполните поле «Ник игрока».")).toBe(
			"Fill in the “Ник игрока” field.",
		);
		expect(translateMessage("Тикет T-12: Нужна информация")).toBe(
			"Ticket T-12: Needs info",
		);
		expect(translateMessage("Письмо уже взял(а) Айдар.")).toBe(
			"Айдар has already taken this email.",
		);
		expect(
			translateMessage("Слишком много запросов к ИИ. Повторите через 2 мин."),
		).toBe("Too many AI requests. Try again in 2 min.");
		setLocaleForTests("ru");
		expect(translateMessage("Заполните поле «Ник игрока».")).toBe(
			"Заполните поле «Ник игрока».",
		);
	});

	it("formats dates in the interface language", () => {
		const date = new Date(Date.UTC(2026, 0, 15, 12));
		const options = { day: "numeric", month: "long", timeZone: "UTC" } as const;
		expect(formatDate(date, options)).toBe("15 января");
		setLocaleForTests("en", en);
		expect(formatDate(date, options)).toBe("January 15");
	});
});

// Every literal passed to t() must have an English entry, so a new Russian
// string can't ship without its translation.
function sourceFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return sourceFiles(path);
		return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : [];
	});
}

it("has an English translation for every t() string", () => {
	const root = join(__dirname, "../..");
	const missing = new Set<string>();
	const call = /\b(?:t|tr)\(\s*"((?:[^"\\]|\\.)*)"/g;
	for (const file of sourceFiles(root)) {
		if (file.includes(join("shared", "i18n"))) continue;
		for (const match of readFileSync(file, "utf8").matchAll(call)) {
			const key = JSON.parse(`"${match[1]}"`) as string;
			if (/[А-Яа-яЁё]/.test(key) && !Object.hasOwn(en, key)) missing.add(key);
		}
	}
	expect([...missing]).toEqual([]);
});
