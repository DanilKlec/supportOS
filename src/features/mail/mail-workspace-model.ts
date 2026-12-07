/** Folder lists and label bookkeeping for the mail workspace, free of React. */
import {
	Archive,
	CircleDot,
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

/** Folders that appeared after teams could save an order. */
const foldersAddedLater = new Set(["UNREAD"]);

export const folders = [
	{ id: "INBOX", title: t("Входящие"), icon: Inbox },
	{ id: "UNREAD", title: t("Непрочитанные"), icon: CircleDot },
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
	const rest = list.filter(
		({ id }) => !placed.has(id) && !foldersAddedLater.has(id),
	);
	const result = [...ordered, ...rest];
	// A folder added after the team saved its order goes right after its
	// built-in neighbour instead of hiding at the very end.
	for (const id of foldersAddedLater) {
		const item = byId.get(id);
		if (!item || placed.has(id)) continue;
		const index = list.indexOf(item);
		const neighbour = index > 0 ? list[index - 1] : undefined;
		result.splice(neighbour ? result.indexOf(neighbour) + 1 : 0, 0, item);
	}
	return result;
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

export const virtualCountIds = "ALL,SNOOZED,UNREAD";
export const systemCountIds = folders
	.map(({ id }) => id)
	.filter((id) => !virtualCountIds.split(",").includes(id))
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
	// Like Gmail, a letter just read stays in «Непрочитанные» until the list reloads.
	if (folderLabel === "UNREAD") return false;
	return (
		remove.has(folderLabel) ||
		(remove.has("INBOX") && folderLabel.startsWith("CATEGORY_"))
	);
}
