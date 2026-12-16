import { expect, it } from "vitest";
import { addWorkingMinutes, workingMinutesBetween } from "./working-hours.js";

const hours = { days: [1, 2, 3, 4, 5], from: 9, to: 18, timeZone: "UTC" };
const at = (iso: string) => Date.parse(iso);

it("counts round the clock by default", () => {
	expect(addWorkingMinutes("2026-12-18T17:50:00Z", 30)).toBe(
		at("2026-12-18T18:20:00Z"),
	);
	expect(workingMinutesBetween("2026-12-18T17:50:00Z", "2026-12-18T18:20:00Z")).toBe(30);
});

it("stops the timer outside working hours and at the weekend", () => {
	// Friday 17:50 + 30 working minutes → Monday 09:20.
	expect(addWorkingMinutes("2026-12-18T17:50:00Z", 30, hours)).toBe(
		at("2026-12-21T09:20:00Z"),
	);
	// A letter that came at night starts its timer in the morning.
	expect(addWorkingMinutes("2026-12-16T02:00:00Z", 30, hours)).toBe(
		at("2026-12-16T09:30:00Z"),
	);
	expect(
		workingMinutesBetween("2026-12-18T17:50:00Z", "2026-12-21T09:20:00Z", hours),
	).toBe(30);
});

it("follows the team's time zone", () => {
	const bucharest = { ...hours, timeZone: "Europe/Bucharest" };
	// 07:30 UTC is 09:30 in Bucharest in winter.
	expect(addWorkingMinutes("2026-12-16T05:00:00Z", 30, bucharest)).toBe(
		at("2026-12-16T07:30:00Z"),
	);
});
