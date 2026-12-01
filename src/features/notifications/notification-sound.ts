import { useEffect, useState } from "react";

// Keep the sound setting already used by the chat workspace.
const key = "supportos:chatwoot:sound";
const changed = "supportos:notification-sound-changed";
let audio: AudioContext | undefined;
let lastChime = -Infinity;
let enabledInMemory = true;

export function soundEnabled() {
	try {
		return localStorage.getItem(key) !== "off";
	} catch {
		return enabledInMemory;
	}
}

export function useNotificationSound() {
	const [enabled, setEnabled] = useState(soundEnabled);
	useEffect(() => {
		const sync = () => setEnabled(soundEnabled());
		window.addEventListener(changed, sync);
		window.addEventListener("storage", sync);
		return () => {
			window.removeEventListener(changed, sync);
			window.removeEventListener("storage", sync);
		};
	}, []);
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
			if (value) void enableAudio().then(playNotificationSound);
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
}

export function playNotificationSound() {
	const context = audio;
	if (
		context?.state !== "running" ||
		!soundEnabled() ||
		context.currentTime - lastChime < 0.35
	)
		return;
	const now = context.currentTime;
	lastChime = now;
	const tone = context.createOscillator();
	const gain = context.createGain();
	tone.frequency.setValueAtTime(740, now);
	tone.frequency.setValueAtTime(988, now + 0.11);
	gain.gain.setValueAtTime(0.0001, now);
	gain.gain.exponentialRampToValueAtTime(0.14, now + 0.02);
	gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
	tone.connect(gain);
	gain.connect(context.destination);
	tone.start();
	tone.stop(now + 0.29);
}
