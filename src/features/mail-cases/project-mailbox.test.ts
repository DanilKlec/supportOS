import { describe, expect, it } from "vitest";
import type { Mailbox } from "@/services/mail.service";
import { projectMailbox } from "./WriteToPlayer";

const box = (id: string, department_id: string | null): Mailbox => ({
	id,
	address: `${id}@example.invalid`,
	provider: "gmail",
	department_id,
});
const departments = [
	{ id: "d1", name: "Casino EU" },
	{ id: "d2", name: "Sport" },
];

describe("projectMailbox", () => {
	it("takes the team's mailbox of the project the letter came to", () => {
		const mine = [box("vip-eu", "d1"), box("vip-sport", "d2")];
		expect(projectMailbox(mine, departments, "d1")?.id).toBe("vip-eu");
	});

	it("falls back to the project named in the ticket", () => {
		const mine = [box("vip-eu", "d1"), box("vip-sport", "d2")];
		expect(projectMailbox(mine, departments, null, "casino eu")?.id).toBe(
			"vip-eu",
		);
	});

	it("leaves the choice to the agent when nothing or several fit", () => {
		expect(
			projectMailbox([box("a", null)], departments, "d1", "Casino EU"),
		).toBe(undefined);
		expect(
			projectMailbox([box("a", "d1"), box("b", "d1")], departments, "d1"),
		).toBe(undefined);
	});
});
