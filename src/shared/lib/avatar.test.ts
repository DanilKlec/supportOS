import { describe, expect, it } from "vitest";
import { initials } from "./avatar";

describe("initials", () => {
	it("takes the first letters of two words", () => {
		expect(initials("Тестовый сотрудник")).toBe("ТС");
		expect(initials("Анна Мария Иванова")).toBe("АМ");
	});
	it("uses one letter for a single word", () => {
		expect(initials("visual")).toBe("V");
		expect(initials("Поддержка")).toBe("П");
	});
	it("skips numbers and symbols", () => {
		expect(initials("Игрок 21")).toBe("И");
		expect(initials("#42 — VIP")).toBe("V");
	});
	it("falls back when there are no letters", () => {
		expect(initials("")).toBe("?");
		expect(initials("123", "S")).toBe("S");
		expect(initials(undefined)).toBe("?");
	});
});
