import { t } from "@/shared/i18n";
import type { MailLayout } from "../../shared/mail-layout.js";
import { authenticatedFetch } from "./authenticated-fetch";

export type MailboxIcon = {
	text: string;
	tone: number;
	color?: string;
	image?: string;
};
export type Mailbox = {
	id: string;
	address: string;
	provider: "gmail";
	icon?: MailboxIcon | null;
	/** "reconnect" after Google revoked access: password change, 2FA reset or removed permission. */
	auth_status?: "ok" | "reconnect";
	auth_failed_at?: string | null;
	/** Shared department (Support, VIP and so on), set by an administrator. */
	department_id?: string | null;
};
export type MailDepartment = { id: string; name: string; color: number };
export type MailStats = {
	id: string;
	unread: number | null;
	recentId?: string;
	recentDate?: number | null;
	recentThreadId?: string;
	recentFrom?: string;
	recentSubject?: string;
	reconnect?: boolean;
	/** Unread letters Gmail filed as spam; null when Gmail did not answer. */
	spam?: number | null;
};
export type MailLabelColor = { backgroundColor: string; textColor: string };
export type MailLabel = {
	id: string;
	name: string;
	type: "system" | "user";
	color?: MailLabelColor;
};
export type MailLabelChanges = { add: string[]; remove: string[] };
export type MailTemplateScope = "shared" | "personal";
export type MailTemplateSummary = {
	id: string;
	title: string;
	subject: string;
	revision: number;
};
export type MailTemplate = MailTemplateSummary & {
	body: string;
	html?: string | null;
	layout?: MailLayout | null;
};
export type MailTemplateInput = Pick<
	MailTemplate,
	"title" | "subject" | "body" | "html" | "layout"
> &
	Partial<Pick<MailTemplate, "id" | "revision">>;
export type StaffMember = { id: string; email: string; display_name: string };
export type MailGroupRef = { id: string; name: string };
export type MailboxAccess = {
	members: (StaffMember & { direct: boolean; groups: MailGroupRef[] })[];
	groups: (MailGroupRef & { size: number })[];
	excluded: (StaffMember & { groups: MailGroupRef[] })[];
};
export type MailGroup = MailGroupRef & {
	members: StaffMember[];
	mailboxes: string[];
};
export type MailThreadStatus = "open" | "pending" | "closed";
export type MailPlayerContact = {
	id: number;
	name: string | null;
	email: string;
	login: string | null;
	phone: string | null;
	blocked: boolean;
	labels: string[];
	attributes: Record<string, string>;
	lastActivityAt: number | null;
};
export type MailPlayerCard = {
	/** False when chats are not connected on the server. */
	chats: boolean;
	contact: MailPlayerContact | null;
	unavailable?: boolean;
};

export type MailThreadState = {
	status: MailThreadStatus;
	assignee: { id: string; name: string } | null;
	/** Клиент написал после последней смены статуса: ветка снова в работе. */
	reopened?: boolean;
};
export type MailThreadStateChange = {
	id: string;
	status?: MailThreadStatus;
	/** "me", a staff id, or null to release the thread. */
	assignee?: string | null;
	/** The assignee the agent saw; the change fails with 409 if it moved. */
	expected?: string | null;
	force?: boolean;
};
export type MailQueueFilter =
	| "attention"
	| "open"
	| "mine"
	| "unassigned"
	| "all";
export type MailRow = {
	/** Set on rows of the shared queue, which mixes mailboxes. */
	boxId?: string;
	state?: MailThreadState;
	id: string;
	threadId: string;
	draftId?: string;
	labels: string[];
	count: number;
	date: number;
	from: string;
	staffSender?: string;
	to: string;
	cc: string;
	bcc: string;
	subject: string;
	snippet: string;
	replyTo: string | null;
	messageId: string | null;
	inReplyTo?: string | null;
};
export type MailAttachment = {
	id: string;
	name: string;
	type: string;
	size: number;
};
export type MailMessage = Omit<MailRow, "count"> & {
	text: string;
	html: string;
	attachments: MailAttachment[];
	clipped?: boolean;
};
export type MailDraft = {
	to: string;
	cc: string;
	bcc: string;
	subject: string;
	text: string;
	html?: string;
	threadId?: string;
	replyId?: string;
	draftId?: string;
	attachments: { name: string; data: string }[];
	preservedAttachments?: boolean;
	/** An answer to a player's letter: adds the rating link when ratings are on. */
	rate?: boolean;
};

