import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
	Clock,
	Hand,
	Inbox,
	ListTodo,
	LogOut,
	Mail,
	MessagesSquare,
	Ticket as TicketIcon,
	X,
} from "lucide-react";
import {
	lazy,
	type ReactNode,
	Suspense,
	useEffect,
	useMemo,
	useState,
} from "react";
import { Button, EmptyState, IconButton } from "@/components/ui";
import {
	assignedChats,
	assignedChatsKey,
} from "@/features/chatwoot/chat-alerts";
import { useLiveInterval } from "@/features/live/work-live";
import { chatwootService } from "@/services/chatwoot.service";
import { mailService } from "@/services/mail.service";
import { mailCasesService } from "@/services/mail-cases.service";
import type { WorkStatus } from "@/services/work.service";
import { zammadService } from "@/services/zammad.service";
import { showErrorToast } from "@/shared/errors/error-toasts";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { can } from "../../../shared/access.js";
import {
	ChannelSwitches,
	HandoverBanner,
	HandoverDialog,
	StartShift,
	StatusPicker,
	TeamStrip,
	useShift,
} from "./ShiftPanel";
import {
	byUrgency,
	chatItems,
	mailItems,
	nextFree,
	ticketItems,
	type WorkItem,
	type WorkKind,
} from "./work-queue";
import "./work.css";

const QualityReviews = lazy(() =>
	import("@/features/quality/QualityReviews").then((module) => ({
		default: module.QualityReviews,
	})),
);

const kindIcon: Record<WorkKind, ReactNode> = {
	chat: <MessagesSquare size={15} aria-hidden="true" />,
	ticket: <TicketIcon size={15} aria-hidden="true" />,
	mail: <Mail size={15} aria-hidden="true" />,
};
const kindLabel: Record<WorkKind, string> = {
	chat: "Чат",
	ticket: "Тикет",
	mail: "Письмо",
};

/** "5 мин", "3 ч", "2 дн" since the player started waiting. */
export function waited(since: number, now: number) {
	const minutes = Math.max(0, Math.floor((now - since) / 60_000));
	if (minutes < 1) return t("только что");
	if (minutes < 60) return t("{n} мин", { n: minutes });
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return t("{n} ч", { n: hours });
	return t("{n} дн", { n: Math.floor(hours / 24) });
}

function useNow() {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 30_000);
		return () => window.clearInterval(timer);
	}, []);
	return now;
}

/**
 * One queue for the shift: the person's chats, letters and tickets together, the most
 * urgent first, and the free tickets and letters of their teams with "Take next".
 */
export function WorkQueuePage() {
	return <WorkQueue />;
}

/**
 * The person's chats, letters and tickets, shared by the page, the panel beside the chats
 * and the counter on its button (one cache, so they never disagree).
 * `withChats: false` beside the chats, where the chat list is already on screen.
 */
