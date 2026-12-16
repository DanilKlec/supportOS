/**
 * What people wrote (ticket titles, letters, notes) is shown in the interface
 * language. Today that means Russian text is translated for agents who chose
 * English; the original stays one click away.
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

/** Translates text into English (once per text), keeping it for next time. */
export function translateContent(text: string, target = "en"): Promise<string> {
	const source = text.slice(0, MAX_LENGTH);
	const key = `${target}:${source}`;
	const stored = readStore()[key];
	if (stored !== undefined) return Promise.resolve(stored);
	const inflight = pending.get(key);
	if (inflight) return inflight;
	const job = slot(() =>
		translatorService.translate(
			{ text: source, fromLanguage: "ru", toLanguage: target },
			{ requireIntact: false },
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

/**
 * A message body: translated text with a switch back to the original.
 * `children` is the original as it is normally rendered (links, HTML).
 */
export function TranslatedBlock({
	text,
	children,
}: {
	text: string | null | undefined;
	children: ReactNode;
}) {
	const shown = useContentTranslation(text);
	const [original, setOriginal] = useState(false);
	if (!shown.wanted) return <>{children}</>;
	return (
		<>
			{shown.translated && !original ? (
				<span className="content-translation-text" lang="en">
					{shown.text}
				</span>
			) : (
				children
			)}
			<span className="content-translation-note">
				<Languages size={12} aria-hidden="true" />
				{shown.loading
					? t("Перевожу…")
					: shown.failed
						? t("Не удалось перевести")
						: t("Переведено с русского")}
				{shown.translated && (
					<button type="button" onClick={() => setOriginal(!original)}>
						{original ? t("Показать перевод") : t("Показать оригинал")}
					</button>
				)}
			</span>
		</>
	);
}
