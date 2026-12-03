import { findTemplateVariables } from "./template-variables";

/** What the open chat knows about the client and the agent who answers. */
export interface ChatBindContext {
	/** The name the client sees: the chat's VIP profile name, otherwise the agent's own name. */
	agentName?: string;
	clientName?: string;
	login?: string;
	project?: string;
	chatId?: number | string;
	email?: string;
}

const aliases: Record<keyof ChatBindContext, string[]> = {
	agentName: [
		"agent_name",
		"agent",
		"agentname",
		"operator",
		"operator_name",
		"manager",
		"manager_name",
		"агент",
		"имя_агента",
		"оператор",
		"имя_оператора",
		"менеджер",
		"имя_менеджера",
	],
	clientName: [
		"client_name",
		"client",
		"name",
		"player",
		"player_name",
		"customer",
		"customer_name",
		"имя",
		"клиент",
		"имя_клиента",
		"игрок",
		"имя_игрока",
	],
	login: ["login", "player_login", "username", "логин", "логин_игрока"],
	project: ["project", "site", "brand", "проект", "сайт", "бренд"],
	chatId: ["chat_id", "chat", "conversation_id", "чат", "номер_чата"],
	email: ["email", "client_email", "mail", "почта", "email_клиента"],
};

const lookup = new Map(
	Object.entries(aliases).flatMap(([key, names]) =>
		names.map((name) => [name, key as keyof ChatBindContext]),
	),
);

function normalizeName(name: string) {
	return name
		.trim()
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/[\s.-]+/g, "_");
}

/** Chatwoot names anonymous website visitors like "silent-moon-735"; such a name must not greet a client. */
export function isGeneratedVisitorName(name: string) {
	return /^[a-z]+(?:-[a-z]+)+-\d+$/.test(name.trim());
}

export function chatVariableValue(name: string, context: ChatBindContext) {
	const key = lookup.get(normalizeName(name));
	const value = key === undefined ? undefined : context[key];
	const text =
		value === undefined || value === null ? "" : String(value).trim();
	if (key === "clientName" && isGeneratedVisitorName(text)) return undefined;
	return text || undefined;
}

/**
 * Fills the variables the chat already knows and reports where the first
 * unknown one is, so the composer can select it for the agent to type over.
 */
export function fillChatBind(content: string, context: ChatBindContext) {
	let text = "";
	let cursor = 0;
	let firstUnfilled: { start: number; end: number } | null = null;
	for (const variable of findTemplateVariables(content)) {
		text += content.slice(cursor, variable.start);
		const value = chatVariableValue(variable.name, context);
		if (value === undefined) {
			const placeholder = content.slice(variable.start, variable.end);
			firstUnfilled ??= {
				start: text.length,
				end: text.length + placeholder.length,
			};
			text += placeholder;
		} else text += value;
		cursor = variable.end;
	}
	text += content.slice(cursor);
	return { text, firstUnfilled };
}

/** The next (or previous) variable left in the text relative to the caret, for Tab navigation. */
export function adjacentTemplateVariable(text: string, caret: number, selectionEnd: number, backwards = false) {
	const variables = findTemplateVariables(text);
	return backwards
		? variables.filter(({ start }) => start < caret).at(-1) ?? null
		: variables.find(({ start }) => start >= selectionEnd) ?? null;
}