export function useWorkItems({ withChats }: { withChats: boolean }) {
	const access = useAuthStore((state) => state.session?.user.access);
	const userId = useAuthStore((state) => state.session?.user.id);
	const canChats = can(access, "chats.use") && withChats;
	const canTickets = can(access, "tickets.use");
	const canMail = can(access, "mail.use");
	const every = useLiveInterval(30_000);
	const mailEvery = useLiveInterval(30_000, "mail");
	const chats = useQuery({
		queryKey: assignedChatsKey,
		queryFn: () => chatwootService.conversations(assignedChats),
		enabled: canChats,
		refetchInterval: every,
		retry: false,
	});
	const meta = useQuery({
		queryKey: ["zammad", "meta"],
		queryFn: ({ signal }) => zammadService.meta(signal),
		enabled: canTickets,
		staleTime: 60_000,
		retry: false,
	});
	const connected = meta.data?.connected === true;
	const tickets = useQuery({
		queryKey: ["zammad", "list"],
		queryFn: ({ signal }) => zammadService.list("", signal),
		enabled: connected,
		refetchInterval: every,
		retry: false,
	});
	const letters = useQuery({
		queryKey: ["mail-cases", "work"],
		queryFn: ({ signal }) =>
			mailCasesService.list({ status: "active", size: 200 }, signal),
		enabled: canMail && canTickets,
		refetchInterval: mailEvery,
		retry: false,
	});
	const me = meta.data?.connected ? meta.data.me : null;
	const groupAgents = meta.data?.connected ? meta.data.groupAgents : undefined;
	const items = useMemo(() => {
		// Chats come from the same cache as the chat alerts; leave them out where they are not wanted.
		const rows = canChats
			? (chats.data?.payload ?? chats.data?.data?.payload ?? [])
			: [];
		return [
			...chatItems(rows),
			...(connected
				? ticketItems(tickets.data?.tickets ?? [], me, groupAgents)
				: []),
			...(letters.data?.ready === false || !(canMail && canTickets)
				? []
				: mailItems(
						letters.data?.cases ?? [],
						userId,
						letters.data?.slaMinutes,
					)),
		];
	}, [
		canChats,
		connected,
		canMail,
		canTickets,
		chats.data,
		tickets.data,
		letters.data,
		me,
		groupAgents,
		userId,
	]);
	const mine = items.filter((item) => item.mine).sort(byUrgency);
	const free = items.filter((item) => !item.mine).sort(byUrgency);
	const loading =
		(canChats && chats.isPending) ||
		(canTickets && meta.isPending) ||
		(connected && tickets.isPending);
	return {
		items,
		mine,
		free,
		me,
		userId,
		canChats,
		canTickets,
		canMail,
		loading,
	};
}

/**
 * The queue itself. `panel`: the narrow version beside the chats, where the chat list is
 * already on screen, so the person never leaves live chats to see their letters and tickets.
 */
