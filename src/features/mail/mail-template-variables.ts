import {
	type ChatBindContext,
	fillChatBind,
} from "@/shared/lib/chat-bind-variables";
import { escapeMailHtml } from "../../../shared/mail-layout.js";

/**
 * What a letter knows about its client: the name and address of the only
 * recipient. A letter to several people has no single client to greet.
 */
export function mailRecipientContext(to: string): ChatBindContext {
	const recipients = to
		.split(/[,;](?=(?:[^"]*"[^"]*")*[^"]*$)/)
		.map((part) => part.trim())
		.filter(Boolean);
	if (recipients.length !== 1) return {};
	const entry = recipients[0];
	const match = /^(.*?)\s*<([^<>]+)>$/.exec(entry);
	const email = (match ? match[2] : entry).trim();
	const name = match?.[1]
		.trim()
		.replace(/^"(.*)"$/, "$1")
		.trim();
	return {
		email: email.includes("@") ? email : undefined,
		clientName: name && !name.includes("@") ? name : undefined,
	};
}

/** Fills the template's known variables; unknown ones stay for the agent to type over. */
export function fillMailTemplate(
	template: { subject: string; body: string; html?: string | null },
	context: ChatBindContext,
) {
	const body = fillChatBind(template.body, context);
	const escaped = Object.fromEntries(
		Object.entries(context).map(([key, value]) => [
			key,
			value == null ? value : escapeMailHtml(String(value)),
		]),
	) as ChatBindContext;
	return {
		subject: fillChatBind(template.subject, context).text,
		body: body.text,
		firstUnfilled: body.firstUnfilled,
		html: template.html
			? fillChatBind(template.html, escaped).text
			: template.html,
	};
}
