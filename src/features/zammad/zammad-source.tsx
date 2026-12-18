import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { type TicketChange, zammadService } from "@/services/zammad.service";
import { showErrorToast } from "@/shared/errors/error-toasts";
import { tagKey } from "@/features/mail-cases/CaseTagPicker";
import { t } from "@/shared/i18n";
import {
	addArticle as addMockArticle,
	createZammadTicket,
	me as mockMe,
	resetZammad,
	subscribeZammad,
	updateZammadTicket,
	type ZammadPriority,
	type ZammadTicket,
	zammadAgents,
	zammadGroups,
	zammadInstance,
	zammadStates,
	zammadTickets,
} from "./zammad-mock";
import { useLiveInterval } from "@/features/live/work-live";

export type ZammadColumn = {
	id: string;
	name: string;
	color: string;
	type?: string;
};

export type NewTicketInput = {
	title: string;
	group: string;
	priority: ZammadPriority;
	customer: { name: string; email: string };
	body: string;
	internal?: boolean;
	/** Zammad macro to run right after the ticket is created. */
	macro?: string;
};

/**
 * Where the Zammad screen takes its tickets from: the connected Zammad
 * through the server, or the made-up preview tickets when nothing is connected.
 */
export type ZammadSource = {
	live: boolean;
	publicEmail: boolean;
	loading: boolean;
	error: string | null;
	address: string;
	lastSyncAt: string | null;
	tickets: ZammadTicket[];
	groups: string[];
	/** Zammad group name → the SupportOS team it belongs to. */
	groupLabels: Record<string, string>;
	agents: string[];
	/** Agents who can own a ticket of the group; missing when every agent can. */
	groupAgents?: Record<string, string[]>;
	me: string | null;
	states: ZammadColumn[];
	update: (id: string, change: TicketChange & { tags?: string[] }) => void;
	setTag: (id: string, name: string, selected: boolean) => Promise<void>;
	take: (id: string, owner: string, openState?: string) => Promise<void>;
	addArticle: (
		id: string,
		body: string,
		internal: boolean,
		state?: string,
	) => Promise<void>;
	create: (input: NewTicketInput) => Promise<string>;
	/** Closes the ticket with the result for the player. */
	resolve: (id: string, summary: string) => Promise<void>;
	/** Runs a Zammad macro; only a connected Zammad has macros. */
	applyMacro?: (id: string, macro: string) => Promise<void>;
	reset?: () => void;
	busy: boolean;
};

const knownStates: Record<string, { name: string; color: string }> = {
	new: { name: "Новый", color: "#60a5fa" },
	open: { name: "Открыт", color: "#f59e0b" },
	"pending reminder": { name: "Ожидание · напоминание", color: "#a78bfa" },
	"pending close": { name: "Ожидание · закрыть", color: "#94a3b8" },
	closed: { name: "Закрыт", color: "#34d399" },
};

/** A Zammad state as the board names it. */
export const stateLabel = (id: string) => knownStates[id]?.name ?? id;

function column(id: string, type = id) {
	return {
		id,
		name: knownStates[id]?.name ?? id,
		type,
		color: knownStates[id]?.color ?? knownStates[type]?.color ?? "#94a3b8",
	};
}

/**
 * Board columns for a live Zammad: its own states, merged ones left out.
 * When Zammad does not answer, its states are unknown: the usual ones are
 * shown instead, so the board stays. A state a ticket has that is not among
 * the columns gets a column of its own, so no ticket drops off the board.
 */
export function liveColumns(
	states: { name: string; type: string }[],
	tickets: { state: string }[] = [],
) {
	const columns = (
		states.length
			? states.filter((state) => !["merged", "removed"].includes(state.type))
			: Object.keys(knownStates).map((name) => ({ name, type: name }))
	).map((state) => column(state.name, state.type));
	const known = new Set(columns.map((item) => item.id));
	for (const ticket of tickets)
		if (ticket.state && !known.has(ticket.state)) {
			known.add(ticket.state);
			columns.push(column(ticket.state));
		}
	return columns;
}

