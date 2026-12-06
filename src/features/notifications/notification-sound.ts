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

type Note = {
	/** Start offset in seconds. */
	at: number;
	freq: number;
	/** Frequency to glide to by the end of the note. */
	to?: number;
	dur: number;
	wave?: OscillatorType;
	/** Relative loudness, 1 = full preset volume. */
	level?: number;
};

// All sounds are synthesized in the browser: no audio files to license or load.
const presets = {
	chime: {
		label: () => t("Двойной тон"),
		notes: [
			{ at: 0, freq: 740, dur: 0.11 },
			{ at: 0.11, freq: 988, dur: 0.18 },
		],
	},
	soft: {
		label: () => t("Мягкий"),
		notes: [
			{ at: 0, freq: 523, dur: 0.22, wave: "triangle" },
			{ at: 0.13, freq: 659, dur: 0.32, wave: "triangle" },
		],
	},
	bell: {
		label: () => t("Колокольчик"),
		notes: [
			{ at: 0, freq: 1319, dur: 0.9 },
			{ at: 0, freq: 2637, dur: 0.45, level: 0.3 },
			{ at: 0, freq: 3956, dur: 0.2, level: 0.12 },
		],
	},
	drop: {
		label: () => t("Капля"),
		notes: [{ at: 0, freq: 1400, to: 420, dur: 0.16 }],
	},
	marimba: {
		label: () => t("Маримба"),
		notes: [
			{ at: 0, freq: 784, dur: 0.16, wave: "triangle" },
			{ at: 0.09, freq: 1047, dur: 0.16, wave: "triangle" },
			{ at: 0.18, freq: 1319, dur: 0.3, wave: "triangle" },
		],
	},
	ping: {
		label: () => t("Пинг"),
		notes: [{ at: 0, freq: 1568, dur: 0.22 }],
	},
	knock: {
		label: () => t("Стук"),
		notes: [
			{ at: 0, freq: 220, to: 160, dur: 0.07, wave: "triangle", level: 1.4 },
			{ at: 0.14, freq: 220, to: 160, dur: 0.07, wave: "triangle", level: 1.4 },
		],
	},
	rise: {
		label: () => t("Восходящий"),
		notes: [
			{ at: 0, freq: 587, dur: 0.1 },
			{ at: 0.09, freq: 784, dur: 0.1 },
			{ at: 0.18, freq: 988, dur: 0.1 },
			{ at: 0.27, freq: 1175, dur: 0.22 },
		],
	},
	urgent: {
		label: () => t("Настойчивый"),
		notes: [
			{ at: 0, freq: 880, dur: 0.09, wave: "square", level: 0.45 },
			{ at: 0.15, freq: 880, dur: 0.09, wave: "square", level: 0.45 },
			{ at: 0.3, freq: 1175, dur: 0.14, wave: "square", level: 0.45 },
		],
	},
} satisfies Record<string, { label: () => string; notes: Note[] }>;

export type SoundPreset = keyof typeof presets | "none";
export const soundPresets = [
	...(Object.keys(presets) as SoundPreset[]),
	"none",
] as const;

export function soundPresetLabel(preset: SoundPreset) {
	return preset === "none" ? t("Без звука") : presets[preset].label();
}

export type SoundChoices = Record<SoundSource, SoundPreset> & {
	/** 0–100. */
	volume: number;
};

export const defaultSoundChoices: SoundChoices = {
	chat: "chime",
	mail: "soft",
	ticket: "marimba",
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
export function playNotificationSound(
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
	const now = context.currentTime;
	lastChime = now;
	const peak = 0.2 * (choices.volume / 100);
	for (const note of presets[chosen].notes as Note[]) {
		const start = now + note.at;
		const end = start + note.dur;
		const tone = context.createOscillator();
		const gain = context.createGain();
		tone.type = note.wave ?? "sine";
		tone.frequency.setValueAtTime(note.freq, start);
		if (note.to) tone.frequency.exponentialRampToValueAtTime(note.to, end);
		gain.gain.setValueAtTime(0.0001, start);
		gain.gain.exponentialRampToValueAtTime(
			Math.max(0.0002, peak * (note.level ?? 1)),
			start + 0.012,
		);
		gain.gain.exponentialRampToValueAtTime(0.0001, end);
		tone.connect(gain);
		gain.connect(context.destination);
		tone.start(start);
		tone.stop(end + 0.01);
	}
}
