import { expect, it } from "vitest";
import { ticketTypes } from "../../../shared/ticket-types.js";
import { quoteNote, suggestType } from "./ticket-suggest";

it("picks the request type from what the player wrote", () => {
	expect(
		suggestType(ticketTypes, "Вывел 200 € три дня назад, деньги не пришли")?.id,
	).toBe("payment");
	expect(suggestType(ticketTypes, "Отправил паспорт на верификацию")?.id).toBe(
		"verification",
	);
	expect(suggestType(ticketTypes, "Please close my account")?.id).toBe(
		"account_closure",
	);
	expect(suggestType(ticketTypes, "Здравствуйте")).toBeNull();
});

it("writes the player's messages for an existing ticket as the server does", () => {
	expect(
		quoteNote(
			[
				{
					from: "Иван",
					at: "2026-12-16T07:12:00Z",
					text: "Где вывод?\nУже неделя",
				},
			],
			"mail",
			"Проверить платёж",
		),
	).toBe(
		[
			"Обращение игрока:",
			"— Иван · 16.12.2026, 07:12 UTC (письмо):",
			"> Где вывод?",
			"> Уже неделя",
			"Подробности:",
			"Проверить платёж",
		].join("\n"),
	);
});
