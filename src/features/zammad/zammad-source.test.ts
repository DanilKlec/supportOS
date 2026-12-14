import { describe, expect, it } from "vitest";
import { liveColumns } from "./zammad-source";

describe("liveColumns", () => {
	it("uses the states Zammad gives, without merged ones", () => {
		const columns = liveColumns([
			{ name: "new", type: "new" },
			{ name: "merged", type: "merged" },
			{ name: "Ждём клиента", type: "pending reminder" },
		]);
		expect(columns.map((item) => item.id)).toEqual(["new", "Ждём клиента"]);
		expect(columns[1].color).toBe("#a78bfa");
	});

	it("keeps the usual columns when Zammad does not answer", () => {
		expect(liveColumns([]).map((item) => item.id)).toEqual([
			"new",
			"open",
			"pending reminder",
			"pending close",
			"closed",
		]);
	});

	it("adds a column for a ticket state that is not listed", () => {
		const columns = liveColumns(
			[],
			[{ state: "open" }, { state: "На проверке" }],
		);
		expect(columns.at(-1)?.id).toBe("На проверке");
		expect(columns.filter((item) => item.id === "open")).toHaveLength(1);
	});
});