/**
 * Mailboxes opened through a ticket made from one of their letters: the agent answers
 * the player from there without access to the whole mailbox.
 */
const ticketGrants = new Map<string, string>();

/** Sends this mailbox's requests on behalf of the ticket until the returned function is called. */
export function openMailboxThroughTicket(boxId: string, ticketId: string) {
	ticketGrants.set(boxId, ticketId);
	return () => {
		if (ticketGrants.get(boxId) === ticketId) ticketGrants.delete(boxId);
	};
}

async function request<T>(
	action: string,
	query: Record<string, string> = {},
	body?: unknown,
	signal?: AbortSignal,
): Promise<T> {
	const ticket = query.box ? ticketGrants.get(query.box) : undefined;
	const response = await authenticatedFetch(
		`/api/mail?${new URLSearchParams({ action, ...query, ...(ticket ? { ticket } : {}) })}`,
		body === undefined
			? {
					signal: signal
						? AbortSignal.any([signal, AbortSignal.timeout(55_000)])
						: AbortSignal.timeout(55_000),
				}
			: {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				},
	);
	const result = await response.json().catch(() => ({}));
	if (!response.ok)
		throw Object.assign(
			new Error(result.error ?? t("Не удалось загрузить почту.")),
			{ code: result.code, status: response.status, state: result.state },
		);
	return result;
}

