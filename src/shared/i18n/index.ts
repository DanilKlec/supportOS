/**
 * Interface language. Russian is the source language: every string in the
 * code is written in Russian and passed through `t()`. English comes from a
 * dictionary keyed by the Russian text, so a string without a translation
 * still shows (in Russian) instead of a blank or a key.
 *
 * The language is chosen per agent: it is kept in localStorage for an instant
 * start and in the agent's account (user_metadata.ui_locale) so it follows
 * them to another device. Switching reloads the page, which lets module-level
 * labels, Intl formatters and cached data pick up the new language at once.
 */

export type Locale = "ru" | "en";

export const LOCALES: ReadonlyArray<{ code: Locale; label: string }> = [
	{ code: "ru", label: "Русский" },
	{ code: "en", label: "English" },
];

export const DEFAULT_LOCALE: Locale = "ru";
export const LOCALE_STORAGE_KEY = "supportos-ui-locale";

type Dictionary = Record<string, string>;

function isLocale(value: unknown): value is Locale {
	return value === "ru" || value === "en";
}

function readStoredLocale(): Locale | undefined {
	try {
		const stored =
			typeof window !== "undefined"
				? window.localStorage.getItem(LOCALE_STORAGE_KEY)
				: null;
		return isLocale(stored) ? stored : undefined;
	} catch {
		return undefined;
	}
}

const storedLocale = readStoredLocale();
let currentLocale: Locale = storedLocale ?? DEFAULT_LOCALE;
let dictionary: Dictionary = {};

export function getLocale(): Locale {
	return currentLocale;
}

/** BCP 47 tag for Intl and toLocale* calls. */
export function localeTag(locale: Locale = currentLocale): string {
	return locale === "en" ? "en-US" : "ru-RU";
}

/**
 * Loads the dictionary of the stored language. Call before the first render:
 * strings computed at module level or during render read it synchronously.
 */
export async function initI18n(): Promise<void> {
	if (typeof document !== "undefined")
		document.documentElement.lang = currentLocale;
	if (currentLocale === "en") {
		try {
			const { en } = await import("./en");
			dictionary = en;
		} catch {
			// A failed chunk load keeps the interface usable in Russian.
			dictionary = {};
		}
	}
}

/** Test and tooling hook: set the language and its dictionary directly. */
export function setLocaleForTests(locale: Locale, words: Dictionary = {}) {
	currentLocale = locale;
	dictionary = locale === "en" ? words : {};
}

type Vars = Record<string, string | number | null | undefined>;

function interpolate(text: string, vars?: Vars): string {
	if (!vars) return text;
	return text.replace(/\{(\w+)\}/g, (match, name: string) => {
		const value = vars[name];
		return value === undefined || value === null ? match : String(value);
	});
}

/**
 * Translates a Russian interface string. `{name}` placeholders are filled
 * from `vars` in either language.
 */
export function t(text: string, vars?: Vars): string {
	const translated = currentLocale === "en" ? (dictionary[text] ?? text) : text;
	return interpolate(translated, vars);
}

/** True when the string has an English translation (used by tooling/tests). */
export function hasTranslation(text: string): boolean {
	return Object.hasOwn(dictionary, text);
}

/**
 * Translates a message that came from the server or a thrown Error. Only an
 * exact dictionary match is translated; anything else is shown as received.
 */
export function translateMessage(message: string): string {
	if (currentLocale !== "en") return message;
	if (Object.hasOwn(dictionary, message)) return dictionary[message];
	return translatePattern(message) ?? message;
}

type MessagePattern = { match: RegExp; names: string[]; template: string };
let patterns: { source: Dictionary; list: MessagePattern[] } | undefined;

