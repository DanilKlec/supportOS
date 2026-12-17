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

	it("puts mail into custom columns by their live Zammad types", () => {
		const custom = [
			{ id: "Свежая заявка", type: "new" },
			{ id: "Ждём", type: "pending reminder" },
			{ id: "Готово", type: "closed" },
		];
		expect(mailState("open", custom)).toBe("Свежая заявка");
		expect(mailState("pending", custom)).toBe("Ждём");
		expect(mailState("closed", custom)).toBe("Готово");
	});

	it("turns a drop on open into a full ticket instead of a status", () => {
		expect(mailStatusFor("new")).toBe("open");
		expect(mailStatusFor("pending close")).toBe("pending");
		expect(mailStatusFor("closed")).toBe("closed");
		expect(mailStatusFor("open")).toBeNull();
	});
});

describe("template suggestions", () => {
	it("picks templates whose title words appear in the letter", async () => {
		const { suggestTemplates } = await import("./MailTickets");
		const templates = [
			{ id: "1", title: "Вывод в обработке", subject: "", revision: 1 },
			{ id: "2", title: "Верификация документов", subject: "", revision: 1 },
			{ id: "3", title: "Бонус за депозит", subject: "", revision: 1 },
		];
		expect(
			suggestTemplates("Не пришёл вывод, деньги в обработке", templates).map(
				(item) => item.id,
			),
		).toEqual(["1"]);
		expect(suggestTemplates("Привет", templates)).toEqual([]);
	});
});
