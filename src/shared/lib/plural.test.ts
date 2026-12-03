import { describe, expect, it } from "vitest";
import { pluralRu } from "./plural";

describe("pluralRu", () => {
	it.each([
		[0, "0 проектов"],
		[1, "1 проект"],
		[2, "2 проекта"],
		[4, "4 проекта"],
		[5, "5 проектов"],
		[11, "11 проектов"],
		[14, "14 проектов"],
		[21, "21 проект"],
		[22, "22 проекта"],
		[111, "111 проектов"],
	])("formats %i", (count, expected) => {
		expect(pluralRu(count, "проект", "проекта", "проектов")).toBe(expected);
	});
});
