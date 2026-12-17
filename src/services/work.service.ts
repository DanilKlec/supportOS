import { t } from "@/shared/i18n";
import { authenticatedFetch } from "./authenticated-fetch";

export type WorkStatus = "online" | "break" | "training" | "offline";

export type HandoverItem = {
	kind: "chat" | "ticket" | "mail";
	key: string;
	title: string;
	who: string;
	ours: boolean;
	/** Given back to the team's queue when the shift ended. */
	released: boolean;
};

export type Handover = {
	id: string;
	author: { id: string; name: string };
	mine: boolean;
	note: string;
	items: HandoverItem[];
	read: boolean;
	readCount: number;
	createdAt: string;
};

export type PersonStatus = {
	id: string;
	name: string;
	status: WorkStatus | null;
	note: string;
	since: string | null;
	/** Wants chats when on the line. */
	chats: boolean;
	/** Gets letters assigned automatically when on the line. */
	mail: boolean;
	/** Takes chats right now: the chat switch is on and the chats screen is open. */
	inChats: boolean;
};

export type StatusChange = {
	status?: WorkStatus;
	note?: string;
	chats?: boolean;
	mail?: boolean;
	/** Another person: a shift lead switches their mail. */
	user?: string;
};

export type TeamStatus = {
	ready?: false;
	me: {
		status: WorkStatus;
		note: string;
		since: string;
		chats?: boolean;
		mail?: boolean;
	} | null;
	people: PersonStatus[];
	/** May switch the mail of the team. */
	manager?: boolean;
};

async function request<T>(
	action: string,
	body?: unknown,
	signal?: AbortSignal,
): Promise<T> {
	const response = await authenticatedFetch(`/api/work?action=${action}`, {
		method: body === undefined ? "GET" : "POST",
		headers:
			body === undefined ? undefined : { "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
		signal,
	});
	const result = await response.json().catch(() => ({}));
	if (!response.ok)
		throw Object.assign(
			new Error(
				result.error ?? t("Не удалось выполнить действие. Попробуйте ещё раз."),
			),
			{ status: response.status },
		);
	return result as T;
}

export const workService = {
	handovers: (signal?: AbortSignal) =>
		request<{ ready?: false; handovers: Handover[] }>(
			"handovers",
			undefined,
			signal,
		),
	saveHandover: (note: string, items: HandoverItem[]) =>
		request<{ id: string | null }>("handover-save", { note, items }),
	readHandover: (id: string) => request<{ ok: true }>("handover-read", { id }),
	status: (signal?: AbortSignal) =>
		request<TeamStatus>("status", undefined, signal),
	setStatus: (change: StatusChange) =>
		request<{ status: unknown }>("status-set", change),
};
