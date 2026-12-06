// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

type Started = { type: string; freq: number };

async function setup(running = true) {
	vi.resetModules();
	const started: Started[] = [];
	class FakeContext {
		state = running ? "running" : "suspended";
		currentTime = 10;
		destination = {};
		resume = async () => {
			this.state = "running";
		};
		createOscillator() {
			const tone = {
				type: "sine",
				freq: 0,
				frequency: {
					setValueAtTime: (value: number) => {
						tone.freq ||= value;
					},
					exponentialRampToValueAtTime() {},
				},
				connect() {},
				start: () => started.push({ type: tone.type, freq: tone.freq }),
				stop() {},
			};
			return tone;
		}
		createGain() {
			return {
				gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
				connect() {},
			};
		}
	}
	vi.stubGlobal("AudioContext", FakeContext);
	const sound = await import("./notification-sound");
	await sound.enableAudio();
	return { sound, started };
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

	it("plays the sound chosen for the source", async () => {
		localStorage.setItem(
			"supportos:notification-sounds",
			JSON.stringify({ ticket: "urgent" }),
		);
		const { sound, started } = await setup();
		sound.playNotificationSound("ticket");
		expect(started).toHaveLength(3);
		expect(started.every((note) => note.type === "square")).toBe(true);
	});

	it("stays quiet for 'none', zero volume or when sound is off", async () => {
		localStorage.setItem(
			"supportos:notification-sounds",
			JSON.stringify({ mail: "none" }),
		);
		const { sound, started } = await setup();
		sound.playNotificationSound("mail");
		expect(started).toHaveLength(0);

		localStorage.setItem(
			"supportos:notification-sounds",
			JSON.stringify({ volume: 0 }),
		);
		sound.playNotificationSound("chat");
		expect(started).toHaveLength(0);

		localStorage.setItem(
			"supportos:notification-sounds",
			JSON.stringify({ volume: 50 }),
		);
		localStorage.setItem("supportos:chatwoot:sound", "off");
		sound.playNotificationSound("chat");
		expect(started).toHaveLength(0);
	});

	it("ignores unknown saved values", async () => {
		localStorage.setItem(
			"supportos:notification-sounds",
			JSON.stringify({ chat: "siren", volume: 400 }),
		);
		const { sound } = await setup();
		expect(sound.soundChoices()).toMatchObject({ chat: "chime", volume: 100 });
	});

	it("picks the most urgent source when updates arrive together", async () => {
		const { sound } = await setup();
		expect(sound.soundForSources(["team", "mail", "ticket"])).toBe("ticket");
		expect(sound.soundForSources(["mail", "chat"])).toBe("chat");
		expect(sound.soundForSources(["team"])).toBe("team");
	});

	it("has a label for every preset", async () => {
		const { sound } = await setup();
		for (const preset of sound.soundPresets)
			expect(sound.soundPresetLabel(preset)).not.toBe("");
	});

	it("waits for a user gesture before creating the audio context", async () => {
		vi.stubGlobal("navigator", { userActivation: { isActive: false } });
		const { sound, started } = await setup();
		sound.playNotificationSound("chat");
		expect(started).toEqual([]);
	});
});
