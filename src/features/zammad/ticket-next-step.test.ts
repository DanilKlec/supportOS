import { expect, it } from "vitest";
import {
	mailNextStep,
	ticketHandoff,
	zammadNextStep,
} from "./ticket-next-step";

const now = Date.parse("2026-01-15T12:00:00Z");
const base = { state: "open", owner: null, pendingUntil: null };
it("does not confuse the Zammad reminder, closing deadline and waiting for a player", () => {
	expect(
		zammadNextStep(
			{
				...base,
				stateType: "pending reminder",
				pendingUntil: "2026-01-15T12:11:00Z",
			},
			now,
		),
	).toMatchObject({
		label: expect.stringContaining("Напоминание"),
		tone: "soon",
	});
	expect(
		zammadNextStep(
			{
				...base,
				stateType: "pending close",
				pendingUntil: "2026-01-15T12:11:00Z",
			},
			now,
		),
	).toMatchObject({
		label: expect.stringContaining("Автозакрытие"),
		tone: "soon",
	});
	expect(
		zammadNextStep({ ...base, escalationAt: "2026-01-15T11:59:00Z" }, now),
	).toMatchObject({
		label: expect.stringContaining("Срок по тикету"),
		tone: "late",
		detail: "Срок прошёл",
	});
	expect(mailNextStep("pending", "2026-01-15T12:11:00Z", now)).toEqual({
		label: "Ждём игрока",
		tone: "neutral",
	});
});
it("only includes confirmed handoff fields and does not repeat the title", () => {
	expect(
		ticketHandoff({
			number: 4,
			title: "Проверка",
			player: "demo-123",
			reason: "Проверка",
			status: "Открыт",
		}),
	).toBe("Тикет #4 · Проверка\nИгрок (ID или логин): demo-123\nСтатус: Открыт");
});