export const mailService = {
	list: (signal?: AbortSignal) =>
		request<{
			configured: boolean;
			admin: boolean;
			canManageFolders: boolean;
			/** Team-wide order of Gmail folders; empty keeps the built-in one. */
			folderOrder?: string[];
			mailboxes: Mailbox[];
			departments?: MailDepartment[];
		}>("list", {}, undefined, signal),
	saveDepartment: (department: MailDepartment & { mailboxIds: string[] }) =>
		request<{ id: string }>("department-save", {}, department),
	deleteDepartment: (id: string) =>
		request<{ ok: true }>("department-delete", {}, { id }),
	/** Saves the team-wide order of Gmail folders (needs folder management). */
	saveFolderOrder: (order: string[]) =>
		request<{ folderOrder: string[] }>("save-folder-order", {}, { order }),
	/** Personal reading settings: images in letters are shown by default. */
	settings: (signal?: AbortSignal) =>
		request<{ showImages: boolean }>("settings", {}, undefined, signal),
	saveSettings: (settings: { showImages: boolean }) =>
		request<{ showImages: boolean }>("save-settings", {}, settings),
	/** Время последнего push от Gmail по доступным ящикам (если push включён). */
	changes: (signal?: AbortSignal) =>
		request<{ push: boolean; at: string | null }>(
			"changes",
			{},
			undefined,
			signal,
		),
	stats: (signal?: AbortSignal) =>
		request<{ stats: MailStats[] }>("stats", {}, undefined, signal),
	folderCounts: (box: string, ids: string, signal?: AbortSignal) =>
		request<{ counts: Record<string, number | null> }>(
			"folder-counts",
			{ box, ids },
			undefined,
			signal,
		),
	start: (address: string) =>
		request<{ url: string; state: string }>("oauth-start", {}, { address }),
	finish: (code: string, state: string, icon?: MailboxIcon | null) =>
		request<Mailbox>("oauth-finish", {}, { code, state, icon }),
	setIcon: (box: string, icon: MailboxIcon | null) =>
		request<Mailbox>("set-mailbox-icon", { box }, { icon }),
	members: (box: string) => request<MailboxAccess>("members", { box }),
	grant: (box: string, email: string) =>
		request<MailboxAccess>("grant", { box }, { email }),
	revoke: (box: string, userId: string) =>
		request<MailboxAccess>("revoke", { box }, { userId }),
	boxGroup: (box: string, group: string, remove = false) =>
		request<MailboxAccess>("box-group", { box }, { group, remove }),
	exclude: (box: string, userId: string, remove = false) =>
		request<MailboxAccess>("exclude", { box }, { userId, remove }),
	groups: (signal?: AbortSignal) =>
		request<{ groups: MailGroup[] }>("groups", {}, undefined, signal),
	saveGroup: (name: string, id?: string) =>
		request<{ groups: MailGroup[] }>("group-save", {}, { id, name }),
	deleteGroup: (id: string) =>
		request<{ groups: MailGroup[] }>("group-delete", {}, { id }),
	groupMember: (
		group: string,
		person: { email: string } | { userId: string },
		remove = false,
	) =>
		request<{ groups: MailGroup[] }>(
			"group-member",
			{},
			{ group, ...person, remove },
		),
	healthCheck: async () => {
		const result = await request<{
			mailboxes?: { id: string; auth_status: "ok" | "reconnect" | "unknown" }[];
		}>("health-check", {}, {});
		// A broken answer must show an error, not take the whole page down.
		if (!Array.isArray(result?.mailboxes))
			throw new Error(t("Не удалось проверить ящики. Повторите попытку."));
		return { mailboxes: result.mailboxes };
	},
	templates: (
		box: string,
		scope: MailTemplateScope,
		q: string,
		offset: number,
		signal?: AbortSignal,
	) =>
		request<{ templates: MailTemplateSummary[]; next: number | null }>(
			"templates",
			{ box, scope, q, offset: String(offset) },
			undefined,
			signal,
		),
	template: (
		box: string,
		scope: MailTemplateScope,
		id: string,
		signal?: AbortSignal,
	) =>
		request<MailTemplate>("templates", { box, scope, id }, undefined, signal),
	importTemplateHtml: (box: string, html: string) =>
		request<{ html: string }>("import-template-html", { box }, { html }),
	saveTemplate: (
		box: string,
		scope: MailTemplateScope,
		draft: MailTemplateInput,
	) => request<MailTemplate>("save-template", { box, scope }, draft),
	deleteTemplate: (
		box: string,
		scope: MailTemplateScope,
		{ id, revision }: MailTemplateSummary,
	) => request("delete-template", { box, scope }, { id, revision }),
	labels: (box: string, signal?: AbortSignal) =>
		request<{ labels: MailLabel[] }>("labels", { box }, undefined, signal),
	labelColors: (box: string, ids: string, signal?: AbortSignal) =>
		request<{ colors: Record<string, MailLabelColor | null> }>(
			"label-colors",
			{ box, ids },
			undefined,
			signal,
		),
	createLabel: (box: string, name: string, color?: MailLabelColor) =>
		request<MailLabel>("create-label", { box }, { name, color }),
	editLabel: (box: string, id: string, name: string, color?: MailLabelColor) =>
		request<MailLabel>("edit-label", { box }, { id, name, color }),
	deleteLabel: (box: string, id: string) =>
		request("delete-label", { box }, { id }),
	setLabelColor: (box: string, id: string, color: MailLabelColor) =>
		request<MailLabel>("set-label-color", { box }, { id, color }),
	folder: (
		box: string,
		label: string,
		q: string,
		page: string,
		signal?: AbortSignal,
	) =>
		request<{ rows: MailRow[]; next: string | null }>(
			"folder",
			{ box, label, q, page },
			undefined,
			signal,
		),
	thread: (box: string, id: string, before = "", signal?: AbortSignal) =>
		request<{ id: string; messages: MailMessage[]; before: string | null }>(
			"thread",
			{ box, id, before },
			undefined,
			signal,
		),
	draft: (box: string, id: string) =>
		request<{ id: string; message: MailMessage }>("draft", { box, id }),
	change: (
		box: string,
		id: string,
		operation: string,
		label?: string,
		source?: string,
		labels?: MailLabelChanges,
	) =>
		request(
			"change-thread",
			{ box },
			{ id, operation, label, source, ...labels },
		),
	deleteDraft: (box: string, id: string) =>
		request("delete-draft", { box }, { id }),
	save: (box: string, draft: MailDraft) =>
		request<{ id: string }>("save-draft", { box }, draft),
	send: (box: string, draft: MailDraft) =>
		request<{ id: string; staffSenderMissing?: boolean }>(
			"send",
			{ box },
			draft,
		),
	queue: (boxes: string[], filter: MailQueueFilter, signal?: AbortSignal) =>
		request<{ rows: MailRow[]; failed: string[] }>(
			"queue",
			{ boxes: boxes.join(","), filter },
			undefined,
			signal,
		),
	player: (box: string, id: string, email: string, signal?: AbortSignal) =>
		request<MailPlayerCard>("player", { box, id, email }, undefined, signal),
	assignees: (box: string, signal?: AbortSignal) =>
		request<{ assignees: { id: string; name: string }[] }>(
			"assignees",
			{ box },
			undefined,
			signal,
		),
	threadState: (box: string, change: MailThreadStateChange) =>
		request<{ state: MailThreadState }>("thread-state", { box }, change),
	attachment: (box: string, message: string, id: string) =>
		request<{ data: string }>("attachment", { box, message, id }),
};