function useMockSource(): ZammadSource {
	const [tickets, setTickets] = useState(zammadTickets);
	useEffect(() => subscribeZammad(() => setTickets(zammadTickets())), []);
	return {
		live: false,
		publicEmail: true,
		loading: false,
		error: null,
		address: zammadInstance.url.replace("https://", ""),
		lastSyncAt: null,
		tickets,
		groups: zammadGroups,
		groupLabels: {},
		agents: zammadAgents,
		me: mockMe,
		states: zammadStates,
		update: (id, change) => {
			const { priority, ...rest } = change;
			updateZammadTicket(id, {
				...rest,
				...(priority ? { priority: priority as ZammadPriority } : {}),
				...(change.state ? { pendingUntil: null } : {}),
			} as Partial<ZammadTicket>);
		},
		setTag: async (id, name, selected) => {
			const ticket = zammadTickets().find((item) => item.id === id);
			if (!ticket) throw new Error(t("Тикет не найден."));
			const tags = selected
				? ticket.tags.filter((tag) => tagKey(tag) !== tagKey(name))
				: [...new Set([...ticket.tags, tagKey(name)])];
			updateZammadTicket(id, { tags });
		},
		take: async (id, owner, openState) => {
			updateZammadTicket(id, {
				owner,
				...(openState ? { state: openState } : {}),
			});
		},
		addArticle: async (id, body, internal, state) =>
			addMockArticle(id, body, internal, state),
		resolve: async (id, summary) =>
			addMockArticle(
				id,
				summary ? `Итог для игрока:\n${summary}` : t("Тикет решён"),
				true,
				"closed",
			),
		create: async (input) => createZammadTicket(input).id,
		reset: resetZammad,
		busy: false,
	};
}

const listKey = ["zammad", "list"] as const;

function useLiveSource(
	meta: Extract<
		Awaited<ReturnType<typeof zammadService.meta>>,
		{ connected: true }
	>,
): ZammadSource {
	const client = useQueryClient();
	const listEvery = useLiveInterval(30_000);
	const list = useQuery({
		queryKey: listKey,
		queryFn: ({ signal }) => zammadService.list("", signal),
		refetchInterval: listEvery,
	});
	const replace = (ticket: ZammadTicket) => {
		client.setQueryData(["zammad", "ticket", ticket.id], ticket);
		client.setQueryData(
			listKey,
			(current: { tickets: ZammadTicket[] } | undefined) =>
				current && {
					...current,
					tickets: current.tickets.some((item) => item.id === ticket.id)
						? current.tickets.map((item) =>
								item.id === ticket.id
									? {
											...ticket,
											articles: [],
											articleCount: ticket.articles.length,
										}
									: item,
							)
						: [{ ...ticket, articles: [] }, ...current.tickets],
				},
		);
	};
	const failed = (error: unknown) =>
		showErrorToast(
			error instanceof Error ? error.message : t("Zammad временно недоступен."),
		);
	const update = useMutation({
		mutationFn: ({
			id,
			change,
		}: {
			id: string;
			change: TicketChange & { tags?: string[] };
		}) => {
			const { tags, ...rest } = change;
			const current = (list.data?.tickets ?? []).find((item) => item.id === id);
			const added = tags?.filter((tag) => !current?.tags.includes(tag)) ?? [];
			const removed = current?.tags.filter((tag) => !tags?.includes(tag)) ?? [];
			return zammadService.update(id, {
				...rest,
				...(tags ? { addTags: added, removeTags: removed } : {}),
			} as TicketChange);
		},
		onMutate: ({ id, change }) => {
			// The board moves the card at once; a refusal puts it back.
			const previous = client.getQueryData(listKey);
			const ticketKey = ["zammad", "ticket", id];
			const previousTicket = client.getQueryData<ZammadTicket>(ticketKey);
			// The open ticket shows the change at once too, not after Zammad answers.
			if (previousTicket)
				client.setQueryData(ticketKey, {
					...previousTicket,
					...change,
				} as ZammadTicket);
			client.setQueryData(
				listKey,
				(current: { tickets: ZammadTicket[] } | undefined) =>
					current && {
						...current,
						tickets: current.tickets.map((item) =>
							item.id === id ? ({ ...item, ...change } as ZammadTicket) : item,
						),
					},
			);
			return { previous, previousTicket };
		},
		onError: (error, { id }, context) => {
			if (context?.previous) client.setQueryData(listKey, context.previous);
			if (context?.previousTicket)
				client.setQueryData(["zammad", "ticket", id], context.previousTicket);
			failed(error);
		},
		onSuccess: ({ ticket }) => replace(ticket),
	});
	const article = useMutation({
		mutationFn: (input: {
			id: string;
			body: string;
			internal: boolean;
			state?: string;
		}) =>
			zammadService.article(input.id, input.body, input.internal, input.state),
		onSuccess: ({ ticket }) => replace(ticket),
	});
	const macro = useMutation({
		meta: { actionFeedback: { success: t("Макрос применён") } },
		mutationFn: (input: { id: string; macro: string }) =>
			zammadService.macro(input.id, input.macro),
		onSuccess: ({ ticket }) => {
			replace(ticket);
			void client.invalidateQueries({
				queryKey: ["zammad", "history", ticket.id],
			});
		},
	});
	const create = useMutation({
		mutationFn: (input: NewTicketInput) =>
			zammadService.create({
				title: input.title,
				group: input.group,
				customerEmail: input.customer.email,
				body: input.body,
				priority: input.priority,
				internal: input.internal ?? true,
				...(input.macro ? { macro: input.macro } : {}),
			}),
		onSuccess: ({ ticket }) => replace(ticket),
	});
	return {
		live: true,
		publicEmail: meta.publicEmail === true,
		loading: list.isPending,
		error: list.error ? list.error.message : meta.lastError,
		address: meta.baseUrl.replace("https://", ""),
		lastSyncAt: list.data?.lastSyncAt ?? meta.lastSyncAt,
		tickets: list.data?.tickets ?? [],
		groups: meta.groups,
		groupLabels: meta.groupLabels ?? {},
		agents: meta.agents,
		groupAgents: meta.groupAgents,
		me: meta.me,
		states: liveColumns(meta.states, list.data?.tickets ?? []),
		update: (id, change) => update.mutate({ id, change }),
		setTag: async (id, name, selected) => {
			const { ticket } = await zammadService.update(
				id,
				selected ? { removeTags: [name] } : { addTags: [name] },
			);
			replace(ticket);
			void client.invalidateQueries({ queryKey: ["zammad", "tagged-list"] });
			void client.invalidateQueries({ queryKey: ["zammad", "history", id] });
		},
		take: async (id) => {
			try {
				const { ticket } = await zammadService.take(id);
				replace(ticket);
			} catch (error) {
				failed(error);
				throw error;
			}
		},
		addArticle: async (id, body, internal, state) => {
			try {
				await article.mutateAsync({ id, body, internal, state });
			} catch (error) {
				failed(error);
				throw error;
			}
		},
		resolve: async (id, summary) => {
			try {
				replace((await zammadService.resolve(id, summary)).ticket);
			} catch (error) {
				failed(error);
				throw error;
			}
		},
		applyMacro: async (id, chosen) => {
			await macro.mutateAsync({ id, macro: chosen });
		},
		create: async (input) => {
			try {
				return (await create.mutateAsync(input)).ticket.id;
			} catch (error) {
				failed(error);
				throw error;
			}
		},
		busy:
			update.isPending ||
			article.isPending ||
			create.isPending ||
			macro.isPending,
	};
}

