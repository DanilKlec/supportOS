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
import { t } from "@/shared/i18n";

export const folders = [
	{ id: "INBOX", title: t("Входящие"), icon: Inbox },
	{ id: "STARRED", title: t("Помеченные"), icon: Star },
	{ id: "SENT", title: t("Отправленные"), icon: Send },
	{ id: "DRAFT", title: t("Черновики"), icon: FileText },
	{ id: "ALL", title: t("Вся почта"), icon: Archive },
	{ id: "IMPORTANT", title: t("Важные"), icon: Mail },
	{ id: "SNOOZED", title: t("Отложенные"), icon: Mail },
	{ id: "SPAM", title: t("Спам"), icon: ShieldAlert },
	{ id: "TRASH", title: t("Корзина"), icon: Trash2 },
];
/** How many folders stay visible before «Ещё папки Gmail». */
export const visibleFolderCount = 5;

/**
 * Folders in the team's saved order. Unknown ids are skipped and folders the
 * saved order does not mention keep their built-in place at the end.
 */
export function orderFolders<T extends { id: string }>(
	list: readonly T[],
	order: readonly string[] | undefined,
): T[] {
	if (!order?.length) return [...list];
	const byId = new Map(list.map((item) => [item.id, item]));
	const ordered = [...new Set(order)].flatMap((id) => byId.get(id) ?? []);
	const placed = new Set(ordered.map(({ id }) => id));
	return [...ordered, ...list.filter(({ id }) => !placed.has(id))];
}

/** Moves one item a step up (-1) or down (+1); the ends stay put. */
export function moveItem<T>(list: readonly T[], index: number, step: -1 | 1) {
	const target = index + step;
	if (index < 0 || target < 0 || target >= list.length) return [...list];
	const next = [...list];
	[next[index], next[target]] = [next[target], next[index]];
	return next;
}

/** Puts the dragged id before or after the target id. */
export function dropReorder(
	ids: readonly string[],
	dragged: string,
	target: string,
	place: "before" | "after",
) {
	if (dragged === target || !ids.includes(dragged) || !ids.includes(target))
		return [...ids];
	const rest = ids.filter((id) => id !== dragged);
	const index = rest.indexOf(target) + (place === "after" ? 1 : 0);
	rest.splice(index, 0, dragged);
	return rest;
}

export const virtualCountIds = "ALL,SNOOZED";
export const systemCountIds = folders
	.map(({ id }) => id)
	.filter((id) => id !== "ALL" && id !== "SNOOZED")
	.join(",");

export const categories = [
	["INBOX", t("Все входящие")],
	["CATEGORY_PERSONAL", t("Основные")],
	["CATEGORY_SOCIAL", t("Соцсети")],
	["CATEGORY_PROMOTIONS", t("Промоакции")],
	["CATEGORY_UPDATES", t("Оповещения")],
	["CATEGORY_FORUMS", t("Форумы")],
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
