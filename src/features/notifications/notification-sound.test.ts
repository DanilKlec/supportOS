// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

async function setup() {
	vi.resetModules();
	const played: { buffer: unknown; volume: number }[] = [];
	const fetched: string[] = [];
	const started: unknown[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			fetched.push(url);
			return new Response(new ArrayBuffer(8));
		}),
	);
	class FakeContext {
		constructor() {
			started.push(this);
		}
		state = "running";
		currentTime = 10;
		destination = {};
		async resume() {}
		async decodeAudioData() {
			return { decoded: true };
		}
		createBufferSource() {
			const source = {
				buffer: undefined as unknown,
				connect() {},
				start: () => played.push({ buffer: source.buffer, volume }),
			};
			return source;
		}
		createGain() {
			return {
				gain: {
					setValueAtTime: (value: number) => {
						volume = value;
					},
				},
				connect() {},
			};
		}
	}
	let volume = 0;
	vi.stubGlobal("AudioContext", FakeContext);
	const sound = await import("./notification-sound");
	return { sound, played, fetched, started };
}

afterEach(() => {
	localStorage.clear();
	vi.unstubAllGlobals();
});

describe("notification sounds", () => {
	it("uses a different default sound for each kind of update", async () => {
		const { sound } = await setup();
		const defaults = sound.soundChoices();
		expect(new Set(sound.soundSources.map((s) => defaults[s])).size).toBe(5);
		expect(defaults.volume).toBe(70);
	});

	it("preloads the chosen files once audio is unlocked", async () => {
		const { sound, fetched } = await setup();
		await sound.enableAudio();
		expect(fetched.sort()).toEqual(
			sound.soundSources
				.map((source) => {
					const preset = sound.soundChoices()[source];
					return preset === "none" || preset === "custom"
						? ""
						: sound.soundUrl(preset);
				})
				.sort(),
		);
	});

	it("plays the file chosen for the source at the chosen volume", async () => {
		localStorage.setItem(
			"supportos:notification-sounds",
			JSON.stringify({ ticket: "glass", volume: 40 }),
		);
		const { sound, played, fetched } = await setup();
		await sound.enableAudio();
		await sound.playNotificationSound("ticket");
		expect(fetched).toContain("/sounds/notifications/glass.mp3");
		expect(played).toEqual([{ buffer: { decoded: true }, volume: 0.4 }]);
	});

	it("stays quiet for 'none', zero volume or when sound is off", async () => {
		localStorage.setItem(
			"supportos:notification-sounds",
			JSON.stringify({ mail: "none" }),
		);
		const { sound, played } = await setup();
		await sound.enableAudio();
		await sound.playNotificationSound("mail");
		localStorage.setItem(
			"supportos:notification-sounds",
			JSON.stringify({ volume: 0 }),
		);
		await sound.playNotificationSound("chat");
		localStorage.setItem(
			"supportos:notification-sounds",
			JSON.stringify({ volume: 50 }),
		);
		localStorage.setItem("supportos:chatwoot:sound", "off");
		await sound.playNotificationSound("chat");
		expect(played).toHaveLength(0);
	});

	it("falls back to defaults for unknown or old saved values", async () => {
		localStorage.setItem(
			"supportos:notification-sounds",
			JSON.stringify({ chat: "argon", volume: 400 }),
		);
		const { sound } = await setup();
		expect(sound.soundChoices()).toMatchObject({
			chat: "chime",
			volume: 100,
		});
	});

	it("picks the most urgent source when updates arrive together", async () => {
		const { sound } = await setup();
		expect(sound.soundForSources(["team", "mail", "ticket"])).toBe("ticket");
		expect(sound.soundForSources(["mail", "chat"])).toBe("chat");
		expect(sound.soundForSources(["team"])).toBe("team");
		expect(
			sound.soundForNotices([
				{ source: "chat", assigned: true },
				{ source: "mail" },
			]),
		).toBe("assign");
		expect(
			sound.soundForNotices([
				{ source: "chat", assigned: true },
				{ source: "chat", assigned: false },
			]),
		).toBe("chat");
	});

	it("waits for a user gesture before creating the audio context", async () => {
		vi.stubGlobal("navigator", { userActivation: { isActive: false } });
		const { sound, started } = await setup();
		sound.playNotificationSound("chat");
		expect(started).toEqual([]);
	});
});

describe("custom sound", () => {
	it("saves a playable file, plays it and can be removed", async () => {
		const { sound, played } = await setup();
		const file = new File([new Uint8Array([1, 2, 3, 4])], "ding.mp3", {
			type: "audio/mpeg",
		});
		expect(await sound.saveCustomSound(file)).toBeNull();
		expect(sound.customSound()).toEqual({ name: "ding.mp3", data: "AQIDBA==" });
		localStorage.setItem(
			"supportos:notification-sounds",
			JSON.stringify({ chat: "custom" }),
		);
		await sound.enableAudio();
		await sound.playNotificationSound("chat");
		expect(played).toHaveLength(1);
		sound.removeCustomSound();
		expect(sound.customSound()).toBeNull();
	});

	it("rejects files over the size limit", async () => {
		const { sound } = await setup();
		const file = new File(
			[new Uint8Array(sound.customSoundLimit + 1)],
			"big.mp3",
		);
		expect(await sound.saveCustomSound(file)).toBe("too-large");
		expect(sound.customSound()).toBeNull();
	});

	it("rejects files the browser cannot decode", async () => {
		const { sound } = await setup();
		AudioContext.prototype.decodeAudioData = async () => {
			throw new Error("bad");
		};
		const file = new File([new Uint8Array([1])], "notes.txt");
		expect(await sound.saveCustomSound(file)).toBe("not-audio");
	});
});

it("ships a file for every preset", async () => {
	const { existsSync } = await import("node:fs");
	const { join } = await import("node:path");
	const { soundPresets, soundUrl } = await import("./notification-sound");
	for (const preset of soundPresets)
		if (preset !== "none" && preset !== "custom")
			expect(
				existsSync(join(__dirname, "../../../public", soundUrl(preset))),
			).toBe(true);
});
