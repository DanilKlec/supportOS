import type { TicketType } from "../../../shared/ticket-types.js";

/** Words players use for the built-in request types, in Russian and English. */
const hints: Record<string, string[]> = {
	account_closure: [
		"закрыть аккаунт",
		"закройте аккаунт",
		"удалить аккаунт",
		"удалите аккаунт",
		"закрыть счёт",
		"закрыть счет",
		"самоисключ",
		"close my account",
		"delete my account",
		"self-exclu",
	],
	verification: [
		"верифик",
		"документ",
		"паспорт",
		"селфи",
		"kyc",
		"подтвердить личность",
		"verif",
		"passport",
		"document",
		"selfie",
	],
	payment: [
		"вывод",
		"вывел",
		"выплат",
		"депозит",
		"пополн",
		"платёж",
		"платеж",
		"деньги не",
		"транзакц",
		"withdraw",
		"deposit",
		"payment",
		"payout",
	],
	technical: [
		"не работает",
		"ошибк",
		"не загружа",
		"не открыва",
		"вылета",
		"не могу войти",
		"error",
		"bug",
		"crash",
		"not working",
		"can't log in",
	],
	risk_check: ["мультиаккаунт", "фрод", "мошен", "fraud"],
	vip_request: ["vip", "вип", "персональный менеджер", "account manager"],
};

const stem = (word: string) => word.slice(0, 5);

/** The request type that fits what the player wrote, or null when nothing fits. */
export function suggestType(types: TicketType[], text: string) {
	const lower = text.toLowerCase();
	if (!lower.trim()) return null;
	let best: { type: TicketType; score: number } | null = null;
	for (const type of types) {
		if (type.id === "other") continue;
		let score = (hints[type.id] ?? []).filter((hint) =>
			lower.includes(hint),
		).length;
		// Types from the admin directory: the words of their name count too.
		for (const word of type.name.toLowerCase().split(/[^\p{L}\p{N}]+/u))
			if (word.length >= 5 && lower.includes(stem(word))) score += 1;
		if (score > 0 && (!best || score > best.score)) best = { type, score };
	}
	return best?.type ?? null;
}

const quoteTime = new Intl.DateTimeFormat("ru-RU", {
	day: "2-digit",
	month: "2-digit",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	timeZone: "UTC",
});

/** The player's messages as the server writes them into a ticket, for an existing ticket. */
export function quoteNote(
	quotes: { from: string; at: string | null; text: string }[],
	kind: "chat" | "mail" | "manual",
	details = "",
) {
	const where = kind === "mail" ? "письмо" : "чат";
	return [
		...(quotes.length
			? [
					"Обращение игрока:",
					...quotes.flatMap((quote) => [
						`— ${quote.from}${quote.at ? ` · ${quoteTime.format(new Date(quote.at))} UTC` : ""} (${where}):`,
						...quote.text
							.replaceAll("\r", "")
							.split("\n")
							.map((line) => `> ${line}`),
					]),
				]
			: []),
		...(details.trim() ? ["Подробности:", details.trim()] : []),
	].join("\n");
}

type Draft = {
	title: string;
	details: string;
	typeId: string;
	fields: Record<string, string>;
};

const draftKey = (key: string) => `supportos-ticket-draft:${key}`;

/** What was typed into a new ticket for this chat or letter, if the window was closed. */
export function readTicketDraft(key: string | null): Draft | null {
	if (!key) return null;
	try {
		const saved = JSON.parse(sessionStorage.getItem(draftKey(key)) ?? "null");
		return saved && typeof saved === "object" ? (saved as Draft) : null;
	} catch {
		return null;
	}
}

export function saveTicketDraft(key: string | null, draft: Draft | null) {
	if (!key) return;
	try {
		if (!draft || (!draft.title.trim() && !draft.details.trim()))
			sessionStorage.removeItem(draftKey(key));
		else sessionStorage.setItem(draftKey(key), JSON.stringify(draft));
	} catch {
		/* The draft lives in the open window only. */
	}
}
