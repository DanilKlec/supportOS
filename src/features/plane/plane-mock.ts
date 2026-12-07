/**
 * Plane integration PREVIEW. Nothing here talks to Plane: projects, states,
 * people and tasks are made up, and links live only in this browser's
 * localStorage. The real integration would call the Plane REST API from the
 * server (X-API-Key) and take state changes from Plane webhooks.
 */
import type { Ticket } from "@/services/tickets.service";
import { ticketNumber } from "../../../shared/ticket-types.js";

export type PlaneStateGroup =
	| "backlog"
	| "unstarted"
	| "started"
	| "completed"
	| "cancelled";
export type PlaneState = {
	id: string;
	name: string;
	group: PlaneStateGroup;
	color: string;
};
export type PlanePriority = "urgent" | "high" | "medium" | "low" | "none";
export type PlaneMember = { id: string; name: string };
export type PlaneLabel = { id: string; name: string; color: string };
export type PlaneProject = {
	id: string;
	identifier: string;
	name: string;
	states: PlaneState[];
	labels: PlaneLabel[];
};
export type PlaneComment = {
	id: string;
	author: string;
	body: string;
	at: string;
	/** Where the comment was written; the other side gets a copy. */
	from: "plane" | "supportos";
};
export type PlaneIssue = {
	id: string;
	key: string;
	projectId: string;
	title: string;
	stateId: string;
	priority: PlanePriority;
	assignee: PlaneMember | null;
	labelIds: string[];
	createdAt: string;
	updatedAt: string;
	syncedAt: string;
	comments: PlaneComment[];
	options: { syncComments: boolean; resolveOnDone: boolean };
};

export const planeWorkspace = {
	baseUrl: "https://api.plane.so",
	appUrl: "https://app.plane.so",
	slug: "supportos-tech",
	name: "SupportOS · Тех. отдел",
	bot: "SupportOS Bot",
};

const states: PlaneState[] = [
	{ id: "backlog", name: "Backlog", group: "backlog", color: "#8b8d98" },
	{ id: "todo", name: "Todo", group: "unstarted", color: "#a1a1aa" },
	{ id: "progress", name: "In Progress", group: "started", color: "#f59e0b" },
	{ id: "review", name: "In Review", group: "started", color: "#8b5cf6" },
	{ id: "done", name: "Done", group: "completed", color: "#22c55e" },
	{ id: "cancelled", name: "Cancelled", group: "cancelled", color: "#ef4444" },
];
const labels: PlaneLabel[] = [
	{ id: "support", name: "из поддержки", color: "#38bdf8" },
	{ id: "bug", name: "bug", color: "#ef4444" },
	{ id: "payments", name: "payments", color: "#f59e0b" },
	{ id: "vip", name: "VIP", color: "#a855f7" },
];

export const planeProjects: PlaneProject[] = [
	{ id: "tech", identifier: "TECH", name: "Тех. отдел", states, labels },
	{ id: "pay", identifier: "PAY", name: "Платежи", states, labels },
	{ id: "web", identifier: "WEB", name: "Сайт и приложение", states, labels },
];
export const planeMembers: PlaneMember[] = [
	{ id: "u1", name: "Артём Ковалёв" },
	{ id: "u2", name: "Ольга Синицына" },
	{ id: "u3", name: "Денис Мартынов" },
];

/** Ticket priority → Plane priority (Plane has no separate "normal"). */
export const priorityFromTicket: Record<string, PlanePriority> = {
	urgent: "urgent",
	high: "high",
	normal: "medium",
};
export const planePriorityNames: Record<PlanePriority, string> = {
	urgent: "Urgent",
	high: "High",
	medium: "Medium",
	low: "Low",
	none: "None",
};

/** Default mapping shown in settings: which Plane project a team's tickets go to. */
export const defaultTeamProjects: Record<string, string> = {
	finance: "pay",
	payments: "pay",
	risk: "tech",
	kyc: "tech",
	vip: "tech",
};

