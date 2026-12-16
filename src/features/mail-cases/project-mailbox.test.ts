import { describe, expect, it } from "vitest";
import type { Mailbox } from "@/services/mail.service";
import { projectMailboxes } from "./WriteToPlayer";

const box = (address: string): Mailbox => ({
	id: address,
	address,
	provider: "gmail",
	department_id: null,
});
const mine = [
	box("hexabet.vip@gmail.com"),
	box("betflare.vip@gmail.com"),
	box("vip@7o.casino"),
];
const ids = (list: Mailbox[]) => list.map(({ id }) => id);

describe("projectMailboxes", () => {
	it("finds the mailbox listed for the project in the project directory", () => {
		const project = {
			name: "7oasis",
			slug: "7oasis",
			emails: [{ type: "VIP", email: "vip@7o.casino" }],
		};
		expect(ids(projectMailboxes(mine, project))).toEqual(["vip@7o.casino"]);
	});

	it("finds the mailbox whose address carries the project name", () => {
		const project = { name: "Betflare", slug: "betflare", emails: [] };
		expect(ids(projectMailboxes(mine, project))).toEqual([
			"betflare.vip@gmail.com",
		]);
		expect(ids(projectMailboxes(mine, null, "HexaBet"))).toEqual([
			"hexabet.vip@gmail.com",
		]);
	});

	it("finds nothing without a project", () => {
		expect(projectMailboxes(mine, null, "")).toEqual([]);
		expect(projectMailboxes(mine, null, "Megarich")).toEqual([]);
	});
});
