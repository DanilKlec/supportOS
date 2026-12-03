import { describe, expect, it } from "vitest";
import { adjacentTemplateVariable, fillChatBind } from "./chat-bind-variables";
import { extractTemplateVariables } from "./template-variables";

describe("fillChatBind", () => {
	it("fills known variables in both syntaxes and Cyrillic names", () => {
		const { text, firstUnfilled } = fillChatBind(
			"Здравствуйте, {имя}! Меня зовут ##agent_name##, проект {Project}, чат {чат}.",
			{ clientName: "Иван", agentName: "Анна", project: "Alpha", chatId: 42 },
		);
		expect(text).toBe(
			"Здравствуйте, Иван! Меня зовут Анна, проект Alpha, чат 42.",
		);
		expect(firstUnfilled).toBeNull();
	});

	it("keeps unknown or empty variables and points at the first one", () => {
		const { text, firstUnfilled } = fillChatBind(
			"{client_name}, сумма {сумма}, логин {login}",
			{ clientName: "  " },
		);
		expect(text).toBe("{client_name}, сумма {сумма}, логин {login}");
		expect(firstUnfilled).toEqual({ start: 0, end: 13 });
	});

	it("measures the unfilled position after earlier substitutions", () => {
		const { text, firstUnfilled } = fillChatBind(
			"Привет, {name}! Код: {code}",
			{
				clientName: "Ольга",
			},
		);
		expect(text).toBe("Привет, Ольга! Код: {code}");
		expect(
			firstUnfilled && text.slice(firstUnfilled.start, firstUnfilled.end),
		).toBe("{code}");
	});

	it("skips names Chatwoot generates for anonymous visitors", () => {
		expect(
			fillChatBind("Привет, {name}", { clientName: "silent-moon-735" }).text,
		).toBe("Привет, {name}");
	});

	it("never fills the agent name when the chat has no settled name", () => {
		expect(fillChatBind("С уважением, {менеджер}", {}).text).toBe(
			"С уважением, {менеджер}",
		);
	});

	it("leaves text without variables untouched", () => {
		expect(fillChatBind("Обычный текст {} и ## ##", {}).text).toBe(
			"Обычный текст {} и ## ##",
		);
	});
});

describe("extractTemplateVariables", () => {
	it("recognises Cyrillic variable names", () => {
		expect(extractTemplateVariables("{имя клиента} и ##сумма##")).toEqual([
			"имя клиента",
			"сумма",
		]);
	});
});

describe("adjacentTemplateVariable", () => {
	const text = "Привет, {name}! Сумма {сумма}, код ##code##";
	it("moves forward from the caret or the current selection", () => {
		expect(adjacentTemplateVariable(text, 0, 0)).toMatchObject({ name: "name" });
		const first = adjacentTemplateVariable(text, 0, 0);
		expect(first && adjacentTemplateVariable(text, first.start, first.end)).toMatchObject({ name: "сумма" });
		expect(adjacentTemplateVariable(text, text.length, text.length)).toBeNull();
	});
	it("moves backwards", () => {
		expect(adjacentTemplateVariable(text, text.length, text.length, true)).toMatchObject({ name: "code" });
		const code = text.indexOf("##code##");
		expect(adjacentTemplateVariable(text, code, code + 8, true)).toMatchObject({ name: "сумма" });
	});
});
