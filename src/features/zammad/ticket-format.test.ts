import { describe, expect, it } from "vitest";
import {
	languageName,
	parseNoteTime,
	shortTime,
	ticketStateLabel,
	ticketWaiting,
} from "./ticket-format";

describe("ticket formatting", () => {
	it("reads the time SupportOS writes into notes as UTC", () => {
		expect(parseNoteTime("15.01.2026, 05:40 UTC")?.toISOString()).toBe(
			"2026-01-15T05:40:00.000Z",
		);
		expect(parseNoteTime("вчера")).toBeNull();
	});

	it("says today and yesterday instead of the date", () => {
		const now = new Date(2026, 0, 15, 12, 0).getTime();
		expect(shortTime(new Date(2026, 0, 15, 7, 40), now)).toBe("сегодня, 07:40");
		expect(shortTime(new Date(2026, 0, 14, 23, 5), now)).toBe("вчера, 23:05");
		expect(shortTime(new Date(2026, 0, 3, 9, 0), now)).toMatch(
			/^3 янв\.?, 09:00$/,
		);
	});

	it("preserves custom state labels and uses the live type for the deadline", () => {
		expect(
			ticketStateLabel({ id: "pending close", name: "Ожидание · закрыть" }),
		).toBe("До автозакрытия");
		expect(
			ticketStateLabel({ id: "Ждём провайдера", name: "Ждём провайдера" }),
		).toBe("Ждём провайдера");
		expect(
			ticketWaiting({
				state: "Ждём провайдера",
				stateType: "pending close",
				pendingUntil: "2026-12-17T12:30:00.000Z",
			}),
		).toEqual({ kind: "close", due: new Date("2026-12-17T12:30:00.000Z") });
	});

	it("does not fabricate timestamps or report stale timestamps on open tickets", () => {
		expect(
			ticketWaiting({ state: "pending reminder", pendingUntil: "bad" }),
		).toEqual({ kind: "reminder", due: null });
		expect(
			ticketWaiting({ state: "pending reminder", pendingUntil: null }),
		).toEqual({ kind: "reminder", due: null });
		expect(
			ticketWaiting({
				state: "open",
				pendingUntil: "2026-12-17T12:30:00.000Z",
			}),
		).toBeNull();
	});

	it("names the language instead of its code", () => {
		expect(languageName("ru")).toBe("Русский");
		expect(languageName("en")).toBe("Английский");
		expect(languageName("Казахский")).toBe("Казахский");
	});
});
