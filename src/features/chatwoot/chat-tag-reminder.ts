/**
 * Tags already on a chat when the agent first opened it are treated as the
 * bot's. Closing a chat without any tag of the agent's own shows a reminder.
 * The first snapshot is kept in sessionStorage so a reload does not turn the
 * agent's own tags into "bot" tags.
 */
const prefix = "supportos:chatwoot:initial-tags:";
const maxChats = 200;

type Stored = Record<string, string[]>;

function storageKey(userId: string) {
	return `${prefix}${userId}`;
}

function read(userId: string): Stored {
	try {
		const value = JSON.parse(
			sessionStorage.getItem(storageKey(userId)) ?? "{}",
		);
		return value && typeof value === "object" && !Array.isArray(value)
			? (value as Stored)
			: {};
	} catch {
		return {};
	}
}

export function initialChatTags(userId: string | undefined, chatId: number) {
	if (!userId) return undefined;
	const tags = read(userId)[String(chatId)];
	return Array.isArray(tags)
		? tags.filter((tag) => typeof tag === "string")
		: undefined;
}

/** Saves the chat's tags the first time this agent sees it; later calls keep the first snapshot. */
export function rememberInitialChatTags(
	userId: string | undefined,
	chatId: number,
	tags: readonly string[],
) {
	if (!userId || initialChatTags(userId, chatId)) return;
	const stored = read(userId);
	stored[String(chatId)] = [...tags];
	const entries = Object.entries(stored).slice(-maxChats);
	try {
		sessionStorage.setItem(
			storageKey(userId),
			JSON.stringify(Object.fromEntries(entries)),
		);
	} catch {
		// Without storage the reminder still works for this page view.
	}
}

/** True when the chat has no tag besides the ones it already had when the agent got it. */
export function needsTagReminder(
	current: readonly string[],
	initial: readonly string[] | undefined,
) {
	const before = new Set((initial ?? []).map((tag) => tag.toLowerCase()));
	return !current.some((tag) => !before.has(tag.toLowerCase()));
}