export function projectOf(id: string) {
	return planeProjects.find((project) => project.id === id) ?? planeProjects[0];
}
export function stateOf(issue: PlaneIssue) {
	const project = projectOf(issue.projectId);
	return (
		project.states.find((state) => state.id === issue.stateId) ??
		project.states[0]
	);
}
export function issueUrl(issue: PlaneIssue) {
	return `${planeWorkspace.appUrl}/${planeWorkspace.slug}/browse/${issue.key}/`;
}

const storageKey = "supportos-plane-preview:v1";
type Store = Record<string, PlaneIssue | null>;
const listeners = new Set<() => void>();

function load(): Store {
	try {
		return JSON.parse(localStorage.getItem(storageKey) ?? "{}") as Store;
	} catch {
		return {};
	}
}
function save(store: Store) {
	localStorage.setItem(storageKey, JSON.stringify(store));
	for (const listener of listeners) listener();
}
export function subscribePlane(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

const iso = (minutesAgo: number) =>
	new Date(Date.now() - minutesAgo * 60_000).toISOString();
let counter = 140;
function nextKey(projectId: string) {
	counter += 1;
	return `${projectOf(projectId).identifier}-${counter}`;
}

/**
 * Every even ticket already has a task, so the preview shows both states on
 * real data without anyone clicking first.
 */
function seeded(ticket: Pick<Ticket, "id" | "number" | "title" | "teamId">) {
	if (ticket.number % 2 !== 0) return null;
	const projectId = defaultTeamProjects[ticket.teamId] ?? "tech";
	const stepped = ticket.number % 4 === 0;
	return {
		id: `seed-${ticket.id}`,
		key: `${projectOf(projectId).identifier}-${100 + (ticket.number % 90)}`,
		projectId,
		title: `[${ticketNumber(ticket.number)}] ${ticket.title}`,
		stateId: stepped ? "review" : "progress",
		priority: "high",
		assignee: planeMembers[ticket.number % planeMembers.length],
		labelIds: ["support", "bug"],
		createdAt: iso(26 * 60),
		updatedAt: iso(stepped ? 12 : 95),
		syncedAt: iso(1),
		comments: [
			{
				id: "c1",
				author: "Агент Мария",
				body: "Игрок не может вывести средства, ошибка на шаге подтверждения.",
				at: iso(25 * 60),
				from: "supportos",
			},
			{
				id: "c2",
				author: planeMembers[ticket.number % planeMembers.length].name,
				body: stepped
					? "Исправление на ревью, выкатим сегодня вечером."
					: "Воспроизвёл, смотрю логи платёжного шлюза.",
				at: iso(stepped ? 12 : 95),
				from: "plane",
			},
		],
		options: { syncComments: true, resolveOnDone: true },
	} satisfies PlaneIssue;
}

export function linkedIssue(
	ticket: Pick<Ticket, "id" | "number" | "title" | "teamId">,
) {
	const store = load();
	if (Object.hasOwn(store, ticket.id)) return store[ticket.id];
	return seeded(ticket);
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function createIssue(
	ticketId: string,
	draft: Omit<
		PlaneIssue,
		"id" | "key" | "createdAt" | "updatedAt" | "syncedAt" | "comments"
	> & { description: string },
) {
	await wait(700);
	const now = new Date().toISOString();
	const { description, ...rest } = draft;
	const issue: PlaneIssue = {
		...rest,
		id: crypto.randomUUID(),
		key: nextKey(draft.projectId),
		createdAt: now,
		updatedAt: now,
		syncedAt: now,
		comments: [
			{
				id: crypto.randomUUID(),
				author: planeWorkspace.bot,
				body: description,
				at: now,
				from: "supportos",
			},
		],
	};
	save({ ...load(), [ticketId]: issue });
	return issue;
}

/** Linking an existing task by its key, e.g. TECH-87. */
export async function linkIssue(ticketId: string, key: string) {
	await wait(500);
	const match = /^([A-Z]{2,8})-(\d{1,6})$/.exec(key.trim().toUpperCase());
	const project = planeProjects.find(
		({ identifier }) => identifier === match?.[1],
	);
	if (!match || !project)
		throw new Error(
			"Задача не найдена. Ключ выглядит как TECH-87, проекты: TECH, PAY, WEB.",
		);
	const now = new Date().toISOString();
	const issue: PlaneIssue = {
		id: crypto.randomUUID(),
		key: `${match[1]}-${match[2]}`,
		projectId: project.id,
		title: "Не проходит вывод на карты Mir после обновления шлюза",
		stateId: "todo",
		priority: "high",
		assignee: planeMembers[1],
		labelIds: ["payments"],
		createdAt: iso(3 * 24 * 60),
		updatedAt: iso(240),
		syncedAt: now,
		comments: [],
		options: { syncComments: true, resolveOnDone: true },
	};
	save({ ...load(), [ticketId]: issue });
	return issue;
}

export function unlinkIssue(ticketId: string) {
	save({ ...load(), [ticketId]: null });
}

export function updateIssue(
	ticketId: string,
	issue: PlaneIssue,
	change: Partial<PlaneIssue>,
) {
	const next = {
		...issue,
		...change,
		updatedAt: new Date().toISOString(),
		syncedAt: new Date().toISOString(),
	};
	save({ ...load(), [ticketId]: next });
	return next;
}

export function addComment(
	ticketId: string,
	issue: PlaneIssue,
	author: string,
	body: string,
) {
	return updateIssue(ticketId, issue, {
		comments: [
			...issue.comments,
			{
				id: crypto.randomUUID(),
				author,
				body,
				at: new Date().toISOString(),
				from: "supportos",
			},
		],
	});
}

/**
 * What a webhook from Plane would do: the developer moves the task on and
 * writes a comment. Only for the preview.
 */
export function simulatePlaneEvent(ticketId: string, issue: PlaneIssue) {
	const order = ["backlog", "todo", "progress", "review", "done"];
	const at = order.indexOf(issue.stateId);
	const stateId = order[Math.min(order.length - 1, at + 1)] ?? "progress";
	const developer = issue.assignee?.name ?? planeMembers[0].name;
	const body: Record<string, string> = {
		todo: "Взял в план на текущий цикл.",
		progress: "Начал разбираться, нужны логи за вчера — уже нашёл.",
		review: "Исправление готово, отдал на ревью.",
		done: "Выкатили исправление, можно сообщить игроку.",
	};
	return updateIssue(ticketId, issue, {
		stateId,
		comments: [
			...issue.comments,
			{
				id: crypto.randomUUID(),
				author: developer,
				body: body[stateId] ?? "Обновил задачу.",
				at: new Date().toISOString(),
				from: "plane",
			},
		],
	});
}

export type WebhookDelivery = {
	id: string;
	event: string;
	key: string;
	result: string;
	ok: boolean;
	at: string;
};
export const recentDeliveries: WebhookDelivery[] = [
	{
		id: "d1",
		event: "Задача изменена",
		key: "TECH-128",
		result: "Статус → In Review, тикет T-208 обновлён",
		ok: true,
		at: iso(12),
	},
	{
		id: "d2",
		event: "Новый комментарий",
		key: "PAY-131",
		result: "Комментарий скопирован в тикет T-215",
		ok: true,
		at: iso(41),
	},
	{
		id: "d3",
		event: "Задача изменена",
		key: "TECH-119",
		result: "Done → тикету T-190 предложено «Отметить решённым»",
		ok: true,
		at: iso(95),
	},
	{
		id: "d4",
		event: "Задача изменена",
		key: "WEB-77",
		result: "Задача не привязана к тикету — пропущено",
		ok: true,
		at: iso(160),
	},
	{
		id: "d5",
		event: "Задача изменена",
		key: "TECH-101",
		result: "Подпись не совпала — отклонено (401)",
		ok: false,
		at: iso(310),
	},
];
