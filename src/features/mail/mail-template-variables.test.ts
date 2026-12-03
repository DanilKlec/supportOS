import { describe, expect, it } from "vitest";
import {
	fillMailTemplate,
	mailRecipientContext,
} from "./mail-template-variables";

describe("mailRecipientContext", () => {
	it("reads the name and address of the only recipient", () => {
		expect(
			mailRecipientContext('"Иван Петров" <ivan@example.invalid>'),
		).toEqual({
			clientName: "Иван Петров",
			email: "ivan@example.invalid",
		});
		expect(mailRecipientContext("ivan@example.invalid")).toEqual({
			clientName: undefined,
			email: "ivan@example.invalid",
		});
	});
	it("knows no client when the letter goes to several people", () => {
		expect(
			mailRecipientContext("a@example.invalid, b@example.invalid"),
		).toEqual({});
		expect(mailRecipientContext("")).toEqual({});
	});
});

describe("fillMailTemplate", () => {
	it("fills known variables in subject, text and HTML and marks the first unknown one", () => {
		const result = fillMailTemplate(
			{
				subject: "Ответ для {имя}",
				body: "Здравствуйте, {имя}! С уважением, {агент}",
				html: "<p>Здравствуйте, {имя}!</p>",
			},
			{ clientName: "Tom <b>", email: "t@example.invalid" },
		);
		expect(result.subject).toBe("Ответ для Tom <b>");
		expect(result.body).toBe("Здравствуйте, Tom <b>! С уважением, {агент}");
		expect(result.html).toBe("<p>Здравствуйте, Tom &lt;b&gt;!</p>");
		expect(result.firstUnfilled).toEqual({
			start: result.body.indexOf("{агент}"),
			end: result.body.length,
		});
	});
});
