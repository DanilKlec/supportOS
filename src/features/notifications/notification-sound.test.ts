// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

async function setup() {
	vi.resetModules();
	const played: { buffer: unknown; volume: number }[] = [];
	const fetched: string[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			fetched.push(url);
			return new Response(new ArrayBuffer(8));
		}),
	);
	class FakeContext {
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
	return { sound, played, fetched };
}

afterEach(() => {
	localStorage.clear();
	vi.unstubAllGlobals();
});

describe("notification sounds", () => {
	it("uses a different default sound for each kind of update", async () => {
		const { sound } = await setup();
		const defaults = sound.soundChoices();
		expect(new Set(sound.soundSources.map((s) => defaults[s])).size).toBe(4);
		expect(defaults.volume).toBe(70);
	});

	it("preloads the chosen files once audio is unlocked", async () => {
		const { sound, fetched } = await setup();
		await sound.enableAudio();
		expect(fetched.sort()).toEqual(
			sound.soundSources
				.map((source) => {
					const preset = sound.soundChoices()[source];
					return preset === "none" ? "" : sound.soundUrl(preset);
				})
				.sort(),
		);
	});

	it("plays the file chosen for the source at the chosen volume", async () => {
		localStorage.setItem(
			"supportos:notification-sounds",
			JSON.stringify({ ticket: "hojus", volume: 40 }),
		);
		const { sound, played, fetched } = await setup();
		await sound.enableAudio();
		await sound.playNotificationSound("ticket");
		expect(fetched).toContain("/sounds/notifications/hojus.mp3");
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
			JSON.stringify({ chat: "marimba", volume: 400 }),
		);
		const { sound } = await setup();
		expect(sound.soundChoices()).toMatchObject({
			chat: "message",
			volume: 100,
		});
	});

	it("picks the most urgent source when updates arrive together", async () => {
		const { sound } = await setup();
		expect(sound.soundForSources(["team", "mail", "ticket"])).toBe("ticket");
		expect(sound.soundForSources(["mail", "chat"])).toBe("chat");
		expect(sound.soundForSources(["team"])).toBe("team");
	});
});

it("ships a file for every preset", async () => {
	const { existsSync } = await import("node:fs");
	const { join } = await import("node:path");
	const { soundPresets, soundUrl } = await import("./notification-sound");
	for (const preset of soundPresets)
		if (preset !== "none")
			expect(
				existsSync(join(__dirname, "../../../public", soundUrl(preset))),
			).toBe(true);
});
