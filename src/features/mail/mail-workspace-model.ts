/** Folder lists and label bookkeeping for the mail workspace, free of React. */
import {
	Archive,
	FileText,
	Inbox,
	Mail,
	Send,
	ShieldAlert,
	Star,
	Trash2,
} from "lucide-react";
import type { MailLabelChanges, MailRow } from "@/services/mail.service";

export const folders = [
	{ id: "INBOX", title: "Входящие", icon: Inbox },
	{ id: "STARRED", title: "Помеченные", icon: Star },
	{ id: "SENT", title: "Отправленные", icon: Send },
	{ id: "DRAFT", title: "Черновики", icon: FileText },
	{ id: "ALL", title: "Вся почта", icon: Archive },
	{ id: "IMPORTANT", title: "Важные", icon: Mail },
	{ id: "SNOOZED", title: "Отложенные", icon: Mail },
	{ id: "SPAM", title: "Спам", icon: ShieldAlert },
	{ id: "TRASH", title: "Корзина", icon: Trash2 },
];
export const virtualCountIds = "ALL,SNOOZED";
export const systemCountIds = folders
	.map(({ id }) => id)
	.filter((id) => id !== "ALL" && id !== "SNOOZED")
	.join(",");

export const categories = [
	["INBOX", "Все входящие"],
	["CATEGORY_PERSONAL", "Основные"],
	["CATEGORY_SOCIAL", "Соцсети"],
	["CATEGORY_PROMOTIONS", "Промоакции"],
	["CATEGORY_UPDATES", "Оповещения"],
	["CATEGORY_FORUMS", "Форумы"],
] as const;

/** Gmail answers label counts in batches; system and virtual folders go first. */
export function labelCountGroups(customLabelIds: string[], batchSize = 24) {
	const ids = [...customLabelIds].sort();
	const groups = [systemCountIds, virtualCountIds];
	for (let start = 0; start < ids.length; start += batchSize)
		groups.push(ids.slice(start, start + batchSize).join(","));
	return groups;
}

export type ThreadActionRequest = {
	id: string;
	box: string;
	action: string;
	label?: string;
	source?: string;
	labels?: MailLabelChanges;
};

/** Actions after which the thread is no longer in the open folder. */
export const threadClosingActions = new Set([
	"archive",
	"trash",
	"untrash",
	"inbox",
	"spam",
	"unspam",
	"move-label",
]);

/** The labels a thread action adds and removes, for updating cached rows. */
export function labelChangesFor(request: ThreadActionRequest) {
	const addLabel =
		request.action === "unread"
			? "UNREAD"
			: ["add-label", "move-label"].includes(request.action)
				? request.label
				: undefined;
	const removeLabel =
		request.action === "read"
			? "UNREAD"
			: request.action === "remove-label"
				? request.label
				: request.source;
	const add = request.labels?.add ?? (addLabel ? [addLabel] : []);
	const remove = new Set(
		request.labels?.remove ?? (removeLabel ? [removeLabel] : []),
	);
	return { add, remove };
}

/** Returns the row with the changes applied when it belongs to the thread. */
export function applyLabelChanges(
	row: MailRow,
	threadId: string,
	add: string[],
	remove: Set<string>,
): MailRow {
	if (row.threadId !== threadId) return row;
	return {
		...row,
		labels: [
			...new Set([...row.labels.filter((id) => !remove.has(id)), ...add]),
		],
	};
}

/** Removing INBOX also takes a thread out of every inbox category. */
export function threadLeavesFolder(folderLabel: string, remove: Set<string>) {
	return (
		remove.has(folderLabel) ||
		(remove.has("INBOX") && folderLabel.startsWith("CATEGORY_"))
	);
}
