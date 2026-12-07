import { useEffect, useState } from "react";
import { t } from "@/shared/i18n";

// Keep the sound setting already used by the chat workspace.
const key = "supportos:chatwoot:sound";
const choiceKey = "supportos:notification-sounds";
const changed = "supportos:notification-sound-changed";
let audio: AudioContext | undefined;
let lastChime = -Infinity;
let enabledInMemory = true;

/** "chat" is a new incoming chat message; "assign" is a chat assigned to you. */
export const soundSources = [
	"chat",
	"assign",
	"mail",
	"ticket",
	"team",
] as const;
export type SoundSource = (typeof soundSources)[number];

// Sounds made for SupportOS (scripts/sounds/make-notification-sounds.py),
// served from /sounds/notifications.
const presets = {
	chime: () => t("Отклик"),
	bubble: () => t("Пузырёк"),
	drop: () => t("Капля"),
	marimba: () => t("Маримба"),
	rise: () => t("Вверх"),
	chord: () => t("Аккорд"),
	soft: () => t("Мягкий"),
	ping: () => t("Пинг"),
	glass: () => t("Стекло"),
	bell: () => t("Колокольчик"),
	pluck: () => t("Струна"),
	knock: () => t("Тук-тук"),
} as const;

export type SoundPreset = keyof typeof presets | "custom" | "none";
export const soundPresets = [
	...(Object.keys(presets) as SoundPreset[]),
	"custom",
	"none",
] as const;

export function soundPresetLabel(preset: SoundPreset) {
	if (preset === "none") return t("Без звука");
	if (preset === "custom") return t("Свой звук");
	return presets[preset]();
}

export function soundUrl(preset: keyof typeof presets) {
	return `/sounds/notifications/${preset}.mp3`;
}

// An agent's own sound file, kept in this browser only.
const customKey = "supportos:notification-sound-custom";
export const customSoundLimit = 512 * 1024;
type CustomSound = { name: string; data: string };
let customInMemory: CustomSound | null = null;

export function customSound(): CustomSound | null {
	try {
		const saved = JSON.parse(localStorage.getItem(customKey) ?? "null");
		return saved &&
			typeof saved.name === "string" &&
			typeof saved.data === "string"
			? saved
			: null;
	} catch {
		return customInMemory;
	}
}

function base64ToBuffer(data: string) {
	const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
	return bytes.buffer;
}

function bufferToBase64(buffer: ArrayBuffer) {
	const bytes = new Uint8Array(buffer);
	let text = "";
	for (let i = 0; i < bytes.length; i += 0x8000)
		text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(text);
}

export type CustomSoundError = "too-large" | "not-audio" | "storage";

/** Checks that the file is a playable sound, then saves it for this browser. */
export async function saveCustomSound(
	file: File,
): Promise<CustomSoundError | null> {
	if (file.size > customSoundLimit) return "too-large";
	const data = await file.arrayBuffer();
	if (typeof AudioContext !== "undefined") {
		try {
			audio ??= new AudioContext();
			await audio.decodeAudioData(data.slice(0));
		} catch {
			return "not-audio";
		}
	}
	const sound = { name: file.name, data: bufferToBase64(data) };
	customInMemory = sound;
	buffers.delete("custom");
	try {
		localStorage.setItem(customKey, JSON.stringify(sound));
	} catch {
		window.dispatchEvent(new Event(changed));
		return "storage";
	}
	window.dispatchEvent(new Event(changed));
	return null;
}

export function removeCustomSound() {
	customInMemory = null;
	buffers.delete("custom");
	try {
		localStorage.removeItem(customKey);
	} catch {
		/* Nothing saved. */
	}
	window.dispatchEvent(new Event(changed));
}

export function useCustomSound() {
	return useSoundSync(customSound);
}

export type SoundChoices = Record<SoundSource, SoundPreset> & {
	/** 0–100. */
	volume: number;
};

export const defaultSoundChoices: SoundChoices = {
	chat: "chime",
	assign: "marimba",
	mail: "soft",
	ticket: "chord",
	team: "bell",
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
	if (audio?.state === "running") return;
	// Creating or resuming outside a user gesture (e.g. F12, Ctrl+R, a modifier
	// key) only logs "AudioContext was not allowed to start". Wait for a real one.
	if (
		typeof navigator !== "undefined" &&
		navigator.userActivation?.isActive === false
	)
		return;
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
	if (!buffer && preset === "custom") {
		const custom = customSound();
		if (!custom) return Promise.resolve(undefined);
		buffer = context.decodeAudioData(base64ToBuffer(custom.data)).catch(() => {
			buffers.delete(preset);
			return undefined;
		});
		buffers.set(preset, buffer);
	}
	if (!buffer && preset !== "custom") {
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
const priority: SoundSource[] = ["chat", "assign", "ticket", "mail", "team"];

export function soundForSources(sources: readonly string[]): SoundSource {
	return priority.find((source) => sources.includes(source)) ?? "chat";
}

/** Picks the sound for a batch of delivered notices. */
export function soundForNotices(
	notices: readonly { source: string; assigned?: boolean }[],
): SoundSource {
	return soundForSources(
		notices.map((notice) =>
			notice.source === "chat" && notice.assigned ? "assign" : notice.source,
		),
	);
}

/**
 * Plays the sound chosen for `source`. `preset` overrides the choice, for
 * previewing a sound in settings. Resolves true when SupportOS's own sound
 * started, so a system alert can stay silent instead of chiming twice.
 */
export async function playNotificationSound(
	source: SoundSource = "chat",
	preset?: SoundPreset,
): Promise<boolean> {
	const context = audio;
	if (
		context?.state !== "running" ||
		!soundEnabled() ||
		context.currentTime - lastChime < 0.35
	)
		return false;
	const choices = soundChoices();
	const chosen = preset ?? choices[source];
	if (chosen === "none" || choices.volume <= 0) return false;
	lastChime = context.currentTime;
	const buffer = await loadSound(context, chosen);
	if (!buffer || context.state !== "running") return false;
	const sound = context.createBufferSource();
	const gain = context.createGain();
	sound.buffer = buffer;
	gain.gain.setValueAtTime(choices.volume / 100, context.currentTime);
	sound.connect(gain);
	gain.connect(context.destination);
	sound.start();
	return true;
}
