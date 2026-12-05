import { expect, it } from "vitest";
import { mailPeople } from "./mail-people";

it("shows names instead of full address headers", () => {
	expect(mailPeople("Google <no-reply@accounts.google.com>")).toBe("Google");
	expect(mailPeople('"Klets, Danil" <d@example.com>, ops@example.com')).toBe(
		"Klets, Danil, ops@example.com",
	);
	expect(mailPeople("<only@example.com>")).toBe("only@example.com");
	expect(mailPeople("")).toBe("");
});