/** Dictionary keys with `{name}` placeholders, as anchored regular expressions. */
function messagePatterns(): MessagePattern[] {
	if (patterns?.source === dictionary) return patterns.list;
	const list: MessagePattern[] = [];
	for (const [key, template] of Object.entries(dictionary)) {
		if (!/\{\w+\}/.test(key)) continue;
		const names: string[] = [];
		const source = key
			.split(/(\{\w+\})/)
			.map((part) => {
				const name = /^\{(\w+)\}$/.exec(part)?.[1];
				if (!name) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
				names.push(name);
				return "([\\s\\S]+?)";
			})
			.join("");
		list.push({ match: new RegExp(`^${source}$`), names, template });
	}
	// Longer keys first, so the most specific pattern wins.
	list.sort((a, b) => b.match.source.length - a.match.source.length);
	patterns = { source: dictionary, list };
	return list;
}

/**
 * A server message built from a template ("Заполните поле «{label}».") is
 * translated by its dictionary pattern; the filled-in values are translated
 * too when the dictionary knows them (a field label, a ticket status).
 */
function translatePattern(message: string): string | undefined {
	for (const { match, names, template } of messagePatterns()) {
		const found = match.exec(message);
		if (!found) continue;
		const vars: Vars = {};
		names.forEach((name, index) => {
			const value = found[index + 1];
			vars[name] = Object.hasOwn(dictionary, value) ? dictionary[value] : value;
		});
		return interpolate(template, vars);
	}
	return undefined;
}

/**
 * Display text for a value that comes as data (server meta, shared constants):
 * translated on an exact dictionary match, the value itself otherwise.
 */
export function tv<T extends string | null | undefined>(value: T): T {
	return (typeof value === "string" ? translateMessage(value) : value) as T;
}

const ruPlural = new Intl.PluralRules("ru-RU");
const enPlural = new Intl.PluralRules("en-US");

/**
 * Noun form for a count, without the number. Russian takes three forms (1, 2–4,
 * 5+); English takes the translations of the "one" and "many" forms.
 */
export function pluralForm(
	count: number,
	one: string,
	few: string,
	many: string,
): string {
	if (currentLocale === "en")
		return enPlural.select(count) === "one" ? t(one) : t(many);
	const rule = ruPlural.select(count);
	return rule === "one" ? one : rule === "few" ? few : many;
}

/** "<count> <form>" in the current language. */
export function plural(
	count: number,
	one: string,
	few: string,
	many: string,
): string {
	return `${count} ${pluralForm(count, one, few, many)}`;
}

export function formatDate(
	value: Date | string | number,
	options?: Intl.DateTimeFormatOptions,
): string {
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) return "";
	return date.toLocaleDateString(localeTag(), options);
}

export function formatDateTime(
	value: Date | string | number,
	options?: Intl.DateTimeFormatOptions,
): string {
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) return "";
	return date.toLocaleString(localeTag(), options);
}

export function formatNumber(
	value: number,
	options?: Intl.NumberFormatOptions,
): string {
	return value.toLocaleString(localeTag(), options);
}

let remoteSaver: ((locale: Locale) => Promise<void>) | undefined;

/** The auth layer registers how to save the language to the agent's account. */
export function registerLocaleSaver(save: (locale: Locale) => Promise<void>) {
	remoteSaver = save;
}

function storeLocale(locale: Locale) {
	try {
		window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
	} catch {
		// Private mode: the account copy still carries the choice.
	}
}

/** Switches the interface language for this agent and reloads the page. */
export async function changeLocale(locale: Locale): Promise<void> {
	if (!isLocale(locale) || locale === currentLocale) return;
	storeLocale(locale);
	try {
		await remoteSaver?.(locale);
	} catch {
		// The local choice applies now; the account copy is retried next switch.
	}
	window.location.reload();
}

/**
 * Applies the language saved in the agent's account on a device where the
 * agent has not chosen one yet. Returns true when the page is reloading.
 */
export function adoptAccountLocale(value: unknown): boolean {
	if (storedLocale || !isLocale(value) || value === currentLocale) return false;
	storeLocale(value);
	window.location.reload();
	return true;
}
