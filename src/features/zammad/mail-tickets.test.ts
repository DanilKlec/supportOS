import { describe, expect, it } from "vitest";
import { mailState, mailStatusFor } from "./MailTickets";

const states = [
	{ id: "new" },
	{ id: "open" },
	{ id: "pending reminder" },
	{ id: "closed" },
];

describe("letters on the tickets board", () => {
	it("keeps a letter in new until it waits for the player: open is for full tickets", () => {
		expect(mailState("new", states)).toBe("new");
		expect(mailState("open", states)).toBe("new");
		expect(mailState("pending", states)).toBe("pending reminder");
		expect(mailState("closed", states)).toBe("closed");
	});

	it("turns a drop on open into a full ticket instead of a status", () => {
		expect(mailStatusFor("new")).toBe("open");
		expect(mailStatusFor("pending close")).toBe("pending");
		expect(mailStatusFor("closed")).toBe("closed");
		expect(mailStatusFor("open")).toBeNull();
	});
});
