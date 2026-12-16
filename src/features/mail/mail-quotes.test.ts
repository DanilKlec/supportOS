// @vitest-environment jsdom
import { expect, it } from "vitest";
import type { MailMessage } from "@/services/mail.service";
import { mailCandidates, ownMailText } from "./mail-quotes";

it("keeps only what the sender wrote, without the quoted thread", () => {
	expect(
		ownMailText({
			text: "Где мой вывод?\n\nOn Mon, 15 Dec 2026 at 10:00 Support <s@x.com> wrote:\n> Здравствуйте",
			html: "",
		}),
	).toBe("Где мой вывод?");
	expect(ownMailText({ text: "> только цитата", html: "" })).toBe(
		"> только цитата",
	);
});

it("offers the thread's letters, marking ours as outgoing", () => {
	const letter = (from: string, text: string, date: number) =>
		({
			id: "m",
			from,
			text,
			html: "",
			date,
			attachments: [],
		}) as unknown as MailMessage;
	expect(
		mailCandidates(
			[
				letter(
					'"Иван" <ivan@mail.ru>',
					"Не пришёл вывод",
					Date.UTC(2026, 11, 16),
				),
				letter("Support <support@project.com>", "Проверяем", 0),
			],
			"support@project.com",
		),
	).toEqual([
		{
			from: "Иван",
			at: "2026-12-16T00:00:00.000Z",
			text: "Не пришёл вывод",
			incoming: true,
			files: [],
		},
		{
			from: "Support",
			at: null,
			text: "Проверяем",
			incoming: false,
			files: [],
		},
	]);
});