export function WorkQueue({
	panel = false,
	onClose,
}: {
	panel?: boolean;
	onClose?: () => void;
}) {
	const access = useAuthStore((state) => state.session?.user.access);
	const hasChats = can(access, "chats.use");
	const navigate = useNavigate();
	const client = useQueryClient();
	const now = useNow();
	const shift = useShift();
	const [handing, setHanding] = useState(false);
	const {
		items,
		mine,
		free,
		me,
		userId,
		canChats,
		canTickets,
		canMail,
		loading,
	} = useWorkItems({ withChats: !panel });
	const next = nextFree(items);
	const counts = {
		chat: mine.filter((item) => item.kind === "chat").length,
		ticket: mine.filter((item) => item.kind === "ticket").length,
		mail: mine.filter((item) => item.kind === "mail").length,
	};

	const open = (item: Pick<WorkItem, "chatId" | "ticketId" | "mail">) => {
		if (item.chatId)
			void navigate({
				to: "/inbox",
				state: (previous) => ({
					...previous,
					workspaceSearch: { chatId: item.chatId as number },
				}),
			});
		else if (item.ticketId)
			void navigate({
				to: "/tickets",
				state: (previous) => ({
					...previous,
					workspaceSearch: { ticketId: item.ticketId as string },
				}),
			});
		else if (item.mail)
			void navigate({
				to: "/tickets",
				state: (previous) => ({
					...previous,
					workspaceSearch: {
						mailCase: item.mail as { boxId: string; threadId: string },
					},
				}),
			});
	};
	const take = useMutation({
		mutationFn: async (item: WorkItem) => {
			if (item.ticketId && me)
				await zammadService.update(item.ticketId, {
					owner: me,
					state: "open",
				});
			else if (item.mail)
				await mailService.threadState(item.mail.boxId, {
					id: item.mail.threadId,
					assignee: "me",
				});
			return item;
		},
		onSuccess: (item) => {
			void client.invalidateQueries({ queryKey: ["zammad", "list"] });
			void client.invalidateQueries({ queryKey: ["mail-cases"] });
			// Beside the chats taking does not leave them: the item moves to "Mine" for later.
			if (!panel) open(item);
		},
		onError: (error) => showErrorToast(error.message),
	});
	const takeNext = () => {
		if (next) take.mutate(next);
	};
	// Alt+N takes the next free ticket or letter, as on the tickets page.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the latest `next` is read on each press
	useEffect(() => {
		// Beside the chats the keys belong to the reply box: no shortcut there.
		if (panel) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.altKey && event.code === "KeyN" && !event.repeat) {
				event.preventDefault();
				takeNext();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [next, panel]);

	return (
		<div className="work-page" data-panel={panel || undefined}>
			<header className="work-header">
				<div>
					{panel ? (
						<div className="work-panel-head">
							<h2 className="work-panel-title">
								<ListTodo size={17} aria-hidden="true" /> {t("Моя работа")}
							</h2>
							{onClose && (
								<IconButton label={t("Скрыть «Мою работу»")} onClick={onClose}>
									<X size={16} aria-hidden="true" />
								</IconButton>
							)}
						</div>
					) : (
						<>
							<h1 className="page-title">
								<ListTodo size={20} aria-hidden="true" /> {t("Моя работа")}
							</h1>
							<p className="ticket-muted">
								{t(
									"Чаты, письма и тикеты в одном списке: сначала то, где ход за нами и ждут дольше.",
								)}
							</p>
						</>
					)}
				</div>
				<div className="work-header-actions">
					{shift.ready &&
						(shift.me === "offline" ? (
							<StartShift
								chats={shift.chats}
								canChats={hasChats}
								userId={userId}
							/>
						) : (
							<>
								<StatusPicker
									value={shift.me}
									chats={shift.chats}
									canChats={hasChats}
									userId={userId}
								/>
								<ChannelSwitches
									online={shift.me === "online"}
									chats={shift.chats}
									mail={shift.mail}
									canChats={hasChats}
									canMail={canMail && canTickets}
									userId={userId}
								/>
								<Button onClick={() => setHanding(true)}>
									<LogOut size={15} aria-hidden="true" />
									{t("Сдать смену")}
								</Button>
							</>
						))}
					<Button
						variant="primary"
						disabled={!next || take.isPending}
						onClick={takeNext}
						title={t("Alt+N")}
					>
						<Hand size={15} aria-hidden="true" />
						{next
							? t("Взять следующий · {count}", { count: free.length })
							: t("Свободных нет")}
					</Button>
				</div>
			</header>
			{shift.ready && (
				<HandoverBanner handovers={shift.handovers} onOpen={open} />
			)}
			{shift.ready && (
				<AwayNotice
					status={shift.me}
					chats={hasChats && shift.chats}
					mail={canMail && canTickets && shift.mail}
					hasChannels={hasChats || (canMail && canTickets)}
				/>
			)}
			<div className="work-counts" role="group" aria-label={t("Сводка")}>
				{canChats && (
					<span>
						{kindIcon.chat} {t("Чаты")} <strong>{counts.chat}</strong>
					</span>
				)}
				{canMail && canTickets && (
					<span>
						{kindIcon.mail} {t("Письма")} <strong>{counts.mail}</strong>
					</span>
				)}
				{canTickets && (
					<span>
						{kindIcon.ticket} {t("Тикеты")} <strong>{counts.ticket}</strong>
					</span>
				)}
				<span>
					<Clock size={15} aria-hidden="true" /> {t("Ждут ответа")}{" "}
					<strong>{mine.filter((item) => item.ours).length}</strong>
				</span>
			</div>
			<WorkList
				title={t("Мои")}
				items={mine}
				now={now}
				loading={loading}
				empty={t("Сейчас на вас ничего не висит.")}
				onOpen={open}
			/>
			<WorkList
				title={t("Свободные в очереди")}
				items={free}
				now={now}
				loading={false}
				empty={t("Очередь пуста.")}
				onOpen={open}
				onTake={(item) => take.mutate(item)}
				taking={take.isPending}
			/>
			{shift.ready && (
				<TeamStrip
					people={shift.people}
					manager={shift.manager}
					userId={userId}
				/>
			)}
			{userId && (
				<Suspense fallback={null}>
					<QualityReviews days={7} agent={userId} own />
				</Suspense>
			)}
			{handing && (
				<HandoverDialog
					items={mine}
					canChats={hasChats}
					onClose={() => setHanding(false)}
				/>
			)}
		</div>
	);
}

/** What comes to the person now, when it is not everything: off shift, away or channels off. */
function AwayNotice({
	status,
	chats,
	mail,
	hasChannels,
}: {
	status: WorkStatus;
	chats: boolean;
	mail: boolean;
	hasChannels: boolean;
}) {
	let text = "";
	if (status === "offline")
		text = t(
			"Вы не на смене: новые чаты и письма к вам не приходят. Нажмите «Начать смену», когда начнёте работать. Взять тикет или письмо вручную можно и так.",
		);
	else if (status !== "online")
		text = t(
			"Вы на паузе: новые чаты и письма к вам не приходят. Верните статус «На линии», когда продолжите.",
		);
	else if (hasChannels && !chats && !mail)
		text = t(
			"Вы на линии, но «Чаты» и «Почта» выключены: новое к вам не приходит.",
		);
	if (!text) return null;
	return (
		<p className="work-away" role="status">
			{text}
		</p>
	);
}

function WorkList({
	title,
	items,
	now,
	loading,
	empty,
	onOpen,
	onTake,
	taking,
}: {
	title: string;
	items: WorkItem[];
	now: number;
	loading: boolean;
	empty: string;
	onOpen: (item: WorkItem) => void;
	onTake?: (item: WorkItem) => void;
	taking?: boolean;
}) {
	return (
		<section className="work-section" aria-label={title}>
			<h2>
				{title} <span className="ticket-muted">{items.length}</span>
			</h2>
			{items.length === 0 ? (
				loading ? (
					<p className="ticket-muted">{t("Загрузка…")}</p>
				) : (
					<EmptyState
						icon={<Inbox size={22} aria-hidden="true" />}
						title={empty}
					/>
				)
			) : (
				<ul className="work-list">
					{items.map((item) => {
						const late = item.due !== null && item.due < now;
						return (
							<li key={item.key} data-ours={item.ours || undefined}>
								<button
									type="button"
									className="work-row"
									onClick={() => onOpen(item)}
								>
									<span className="work-kind" data-kind={item.kind}>
										{kindIcon[item.kind]}
										<span className="sr-only">{t(kindLabel[item.kind])}</span>
									</span>
									<span className="work-main">
										<strong>{item.who}</strong>
										<span className="ticket-muted">{item.title}</span>
									</span>
									<span className="work-state">
										{item.ours ? t("Ход за нами") : t("Ждём игрока")}
									</span>
									<span className="work-wait" data-late={late || undefined}>
										<Clock size={13} aria-hidden="true" />
										{waited(item.since, now)}
									</span>
								</button>
								{onTake && (
									<Button
										size="small"
										disabled={taking}
										onClick={() => onTake(item)}
									>
										{t("Взять")}
									</Button>
								)}
							</li>
						);
					})}
				</ul>
			)}
		</section>
	);
}

/**
 * The counter on the "My work" button beside the chats: letters and tickets where the
 * player waits for us; red once a response target has run out.
 */
export function WorkCount() {
	const { mine } = useWorkItems({ withChats: false });
	const now = useNow();
	const waiting = mine.filter((item) => item.ours);
	if (!waiting.length) return null;
	const late = waiting.some((item) => item.due !== null && item.due < now);
	return (
		<span
			className="work-count"
			data-late={late || undefined}
			title={
				late
					? t("Есть просроченные письма или тикеты")
					: t("Письма и тикеты ждут ответа")
			}
		>
			{waiting.length}
		</span>
	);
}
