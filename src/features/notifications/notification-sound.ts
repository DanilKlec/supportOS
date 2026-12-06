import { useEffect, useState } from "react";
import { t } from "@/shared/i18n";

// Keep the sound setting already used by the chat workspace.
const key = "supportos:chatwoot:sound";
const choiceKey = "supportos:notification-sounds";
const changed = "supportos:notification-sound-changed";
let audio: AudioContext | undefined;
let lastChime = -Infinity;
let enabledInMemory = true;

export const soundSources = ["chat", "mail", "ticket", "team"] as const;
export type SoundSource = (typeof soundSources)[number];

// Recorded sounds, loudness-matched and served from /sounds/notifications.
// Sources and licenses (CC BY-SA 4.0, CC0, Apache 2.0) are in NOTICE.txt there.
const presets = {
	message: () => t("Сообщение"),
	mail: () => t("Письмо"),
	info: () => t("Информация"),
	question: () => t("Вопрос"),
	success: () => t("Успех"),
	complete: () => t("Готово"),
	login: () => t("Вход"),
	device: () => t("Подключение"),
	signal: () => t("Сигнал"),
	bell: () => t("Колокольчик"),
	soft: () => t("Мягкий"),
	argon: () => "Argon",
	hojus: () => "Hojus",
	spica: () => "Spica",
	tinkerbell: () => "Tinkerbell",
	adara: () => "Adara",
	helium: () => "Helium",
} as const;

export type SoundPreset = keyof typeof presets | "none";
export const soundPresets = [
	...(Object.keys(presets) as SoundPreset[]),
	"none",
] as const;

export function soundPresetLabel(preset: SoundPreset) {
	return preset === "none" ? t("Без звука") : presets[preset]();
}

export function soundUrl(preset: Exclude<SoundPreset, "none">) {
	return `/sounds/notifications/${preset}.mp3`;
}

export type SoundChoices = Record<SoundSource, SoundPreset> & {
	/** 0–100. */
	volume: number;
};

export const defaultSoundChoices: SoundChoices = {
	chat: "message",
	mail: "mail",
	ticket: "info",
	team: "success",
	volume: 70,
};

let choicesInMemory = defaultSoundChoices;

export function soundChoices(): SoundChoices {
	try {
		const saved = JSON.parse(localStorage.getItem(choiceKey) ?? "null");
		if (!saved || typeof saved !== "object") return choicesInMemory;
		const result = { ...defaultSoundChoices };
		for (const source of soundSources)
			if (soundPresets.includes(saved[source])) result[source] = saved[source];
		if (typeof saved.volume === "number" && Number.isFinite(saved.volume))
			result.volume = Math.min(100, Math.max(0, Math.round(saved.volume)));
		return result;
	} catch {
		return choicesInMemory;
	}
}

export function soundEnabled() {
	try {
		return localStorage.getItem(key) !== "off";
	} catch {
		return enabledInMemory;
	}
}

function useSoundSync<T>(read: () => T) {
	const [value, setValue] = useState(read);
	useEffect(() => {
		const sync = () => setValue(read());
		window.addEventListener(changed, sync);
		window.addEventListener("storage", sync);
		return () => {
			window.removeEventListener(changed, sync);
			window.removeEventListener("storage", sync);
		};
	}, [read]);
	return value;
}

export function useNotificationSound() {
	const enabled = useSoundSync(soundEnabled);
	return [
		enabled,
		(value: boolean) => {
			enabledInMemory = value;
			try {
				localStorage.setItem(key, value ? "on" : "off");
			} catch {
				/* Keep the setting for this session. */
			}
			window.dispatchEvent(new Event(changed));
			if (value) void enableAudio().then(() => playNotificationSound());
		},
	] as const;
}

export function useSoundChoices() {
	const choices = useSoundSync(soundChoices);
	return [
		choices,
		(patch: Partial<SoundChoices>) => {
			const next = { ...soundChoices(), ...patch };
			choicesInMemory = next;
			try {
				localStorage.setItem(choiceKey, JSON.stringify(next));
			} catch {
				/* Keep the setting for this session. */
			}
			window.dispatchEvent(new Event(changed));
		},
	] as const;
}

export async function enableAudio() {
	if (!soundEnabled() || typeof AudioContext === "undefined") return;
	try {
		audio ??= new AudioContext();
		if (audio.state !== "running") await audio.resume();
	} catch {
		/* The browser may require a new user gesture. */
	}
	if (audio?.state === "running") {
		const choices = soundChoices();
		for (const source of soundSources) void loadSound(audio, choices[source]);
	}
}

const buffers = new Map<SoundPreset, Promise<AudioBuffer | undefined>>();

function loadSound(context: AudioContext, preset: SoundPreset) {
	if (preset === "none") return Promise.resolve(undefined);
	let buffer = buffers.get(preset);
	if (!buffer) {
		buffer = fetch(soundUrl(preset))
			.then((response) => {
				if (!response.ok) throw new Error(String(response.status));
				return response.arrayBuffer();
			})
			.then((data) => context.decodeAudioData(data))
			.catch(() => {
				// Try again next time: the file may have failed on a flaky network.
				buffers.delete(preset);
				return undefined;
			});
		buffers.set(preset, buffer);
	}
	return buffer;
}

/** When several kinds of updates arrive at once, the most urgent one sounds. */
const priority: SoundSource[] = ["chat", "ticket", "mail", "team"];

export function soundForSources(sources: readonly string[]): SoundSource {
	return priority.find((source) => sources.includes(source)) ?? "chat";
}

/**
 * Plays the sound chosen for `source`. `preset` overrides the choice, for
 * previewing a sound in settings.
 */
export async function playNotificationSound(
	source: SoundSource = "chat",
	preset?: SoundPreset,
) {
	const context = audio;
	if (
		context?.state !== "running" ||
		!soundEnabled() ||
		context.currentTime - lastChime < 0.35
	)
		return;
	const choices = soundChoices();
	const chosen = preset ?? choices[source];
	if (chosen === "none" || choices.volume <= 0) return;
	lastChime = context.currentTime;
	const buffer = await loadSound(context, chosen);
	if (!buffer || context.state !== "running") return;
	const sound = context.createBufferSource();
	const gain = context.createGain();
	sound.buffer = buffer;
	gain.gain.setValueAtTime(choices.volume / 100, context.currentTime);
	sound.connect(gain);
	gain.connect(context.destination);
	sound.start();
}
