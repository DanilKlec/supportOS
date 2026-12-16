import { expect, it } from "vitest";
import { parseSourceNote } from "./source-note";

it("reads the fields, the player's messages and the details of a SupportOS note", () => {
	const note = parseSourceNote(
		[
			"Тип: Верификация",
			"Логин: player12",
			"Создал в SupportOS: Анна",
			"Идентификатор запроса SupportOS: 123",
			"Источник в SupportOS: https://support.example.test/inbox?chatId=5",
			"Обращение игрока:",
			"— Игрок 12 · 16.12.2026, 07:12 UTC (чат):",
			"> Здравствуйте!",
			"> Вывод не пришёл",
			"— Игрок 12 (чат):",
			"> Логин player12",
			"Подробности:",
			"Проверьте документы.",
		].join("\n"),
	);
	expect(note).toEqual({
		fields: [
			["Тип", "Верификация"],
			["Логин", "player12"],
			["Создал в SupportOS", "Анна"],
		],
		quotes: [
			{
				from: "Игрок 12",
				at: "16.12.2026, 07:12 UTC",
				where: "чат",
				text: "Здравствуйте!\nВывод не пришёл",
			},
			{ from: "Игрок 12", at: "", where: "чат", text: "Логин player12" },
		],
		details: "Проверьте документы.",
		sourceUrl: "https://support.example.test/inbox?chatId=5",
	});
});

it("leaves ordinary notes alone", () => {
	expect(parseSourceNote("Проверил, всё ок")).toBeNull();
});
