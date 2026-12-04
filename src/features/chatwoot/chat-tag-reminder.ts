/**
 * Closing a chat that has no tag of the agent's own shows a reminder.
 * Tags the chatbot sets ("chatbot", "bot", "chatbot_handoff", …) do not count.
 */
export function isBotTag(tag: string) {
	return /bot/i.test(tag);
}

/** True when every tag on the chat is the bot's, or there are none. */
export function needsTagReminder(current: readonly string[]) {
	return !current.some((tag) => tag.trim() && !isBotTag(tag));
}
