import { expect, it, vi } from "vitest";
import { translatorService } from "@/services/translator.service";
import { translateChatReply } from "./reply-translation";

vi.mock("@/services/translator.service", () => ({
	translatorService: {
		getFallbackLanguages: () => [],
		translate: vi.fn(async () => ({ text: "Ваша виплата ще в обробці." })),
	},
}));

it("recognizes Ukrainian messages that the light model groups under Russian", async () => {
	await expect(
		translateChatReply(
			"Ваша выплата ещё обрабатывается.",
			"auto",
			{ id: 1, status: "open" },
			[
				{
					id: 1,
					message_type: "incoming",
					content: "Підкажіть, будь ласка, коли прийде виплата?",
				},
			],
		),
	).resolves.toBe("Ваша виплата ще в обробці.");
	expect(translatorService.translate).toHaveBeenCalledWith(
		expect.objectContaining({ toLanguage: "uk" }),
		expect.anything(),
	);
});
