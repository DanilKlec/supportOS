import { describe, expect, it } from "vitest";
import { mailboxLetters } from "./MailboxIcon";

describe("mailboxLetters", () => {
	it("adds the mailbox number", () => {
		expect(mailboxLetters("desk31@example.invalid")).toBe("D31");
		expect(mailboxLetters("desk2@example.invalid")).toBe("D2");
	});
	it("adds the domain letter otherwise", () => {
		expect(mailboxLetters("support@alpha.com")).toBe("SA");
		expect(mailboxLetters("vip@beta.io")).toBe("VB");
	});
	it("copes with odd addresses", () => {
		expect(mailboxLetters("")).toBe("");
		expect(mailboxLetters("123@x.com")).toBe("123");
	});
});
