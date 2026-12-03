import type { BonusProject } from "@/entities/bonus";
import { bonusCurrencyRegistryService } from "@/services/bonus-currency-registry.service";
import type { BonusToolsData } from "@/services/bonus-tools.service";

const currencyKeys = new Set([
	"currency",
	"currencycode",
	"playercurrency",
	"accountcurrency",
	"walletcurrency",
	"balancecurrency",
	"валюта",
	"валютаигрока",
	"валютасчета",
]);

function currencyCode(value: unknown) {
	if (typeof value !== "string") return undefined;
	const code = /\b([A-Za-z]{3})\b/.exec(value.trim())?.[1];
	return code?.toUpperCase();
}

/**
 * The player's currency from the chat's contact and conversation attributes:
 * a currency attribute first, otherwise the code written next to the total
 * deposit, such as "1500 USD".
 */
export function playerCurrencyFrom(
	sources: Array<Record<string, unknown> | undefined>,
	totalDeposit?: string,
) {
	for (const attributes of sources) {
		for (const [key, value] of Object.entries(attributes ?? {})) {
			if (!currencyKeys.has(key.toLowerCase().replace(/[^\p{L}]/gu, "")))
				continue;
			const code = currencyCode(value);
			if (code) return code;
		}
	}
	return currencyCode(totalDeposit?.replace(/[\d\s.,]+/g, " "));
}

/** Swaps EUR amounts for the player's currency using the project's bonus currency table. */
export function convertChatBindMoney(
	text: string,
	{
		project,
		currency,
		data,
	}: { project?: string; currency?: string; data?: BonusToolsData },
) {
	if (!project || !currency || currency === "EUR" || !data) return text;
	const chatProject: BonusProject = {
		id: `chat:${project}`,
		name: project,
		slug: project,
		bonuses: [],
		updatedAt: "",
	};
	return bonusCurrencyRegistryService.replaceProjectMoneyText({
		text,
		project: chatProject,
		targetCurrency: currency,
		data,
	});
}