const SourceContext = createContext<ZammadSource | null>(null);

export function useZammad() {
	const source = useContext(SourceContext);
	if (!source) throw new Error("ZammadSourceProvider is missing");
	return source;
}

function LiveProvider({
	meta,
	children,
}: {
	meta: Parameters<typeof useLiveSource>[0];
	children: React.ReactNode;
}) {
	const source = useLiveSource(meta);
	return (
		<SourceContext.Provider value={source}>{children}</SourceContext.Provider>
	);
}

function MockProvider({ children }: { children: React.ReactNode }) {
	const source = useMockSource();
	return (
		<SourceContext.Provider value={source}>{children}</SourceContext.Provider>
	);
}

/** The open ticket with its messages: fetched fresh from Zammad when live. */
export function useZammadTicket(
	id: string | undefined,
	{ preview = false } = {},
) {
	const source = useZammad();
	const ticketEvery = useLiveInterval(20_000);
	const query = useQuery({
		queryKey: ["zammad", "ticket", id],
		queryFn: ({ signal }) =>
			zammadService.ticket(id ?? "", signal).then(({ ticket }) => ticket),
		enabled: source.live && Boolean(id),
		refetchInterval: preview ? false : ticketEvery,
	});
	const listed = source.tickets.find((ticket) => ticket.id === id);
	return {
		ticket: source.live
			? query.isError
				? undefined
				: (query.data ?? listed)
			: listed,
		loading: source.live && Boolean(id) && query.isPending,
	};
}

/** Live tickets when Zammad is connected, the preview otherwise. */
export function ZammadSourceProvider({
	children,
	fallback,
	offline,
}: {
	children: React.ReactNode;
	fallback: React.ReactNode;
	/** Shown instead of the demo tickets when Zammad is not connected. */
	offline?: React.ReactNode;
}) {
	const meta = useQuery({
		queryKey: ["zammad", "meta"],
		queryFn: ({ signal }) => zammadService.meta(signal),
		staleTime: 60_000,
		retry: 1,
	});
	const connected = useMemo(
		() => (meta.data?.connected ? meta.data : null),
		[meta.data],
	);
	if (meta.isPending) return <>{fallback}</>;
	if (connected)
		return <LiveProvider meta={connected}>{children}</LiveProvider>;
	if (offline !== undefined) return <>{offline}</>;
	return <MockProvider>{children}</MockProvider>;
}
