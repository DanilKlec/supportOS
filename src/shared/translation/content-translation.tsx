/**
 * Short text people wrote (ticket titles, subjects, tags) is shown in the
 * interface language: Russian text is translated for agents who chose English.
 *
 * Message bodies (letters and messages from players) are always shown as the
 * player wrote them, with buttons that translate them into Russian or English.
 *
 * Translations go through the translator chosen in the translator settings,
 * run a few at a time, and are kept in localStorage so a board full of cards
 * is translated once, not on every visit.
 */
import { useQuery } from "@tanstack/react-query";
import { Languages } from "lucide-react";
import { type ReactNode, useState } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { translatorService } from "@/services/translator.service";
import { getLocale, t } from "@/shared/i18n";
import "./content-translation.css";

const cyrillic = /[А-Яа-яЁё]/;
const STORAGE_KEY = "supportos-content-translations:v1";
const MAX_STORED = 600;
const MAX_LENGTH = 6000;
const PARALLEL = 3;

export const useContentTranslationStore = create<{
	enabled: boolean;
	setEnabled: (enabled: boolean) => void;
}>()(
	persist(
		(set) => ({ enabled: true, setEnabled: (enabled) => set({ enabled }) }),
		{ name: "supportos-content-translation" },
	),
);

/** Whether this text should be shown translated for the current agent. */
export function needsTranslation(
	text: string | null | undefined,
	locale = getLocale(),
): text is string {
	return Boolean(text?.trim()) && locale === "en" && cyrillic.test(text ?? "");
}

function readStore(): Record<string, string> {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		const parsed = raw ? (JSON.parse(raw) as unknown) : {};
		return parsed && typeof parsed === "object"
			? (parsed as Record<string, string>)
			: {};
	} catch {
		return {};
	}
}

function remember(key: string, value: string) {
	try {
		const stored = readStore();
		delete stored[key];
		stored[key] = value;
		const keys = Object.keys(stored);
		for (const old of keys.slice(0, Math.max(0, keys.length - MAX_STORED)))
			delete stored[old];
		localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
	} catch {
		// Storage full or blocked: the translation still shows this time.
	}
}

let running = 0;
const waiting: Array<() => void> = [];
async function slot<T>(work: () => Promise<T>): Promise<T> {
	if (running >= PARALLEL)
		await new Promise<void>((resolve) => waiting.push(resolve));
	running += 1;
	try {
		return await work();
	} finally {
		running -= 1;
		waiting.shift()?.();
	}
}

const pending = new Map<string, Promise<string>>();

/** Translates text (once per text and language), keeping it for next time. */
export function translateContent(
	text: string,
	target = "en",
	from = "ru",
): Promise<string> {
	const source = text.slice(0, MAX_LENGTH);
	const key =
		from === "ru" ? `${target}:${source}` : `${from}>${target}:${source}`;
	const stored = readStore()[key];
	if (stored !== undefined) return Promise.resolve(stored);
	const inflight = pending.get(key);
	if (inflight) return inflight;
	const job = slot(() =>
		translatorService.translate(
			{ text: source, fromLanguage: from, toLanguage: target },
			{ requireIntact: false, detectAtProvider: from === "auto" },
		),
	)
		.then(({ text: translated }) => {
			remember(key, translated);
			return translated;
		})
		.finally(() => pending.delete(key));
	pending.set(key, job);
	return job;
}

/**
 * The text as the agent should read it. While the translation loads, or if it
 * fails, the original is returned.
 */
export function useContentTranslation(text: string | null | undefined) {
	const enabled = useContentTranslationStore((state) => state.enabled);
	const wanted = enabled && needsTranslation(text);
	const query = useQuery({
		queryKey: ["content-translation", text],
		queryFn: () => translateContent(text ?? ""),
		enabled: wanted,
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: 30 * 60_000,
		retry: 1,
	});
	return {
		text: wanted && query.data ? query.data : (text ?? ""),
		translated: wanted && Boolean(query.data),
		loading: wanted && query.isLoading,
		failed: wanted && query.isError,
		wanted,
	};
}

/** Short text such as a title or subject, translated in place. */
export function TranslatedText({ text }: { text: string | null | undefined }) {
	const shown = useContentTranslation(text);
	return (
		<span
			lang={shown.translated ? "en" : undefined}
			title={shown.translated ? (text ?? undefined) : undefined}
		>
			{shown.text}
		</span>
	);
}

export type ReadingLanguage = "ru" | "en";

const READING_LANGUAGES: ReadingLanguage[] = ["ru", "en"];

/** Languages a message can be translated into, the interface language first. */
export function translationTargets(
	text: string | null | undefined,
	locale = getLocale(),
): ReadingLanguage[] {
	if (!text?.trim()) return [];
	const first: ReadingLanguage = locale === "en" ? "en" : "ru";
	const ordered = [
		first,
		...READING_LANGUAGES.filter((code) => code !== first),
	];
	// Text that is already Russian needs no Russian translation.
	return ordered.filter((code) => !(code === "ru" && cyrillic.test(text)));
}

const targetLabels: Record<ReadingLanguage, string> = {
	ru: "На русский",
	en: "На английский",
};

/** Normalises text for a "the translation changed nothing" check. */
const sameText = (a: string, b: string) =>
	a.replace(/\s+/g, " ").trim().toLowerCase() ===
	b.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * A message body as the player wrote it, with buttons that translate it into
 * Russian or English. `children` is the original as it is normally rendered
 * (links, HTML); `text` is its plain text, which is what gets translated.
 */
export function TranslatedBlock({
	text,
	children,
}: {
	text: string | null | undefined;
	children: ReactNode;
}) {
	const [target, setTarget] = useState<ReadingLanguage | null>(null);
	const source = text ?? "";
	const query = useQuery({
		queryKey: ["content-translation", "auto", target, source],
		queryFn: () => translateContent(source, target ?? "en", "auto"),
		enabled: Boolean(target && source.trim()),
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: 30 * 60_000,
		retry: 1,
	});
	const targets = translationTargets(source);
	if (!targets.length) return <>{children}</>;
	const translated = target && query.data !== undefined ? query.data : null;
	const unchanged = translated !== null && sameText(translated, source);
	const loading = Boolean(target) && query.isLoading;
	const status = loading
		? t("Перевожу…")
		: target && query.isError
			? t("Не удалось перевести")
			: unchanged
				? t("Текст уже на этом языке")
				: "";
	// The buttons never move: the same set in the same order, the chosen one
	// pressed. What is happening is said after them.
	const choices: Array<{ code: ReadingLanguage | null; label: string }> = [
		{ code: null, label: t("Оригинал") },
		...targets.map((code) => ({ code, label: t(targetLabels[code]) })),
	];
	return (
		<>
			{translated !== null && !unchanged ? (
				<span className="content-translation-text" lang={target ?? undefined}>
					{translated}
				</span>
			) : loading ? (
				<span className="content-translation-pending">{children}</span>
			) : (
				children
			)}
			<span className="content-translation-note">
				<Languages size={12} aria-hidden="true" />
				<span
					className="content-translation-switch"
					role="group"
					aria-label={t("Язык текста")}
				>
					{choices.map((choice) => (
						<button
							key={choice.code ?? "original"}
							type="button"
							aria-pressed={target === choice.code}
							onClick={() => setTarget(choice.code)}
						>
							{choice.label}
						</button>
					))}
				</span>
				{status && (
					<span className="content-translation-status" role="status">
						{status}
					</span>
				)}
			</span>
		</>
	);
}
