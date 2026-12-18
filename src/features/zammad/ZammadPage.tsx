import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMatch, useNavigate, useRouterState } from "@tanstack/react-router";
import {
	AlarmClock,
	ArrowDown,
	ChevronDown,
	Clock,
	Columns3,
	Globe,
	Hand,
	List,
	Mail,
	MessageCircle,
	Phone,
	Plus,
	RotateCcw,
	Search,
	Send,
	Settings2,
	Ticket,
	UserRound,
	Users,
} from "lucide-react";
import {
	type CSSProperties,
	type DragEvent,
	lazy,
	type ReactNode,
	Suspense,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { Button, EmptyState, Field, LoadingState } from "@/components/ui";
import {
	CaseTagPicker,
	type CaseTag,
	TagChip,
	tagKey,
} from "@/features/mail-cases/CaseTagPicker";
import { mailService } from "@/services/mail.service";
import { showErrorToast } from "@/shared/errors/error-toasts";
import { useAuthStore } from "@/store/auth.store";
import { zammadService } from "@/services/zammad.service";
import { useToast } from "@/shared/hooks/useToast";
import { localeTag, t, tv } from "@/shared/i18n";
import { initials } from "@/shared/lib/avatar";
import { BaseModal } from "@/shared/modals/BaseModal";
import {
	TranslatedBlock,
	TranslatedText,
	useContentTranslation,
} from "@/shared/translation/content-translation";
import { MailBulkBar } from "./MailBulkBar";
import {
	isMailTicketId,
	type MailTicket,
	MailTicketZoom,
	mailCaseLabels,
	mailTicketId,
	useMailTickets,
	useMoveMailTicket,
} from "./MailTickets";
import {
	TicketDetails,
	TicketFrame,
	TicketNextStep,
	TicketWorkspaceNav,
} from "./TicketWorkspace";
import {
	TicketDraftProvider,
	useHasTicketDraft,
	useTicketDraftValue,
	useTicketSendLock,
} from "./ticket-drafts";
import { SourceNoteCard } from "./SourceNoteCard";
import { parseSourceNote } from "./source-note";
import {
	describe,
	isServiceTag,
	MacroPicker,
	QuickRequests,
	viaNames,
} from "./TicketExtras";
import {
	ArticleFiles,
	hasNews,
	MentionTextarea,
	markSeen,
	PlayerPanel,
	ResolvedBanner,
	TicketActions,
	ticketSummary,
	useSeen,
	useWorkTabs,
	WorkTabs,
} from "./TicketWork";
import {
	fullTime,
	shortTime,
	ticketStateLabel,
	ticketWaiting,
} from "./ticket-format";
import { ticketHandoff, zammadNextStep } from "./ticket-next-step";
import { groupThread, useNewTicketMessages } from "./ticket-thread";
import { boardTeamMatches, ticketQueue } from "./ticket-queue";
import {
	closedLately,
	type Overview,
	overviews,
	type ZammadChannel,
	type ZammadPriority,
	type ZammadState,
	type ZammadTicket,
	zammadPriorities,
} from "./zammad-mock";
import {
	useZammad,
	useZammadTicket,
	ZammadSourceProvider,
} from "./zammad-source";
import "../tickets/tickets.css";
import "./zammad.css";
import { useLiveInterval } from "@/features/live/work-live";

const MailAutomation = lazy(() =>
	import("./MailAutomation").then((module) => ({
		default: module.MailAutomation,
	})),
);
const WriteToPlayer = lazy(() =>
	import("@/features/mail-cases/WriteToPlayer").then((module) => ({
		default: module.WriteToPlayer,
	})),
);

/** The letter a ticket was made from, to answer the player in the same thread. */
export function mailSource(ticket: Pick<ZammadTicket, "source" | "title">) {
	if (ticket.source?.kind !== "mail") return null;
	const url = new URL(ticket.source.path, "https://supportos.invalid");
	const boxId = url.searchParams.get("mailboxId");
	const threadId = url.searchParams.get("threadId");
	if (!boxId || !threadId) return null;
	return {
		boxId,
		threadId,
		subject: /^re:/i.test(ticket.title) ? ticket.title : `Re: ${ticket.title}`,
	};
}

const relative = new Intl.RelativeTimeFormat(localeTag(), { numeric: "auto" });
export function ago(at: string, now = Date.now()) {
	const minutes = Math.round((Date.parse(at) - now) / 60_000);
	if (Math.abs(minutes) < 1) return t("только что");
	if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
	const hours = Math.round(minutes / 60);
	if (Math.abs(hours) < 24) return relative.format(hours, "hour");
	return relative.format(Math.round(hours / 24), "day");
}

function useNow() {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, []);
	return now;
}

const channelIcons: Record<ZammadChannel, typeof Mail> = {
	email: Mail,
	chat: MessageCircle,
	phone: Phone,
	web: Globe,
	telegram: Send,
};
const channelNames: Record<ZammadChannel, string> = {
	email: "Email",
	chat: t("Чат"),
	phone: t("Телефон"),
	web: t("Веб-форма"),
	telegram: "Telegram",
};
const closedTypes = new Set(["closed", "merged", "removed"]);
const isClosed = (ticket: ZammadTicket) =>
	closedTypes.has(ticket.stateType ?? ticket.state);
const channelIcon = (channel: string) =>
	channelIcons[channel as ZammadChannel] ?? Mail;
const channelName = (channel: string) =>
	channelNames[channel as ZammadChannel] ?? channel;
const messageCount = (ticket: ZammadTicket) =>
	ticket.articles.length || ticket.articleCount || 0;
/** A group is shown under its SupportOS team's name, like everywhere else in SupportOS. */
function useGroupLabel() {
	const { groupLabels } = useZammad();
	return (group: string) => tv(groupLabels[group] ?? group);
}

function useStateOf() {
	const { states } = useZammad();
	return (id: ZammadState) =>
		states.find((state) => state.id === id) ?? {
			id,
			name: id,
			color: "#94a3b8",
		};
}

export function ZammadMark({ size = 16 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 16 16"
			aria-hidden="true"
			className="zammad-mark"
		>
			<path d="M3 3h10L3 13h10" />
		</svg>
	);
}

function short(ms: number) {
	const minutes = Math.max(1, Math.round(Math.abs(ms) / 60_000));
	if (minutes < 60) return t("{count} мин", { count: minutes });
	const hours = Math.round(minutes / 60);
	if (hours < 24) return t("{count} ч", { count: hours });
	return t("{count} д", { count: Math.round(hours / 24) });
}

/** A summary chip that is also the field's editor. */
function ChipSelect({
	label,
	icon,
	value,
	valueLabel,
	onChange,
	children,
	className = "",
	style,
	...data
}: {
	label: string;
	icon?: ReactNode;
	value: string;
	valueLabel: string;
	onChange: (value: string) => void;
	children: ReactNode;
	className?: string;
	style?: CSSProperties;
	"data-priority"?: number;
	"data-empty"?: boolean;
}) {
	return (
		<span
			className={`zammad-summary-chip zammad-chip-select ${className}`}
			style={style}
			{...data}
		>
			{icon}
			<span className="zammad-summary-value" aria-hidden="true">
				{valueLabel}
			</span>
			<select
				aria-label={label}
				title={valueLabel}
				value={value}
				onChange={(event) => onChange(event.target.value)}
			>
				{children}
			</select>
			<ChevronDown size={12} aria-hidden="true" />
		</span>
	);
}

function Sla({
	ticket,
	now,
	compact = false,
	showWaitingParty = false,
}: {
	ticket: ZammadTicket;
	now: number;
	compact?: boolean;
	showWaitingParty?: boolean;
}) {
	if (isClosed(ticket)) return null;
	let tone = "calm";
	let text: string;
	let full: string;
	const waiting = ticketWaiting(ticket);
	const mail = (ticket as Partial<MailTicket>).mail;
	if (mail?.status === "pending") {
		// Here the mail workflow explicitly tracks who owes the reply.
		if (!showWaitingParty) return null;
		text = full = t("Ждём игрока");
	} else if (waiting) {
		const label =
			waiting.kind === "close" ? t("Автозакрытие") : t("Напоминание");
		if (waiting.due) {
			full = t("{action}: {when}", {
				action: label,
				when: fullTime(waiting.due),
			});
			text = t("{action}: {when}", {
				action: label,
				when: shortTime(waiting.due, now),
			});
		} else {
			text = full = t("{action}: срок не задан", { action: label });
		}
	} else if (ticket.escalationAt) {
		const left = Date.parse(ticket.escalationAt) - now;
		tone = left <= 0 ? "late" : "soon";
		full =
			left <= 0
				? t("эскалация {when}", { when: ago(ticket.escalationAt, now) })
				: t("SLA {when}", { when: ago(ticket.escalationAt, now) });
		text =
			left <= 0
				? t("SLA −{time}", { time: short(left) })
				: t("SLA · {time}", { time: short(left) });
	} else return null;
	return (
		<span className="zammad-sla" data-tone={tone} title={full}>
			<AlarmClock size={12} aria-hidden="true" />
			{compact ? text : full}
		</span>
	);
}

function Avatar({ name }: { name: string | null }) {
	return (
		<span
			className="zammad-avatar"
			data-empty={!name}
			title={name ?? t("Не назначен")}
		>
			{name ? initials(name) : <UserRound size={12} aria-hidden="true" />}
		</span>
	);
}

function TicketTagPreview({ tags }: { tags: string[] }) {
	const visible = [
		...new Map(
			tags
				.filter((name) => !isServiceTag(tagKey(name)))
				.map((name) => [tagKey(name), name]),
		).values(),
	];
	if (!visible.length) return null;
	return (
		<span className="ticket-tag-preview">
			{visible.slice(0, 2).map((name) => (
				<TagChip key={name} tag={{ id: name, name }} />
			))}
			{visible.length > 2 && (
				<span title={visible.slice(2).join(", ")}>+{visible.length - 2}</span>
			)}
		</span>
	);
}

function TicketCard({
	ticket,
	now,
	onOpen,
}: {
	ticket: ZammadTicket;
	now: number;
	onOpen: () => void;
}) {
	const news = hasNews(ticket, useSeen());
	const groupLabel = useGroupLabel();
	const Channel = channelIcon(ticket.channel);
	const { mail, related = [], team } = ticket as Partial<MailTicket>;
	return (
		<button
			type="button"
			className="zammad-card"
			draggable
			data-priority={ticket.priority}
			data-kind={mail ? "mail" : undefined}
			data-new={mail?.status === "new" || undefined}
			onDragStart={(event) => {
				event.dataTransfer.setData("text/zammad-ticket", ticket.id);
				event.dataTransfer.effectAllowed = "move";
			}}
			onClick={onOpen}
		>
			<span className="zammad-card-top">
				{mail ? (
					<span className="zammad-mail-mark">
						<Mail size={12} aria-hidden="true" />
						{mail.status === "new" ? mailCaseLabels.new : t("Письмо")} #
						{ticket.number}
						{related.length > 0 && (
							<span
								className="zammad-mail-more"
								title={t("Ещё писем от игрока: {count}", {
									count: related.length,
								})}
							>
								+{related.length}
							</span>
						)}
					</span>
				) : (
					<>
						<span className="zammad-number">#{ticket.number}</span>
						<Channel size={13} aria-label={channelName(ticket.channel)} />
					</>
				)}
				<span className="zammad-group" title={mail?.address}>
					{mail ? (team ?? mail.address) : groupLabel(ticket.group)}
				</span>
			</span>
			<span className="zammad-card-title">
				{news && (
					<span
						className="zammad-news"
						title={t("Есть новое с прошлого просмотра")}
					>
						<span className="sr-only">{t("Новое")}</span>
					</span>
				)}
				<TranslatedText text={ticket.title} />
			</span>
			<span className="zammad-card-customer">
				{ticket.customer.name}
				{ticket.priority === 3 && (
					<span className="zammad-priority">{t("Высокий")}</span>
				)}
			</span>
			<TicketTagPreview tags={ticket.tags} />
			<span className="zammad-card-bottom">
				<Sla ticket={ticket} now={now} compact showWaitingParty />
				<span className="zammad-card-spacer" />
				<span
					className="zammad-messages"
					title={t("Сообщений: {count}", { count: messageCount(ticket) })}
				>
					<MessageCircle size={12} aria-hidden="true" />
					{messageCount(ticket)}
				</span>
				<Avatar name={ticket.owner} />
			</span>
		</button>
	);
}

function Board({
	tickets,
	now,
	onOpen,
	onMakeTicket,
}: {
	tickets: ZammadTicket[];
	now: number;
	onOpen: (id: string) => void;
	/** A letter dropped on the full tickets' column becomes one. */
	onMakeTicket?: (id: string) => void;
}) {
	const source = useZammad();
	const moveMail = useMoveMailTicket();
	const [over, setOver] = useState<ZammadState>();
	const drop = (state: { id: string; type?: string }) => (event: DragEvent) => {
		event.preventDefault();
		setOver(undefined);
		const id = event.dataTransfer.getData("text/zammad-ticket");
		const ticket = tickets.find((item) => item.id === id);
		const mail = (ticket as Partial<MailTicket> | undefined)?.mail;
		if (!ticket || ticket.state === state.id) return;
		if (mail) {
			if (!moveMail(mail, state.type ?? state.id)) onMakeTicket?.(ticket.id);
		} else source.update(id, { state: state.id });
	};
	return (
		<div className="zammad-board">
			{source.states.map((state) => {
				const column = tickets.filter((ticket) => ticket.state === state.id);
				return (
					<section
						key={state.id}
						className="zammad-column"
						aria-label={ticketStateLabel(state)}
						data-over={over === state.id}
						style={{ "--zammad-state": state.color } as React.CSSProperties}
						onDragOver={(event) => {
							event.preventDefault();
							setOver(state.id);
						}}
						onDragLeave={() => setOver(undefined)}
						onDrop={drop(state)}
					>
						<header>
							<span className="zammad-dot" aria-hidden="true" />
							{ticketStateLabel(state)}
							<span className="zammad-count">{column.length}</span>
						</header>
						<div className="zammad-column-body">
							{column.length === 0 ? (
								<p className="zammad-column-empty">
									{t("Перетащите тикет сюда")}
								</p>
							) : (
								column.map((ticket) => (
									<TicketCard
										key={ticket.id}
										ticket={ticket}
										now={now}
										onOpen={() => onOpen(ticket.id)}
									/>
								))
							)}
						</div>
					</section>
				);
			})}
		</div>
	);
}

function Table({
	tickets,
	now,
	onOpen,
	selected,
	onSelect,
}: {
	tickets: ZammadTicket[];
	now: number;
	onOpen: (id: string) => void;
	/** Letters picked for a bulk action; checkboxes show only when given. */
	selected?: Set<string>;
	onSelect?: (ids: string[], picked: boolean) => void;
}) {
	const seenMap = useSeen();
	const groupLabel = useGroupLabel();
	const stateOf = useStateOf();
	const letters = tickets.filter(
		(ticket) => (ticket as Partial<MailTicket>).mail,
	);
	const all =
		letters.length > 0 && letters.every((ticket) => selected?.has(ticket.id));
	return (
		<div className="zammad-table-wrap">
			<table className="zammad-table">
				<thead>
					<tr>
						{onSelect && (
							<th className="zammad-pick">
								{letters.length > 0 && (
									<input
										type="checkbox"
										aria-label={t("Выбрать все письма")}
										checked={all}
										onChange={() =>
											onSelect(
												letters.map((ticket) => ticket.id),
												!all,
											)
										}
									/>
								)}
							</th>
						)}
						<th>#</th>
						<th>{t("Тема")}</th>
						<th>{t("Клиент")}</th>
						<th>{t("Группа")}</th>
						<th>{t("Статус")}</th>
						<th>{t("Срок / SLA")}</th>
						<th>{t("Владелец")}</th>
						<th>{t("Обновлён")}</th>
					</tr>
				</thead>
				<tbody>
					{tickets.map((ticket) => {
						const state = stateOf(ticket.state);
						const { mail, team } = ticket as Partial<MailTicket>;
						return (
							<tr
								key={ticket.id}
								data-priority={ticket.priority}
								data-kind={mail ? "mail" : undefined}
								onClick={(event) => {
									// Ticking a letter for a bulk action does not open it.
									if ((event.target as HTMLElement).closest(".zammad-pick"))
										return;
									onOpen(ticket.id);
								}}
							>
								{onSelect && (
									<td className="zammad-pick">
										{mail && (
											<input
												type="checkbox"
												aria-label={t("Выбрать письмо #{number}", {
													number: ticket.number,
												})}
												checked={selected?.has(ticket.id) ?? false}
												onChange={(event) =>
													onSelect([ticket.id], event.target.checked)
												}
											/>
										)}
									</td>
								)}
								<td className="zammad-number">
									{mail && (
										<Mail
											size={12}
											className="zammad-mail-icon"
											aria-label={t("Письмо")}
										/>
									)}
									{ticket.number}
								</td>
								<td>
									<button
										type="button"
										className="zammad-row-title"
										onClick={(event) => {
											event.stopPropagation();
											onOpen(ticket.id);
										}}
									>
										{hasNews(ticket, seenMap) && (
											<span
												className="zammad-news"
												title={t("Есть новое с прошлого просмотра")}
											>
												<span className="sr-only">{t("Новое")}</span>
											</span>
										)}
										<TranslatedText text={ticket.title} />
									</button>
									<TicketTagPreview tags={ticket.tags} />
								</td>
								<td>{ticket.customer.name}</td>
								<td>
									{mail ? (team ?? mail.address) : groupLabel(ticket.group)}
								</td>
								<td>
									<span
										className="zammad-state"
										style={
											{ "--zammad-state": state.color } as React.CSSProperties
										}
									>
										<span className="zammad-dot" aria-hidden="true" />
										{mail
											? mailCaseLabels[mail.status]
											: ticketStateLabel(state)}
									</span>
								</td>
								<td>
									<Sla ticket={ticket} now={now} compact />
								</td>
								<td>{ticket.owner ?? "—"}</td>
								<td>
									<span className="ticket-muted">
										{ago(ticket.updatedAt, now)}
									</span>
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}

/** The group's agents, plus the current owner so the field still shows who has the ticket. */
function owners(agents: string[], owner: string | null) {
	return owner && !agents.includes(owner) ? [owner, ...agents] : agents;
}

function TicketZoom({
	ticket,
	now,
	onClose,
	onOpen,
	onResolved,
	letters = [],
	tagOptions,
	inline,
	tabs,
}: {
	ticket: ZammadTicket;
	now: number;
	tagOptions: CaseTag[];
	onClose: () => void;
	/** Opens another ticket or letter of the player. */
	onOpen?: (id: string) => void;
	/** The ticket was solved: go on to the next one. */
	onResolved?: () => void;
	/** The player's letters, to open from the side panel. */
	letters?: { id: string; title: string; number?: string }[];
	/** Tickets in work, to switch between them without closing. */
	tabs?: ReactNode;
	inline?: boolean;
}) {
	const source = useZammad();
	const navigate = useNavigate();
	const groupLabel = useGroupLabel();
	// A ticket made from a SupportOS letter or chat is an escalation: Zammad has no way to
	// reach that customer, so the answer goes from the support mailbox or chat instead.
	const answerElsewhere =
		Boolean(ticket.source) || (ticket.channel as string) === "note";
	// Tickets are the teams' internal chat: every message stays inside Zammad.
	const internal = true;
	const audienceId = useId();
	const [body, setBody] = useTicketDraftValue<string>(
		inline ? `${ticket.id}|note` : undefined,
		"",
		Boolean,
	);
	const [next, setNext] = useTicketDraftValue<ZammadState | "">(
		inline ? `${ticket.id}|status` : undefined,
		"",
		Boolean,
	);
	const sendLock = useTicketSendLock(inline ? ticket.id : undefined);
	const sending = sendLock.pending;
	const [writing, setWriting] = useState(false);
	const [answer, setAnswer] = useState("");
	const letter = mailSource(ticket);
	const update = (change: Parameters<typeof source.update>[1]) =>
		source.update(ticket.id, change);
	const visibleTags = ticket.tags.filter((name) => !isServiceTag(tagKey(name)));
	const tagOptionsByKey = new Map(
		tagOptions.map((tag) => [tagKey(tag.name), tag]),
	);
	for (const name of visibleTags) {
		const key = tagKey(name);
		const known = tagOptionsByKey.get(key);
		tagOptionsByKey.set(key, { id: key, name, color: known?.color });
	}
	const shownTitle = useContentTranslation(ticket.title).text;
	const stateOf = useStateOf();
	const state = stateOf(ticket.state);
	// What is new since the agent last opened the ticket, kept as it was on opening.
	const seenMap = useSeen();
	const [seenAt] = useState(() => seenMap[ticket.id] ?? null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: every new message is seen while the ticket is open
	useEffect(() => {
		if (!inline) markSeen(ticket.id);
	}, [ticket.id, ticket.updatedAt, ticket.articles.length, inline]);
	const firstNew = seenAt
		? ticket.articles.find(
				(article) =>
					Date.parse(article.at) > Date.parse(seenAt) &&
					article.from !== source.me,
			)?.id
		: undefined;
	// A long conversation opens on what is new, or on the latest message.
	const articlesRef = useRef<HTMLOListElement>(null);
	const historyViewport = useRef<HTMLElement>(null);
	const markThreadRead = useCallback(() => markSeen(ticket.id), [ticket.id]);
	const arrivals = useNewTicketMessages({
		enabled: inline,
		viewport: historyViewport,
		articles: ticket.articles,
		firstNew,
		agent: source.me,
		onRead: markThreadRead,
		ticketId: ticket.id,
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: only when another ticket opens
	useEffect(() => {
		// The drawer and its messages settle over the first moments, so it tries a few times.
		let done = false;
		const attempt = () => {
			const list = articlesRef.current;
			const scroller = list?.closest(".modal-body");
			if (done || !list || !scroller) return;
			if (scroller.scrollTop > 0) {
				done = true;
				return;
			}
			if (scroller.scrollHeight <= scroller.clientHeight) return;
			const target =
				list.querySelector<HTMLElement>("[data-new]") ??
				list.querySelector<HTMLElement>(":scope > li:last-child");
			if (target) {
				const targetRect = target.getBoundingClientRect();
				const scrollRect = scroller.getBoundingClientRect();
				scroller.scrollTop +=
					targetRect.top -
					scrollRect.top -
					Math.max(0, (scroller.clientHeight - targetRect.height) / 2);
			}
			done = true;
		};
		const timers = [0, 150, 400].map((delay) => setTimeout(attempt, delay));
		return () => {
			for (const timer of timers) clearTimeout(timer);
		};
	}, [ticket.id]);
	const requestNote = useMemo(() => {
		for (const article of ticket.articles) {
			const parsed = article.internal ? parseSourceNote(article.body) : null;
			if (parsed?.fields.length) return parsed;
		}
		return null;
	}, [ticket.articles]);
	// Changes (team, owner, status) sit in the conversation between the messages.
	const historyEvery = useLiveInterval(30_000);
	const history = useQuery({
		queryKey: ["zammad", "history", ticket.id],
		queryFn: ({ signal }) =>
			zammadService.history(ticket.id, signal).then((result) => result.history),
		enabled: source.live,
		refetchInterval: historyEvery,
	});
	const timeline = useMemo(
		() => groupThread(ticket.articles, history.data ?? []),
		[ticket.articles, history.data],
	);
	const summary = ticketSummary(ticket);
	const closed = isClosed(ticket);
	const chatId =
		ticket.source?.kind === "chat"
			? Number(
					new URL(
						ticket.source.path,
						"https://supportos.invalid",
					).searchParams.get("chatId"),
				)
			: null;
	const answerPlayer = () => {
		const text = summary ?? "";
		if (chatId) {
			void navigate({
				to: "/inbox",
				state: (previous) => ({
					...previous,
					workspaceSearch: { chatId, ...(text ? { draft: text } : {}) },
				}),
			});
			return;
		}
		setAnswer(text);
		setWriting(true);
	};
	const send = async () => {
		if (!body.trim() || sending || !sendLock.begin()) return;
		try {
			await source.addArticle(
				ticket.id,
				body.trim(),
				internal,
				next || undefined,
			);
			setBody("");
			setNext("");
		} catch {
			// The error toast already says what went wrong; the text stays.
		} finally {
			sendLock.end();
		}
	};
	const { showToast } = useToast();
	const validRecipient = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
		ticket.customer.email,
	);
	const linkedChat = Boolean(
		chatId && Number.isSafeInteger(chatId) && chatId > 0,
	);
	const replyInContext = () => {
		if (linkedChat && chatId) {
			void navigate({
				to: "/inbox",
				state: (previous) => ({ ...previous, workspaceSearch: { chatId } }),
			});
		} else if (validRecipient) {
			setAnswer("");
			setWriting(true);
		} else {
			const editor =
				historyViewport.current?.parentElement?.querySelector<HTMLTextAreaElement>(
					".zammad-composer textarea",
				);
			editor?.focus({ preventScroll: true });
		}
	};
	const stateType = ticket.stateType ?? ticket.state;
	const openState = source.states.find(
		(item) => item.type === "open" || item.id === "open",
	)?.id;
	const reminderState = source.states.find(
		(item) =>
			item.type === "pending reminder" || item.id === "pending reminder",
	)?.id;
	const canTakeHere = Boolean(
		source.me &&
			!ticket.owner &&
			["new", "open"].includes(stateType) &&
			(!source.groupAgents?.[ticket.group] ||
				source.groupAgents[ticket.group].includes(source.me)),
	);
	const nextStep = zammadNextStep(ticket, now);
	const noteValue = (...names: string[]) =>
		requestNote?.fields.find(([label]) => names.includes(label))?.[1];
	const handoff = ticketHandoff({
		number: ticket.number,
		title: ticket.title,
		project: ticket.player?.project ?? noteValue("Проект", "Project"),
		player:
			noteValue("ID игрока", "ID клиента", "Player ID", "Логин", "Login") ??
			ticket.player?.login,
		reason: noteValue("Причина", "Reason"),
		status: ticketStateLabel(state),
	});
	return (
		<TicketFrame
			title={`#${ticket.number} · ${shownTitle}`}
			onClose={onClose}
			inline={inline}
			dockedReply
			copy={inline ? { number: ticket.number, summary: handoff } : undefined}
		>
			{tabs}
			<div className="zammad-zoom-grid">
				<div className="zammad-conversation">
					<section
						className="zammad-ticket-history"
						data-scrollable={inline || undefined}
						ref={historyViewport}
						onScroll={arrivals.onScroll}
						tabIndex={inline ? 0 : undefined}
						aria-label={t("История тикета")}
					>
						<div
							className="zammad-summary zammad-summary--stable"
							role="group"
							aria-label={t("Коротко о тикете")}
						>
							{/* The ticket's fields are edited right here, so nothing repeats in the side panel. */}
							<div className="zammad-summary-fields">
								<ChipSelect
									label={t("Статус")}
									className="zammad-summary-state"
									style={{ "--zammad-state": state.color } as CSSProperties}
									icon={<i aria-hidden="true" />}
									value={ticket.state}
									valueLabel={ticketStateLabel(state)}
									onChange={(value) => update({ state: value })}
								>
									{source.states.map((item) => (
										<option key={item.id} value={item.id}>
											{ticketStateLabel(item)}
										</option>
									))}
								</ChipSelect>
								<ChipSelect
									label={t("Приоритет")}
									data-priority={ticket.priority}
									value={String(ticket.priority)}
									valueLabel={tv(zammadPriorities[ticket.priority])}
									onChange={(value) => update({ priority: Number(value) })}
								>
									{Object.entries(zammadPriorities).map(([id, name]) => (
										<option key={id} value={id}>
											{tv(name)}
										</option>
									))}
								</ChipSelect>
								<span className="zammad-summary-chip">
									<Users size={12} aria-hidden="true" />
									<span
										className="zammad-summary-value"
										title={groupLabel(ticket.group)}
									>
										{groupLabel(ticket.group)}
									</span>
								</span>
								<ChipSelect
									label={t("Владелец")}
									data-empty={!ticket.owner}
									icon={<UserRound size={12} aria-hidden="true" />}
									value={ticket.owner ?? ""}
									valueLabel={ticket.owner ?? t("Не назначен")}
									onChange={(value) => update({ owner: value || null })}
								>
									<option value="">{t("Не назначен")}</option>
									{owners(
										source.groupAgents?.[ticket.group] ?? source.agents,
										ticket.owner,
									).map((agent) => (
										<option key={agent}>{agent}</option>
									))}
								</ChipSelect>
							</div>
							<div className="zammad-summary-meta">
								<span
									className="zammad-summary-chip"
									data-quiet="true"
									title={fullTime(ticket.createdAt)}
								>
									<Clock size={12} aria-hidden="true" />
									<span className="zammad-summary-value">
										{t("создан {when}", { when: ago(ticket.createdAt, now) })}
									</span>
								</span>
								{!inline && <Sla ticket={ticket} now={now} compact />}
							</div>
						</div>
						<TicketActions
							ticket={ticket}
							me={source.me}
							groups={source.groups}
							groupLabel={groupLabel}
							workspace={inline}
							onTake={
								canTakeHere && source.me
									? async () => {
											await source.take(
												ticket.id,
												source.me as string,
												stateType === "new" ? openState : undefined,
											);
											showToast(t("Обращение назначено на вас."), {
												variant: "success",
											});
										}
									: undefined
							}
							reminderState={reminderState}
							openState={openState}
							primaryReply={
								inline && !closed ? (
									<button
										className="zammad-action"
										data-primary={
											(ticket.owner === source.me && Boolean(source.me)) ||
											undefined
										}
										type="button"
										onClick={replyInContext}
									>
										{linkedChat ? (
											<MessageCircle size={14} aria-hidden="true" />
										) : validRecipient ? (
											<Mail size={14} aria-hidden="true" />
										) : (
											<Users size={14} aria-hidden="true" />
										)}
										{t(
											linkedChat
												? "Ответить игроку · Чат"
												: validRecipient
													? "Ответить игроку · Почта"
													: "Написать команде",
										)}
									</button>
								) : undefined
							}
							onUpdate={update}
							onResolve={async (result) => {
								await source.resolve(ticket.id, result);
								onResolved?.();
							}}
						>
							{/* The player is answered by letter straight from the ticket, from one of our mailboxes. */}
							{(!inline || (linkedChat && validRecipient)) && (
								<button
									type="button"
									className="zammad-action"
									onClick={() => {
										setAnswer("");
										setWriting(true);
									}}
								>
									<Mail size={14} aria-hidden="true" />{" "}
									{t(inline ? "Ответить игроку · Почта" : "Написать игроку")}
								</button>
							)}
							{!inline && answerElsewhere && ticket.source?.kind === "chat" && (
								<button
									type="button"
									className="zammad-action"
									onClick={() => {
										if (ticket.source)
											void navigate({ href: ticket.source.path });
									}}
								>
									<MessageCircle size={14} aria-hidden="true" />{" "}
									{t("Ответить клиенту в чате")}
								</button>
							)}
						</TicketActions>
						{inline && <TicketNextStep step={nextStep} />}
						{closed && (summary !== null || ticket.source) && (
							<ResolvedBanner
								summary={summary ?? ""}
								answerLabel={
									chatId ? t("Ответить игроку в чате") : t("Ответить игроку")
								}
								onAnswer={answerPlayer}
							/>
						)}
						{inline && !timeline.length && !ticket.articleCount && (
							<p className="zammad-history-empty">
								{t("В этом тикете пока нет сообщений.")}
							</p>
						)}
						<ol className="zammad-articles" ref={articlesRef}>
							{timeline.map((row) => {
								if (row.kind === "changes")
									return (
										<li key={row.key} className="zammad-thread-changes">
											<details>
												<summary>
													<ChevronDown size={12} aria-hidden="true" />
													{t("Служебные изменения: {count}", {
														count: row.events.length,
													})}
												</summary>
												<ul aria-label={t("Служебные изменения")}>
													{row.events.map((event) => (
														<li key={event.key} data-kind="event">
															<span>
																<strong>{event.actor ?? t("Система")}</strong>{" "}
																{event.via &&
																	`${t(viaNames[event.via.kind])} «${event.via.name}» · `}
																{event.changes
																	.filter(
																		(change) => change.field !== "created",
																	)
																	.map((change) => describe(change, groupLabel))
																	.join("; ")}
															</span>
															<time
																dateTime={event.at}
																title={fullTime(event.at)}
															>
																{ago(event.at, now)}
															</time>
														</li>
													))}
												</ul>
											</details>
										</li>
									);
								const { article } = row;
								// Messages are internal by default, so only other channels are named.
								const external = article.type !== "note" && !article.internal;
								const Channel = channelIcon(article.type);
								const note = article.internal
									? parseSourceNote(article.body)
									: null;
								if (note)
									return (
										<li
											key={article.id}
											data-kind="request"
											data-article={article.id}
											tabIndex={-1}
										>
											<SourceNoteCard
												note={note}
												author={article.from}
												when={ago(article.at, now)}
											>
												<ArticleFiles
													ticketId={ticket.id}
													articleId={article.id}
													files={article.files}
												/>
											</SourceNoteCard>
										</li>
									);
								return (
									<li
										key={article.id}
										data-article={article.id}
										tabIndex={-1}
										data-sender={article.sender}
										data-internal={article.internal}
										data-new={article.id === firstNew || undefined}
										data-new-label={
											article.id === firstNew ? t("Новое") : undefined
										}
									>
										<Avatar name={article.from} />
										<div className="zammad-bubble">
											<span className="zammad-bubble-head">
												<strong>{article.from}</strong>
												{inline && article.internal && (
													<span className="ticket-note-badge">
														{t("Заметка команды")}
													</span>
												)}
												{external && (
													<>
														<Channel size={12} aria-hidden="true" />
														{channelName(article.type)}
														<span className="ticket-muted">·</span>
													</>
												)}
												<time
													className="ticket-muted"
													dateTime={article.at}
													title={fullTime(article.at)}
												>
													{ago(article.at, now)}
												</time>
											</span>
											<span className="zammad-bubble-body">
												<TranslatedBlock text={article.body}>
													{article.internal ? (
														<InternalNote body={article.body} />
													) : (
														article.body
													)}
												</TranslatedBlock>
											</span>
											<ArticleFiles
												ticketId={ticket.id}
												articleId={article.id}
												files={article.files}
											/>
										</div>
									</li>
								);
							})}
						</ol>
					</section>
					<form
						className="zammad-composer"
						data-internal={internal}
						onSubmit={(event) => {
							event.preventDefault();
							void send();
						}}
					>
						{inline && arrivals.unread > 0 && (
							<Button
								variant="secondary"
								size="small"
								className="zammad-jump-new"
								onClick={arrivals.jump}
							>
								<ArrowDown size={14} aria-hidden="true" />
								{t("К новым сообщениям ({count})", { count: arrivals.unread })}
							</Button>
						)}
						<span role="status" className="sr-only">
							{arrivals.unread > 0
								? t("Новых сообщений: {count}", { count: arrivals.unread })
								: ""}
						</span>
						<p className="zammad-composer-audience" id={audienceId}>
							<Users size={14} aria-hidden="true" />
							{t("Внутреннее сообщение. Игрок его не увидит.")}
						</p>
						<MentionTextarea
							aria-describedby={audienceId}
							aria-label={t("Текст сообщения")}
							placeholder={t("Сообщение команде · @ — упомянуть коллегу")}
							value={body}
							onChange={setBody}
							people={source.agents.filter((name) => name !== source.me)}
							onSubmit={() => void send()}
						/>
						<div className="zammad-composer-foot">
							<select
								className="ui-input"
								aria-label={t("Статус после отправки")}
								value={next}
								onChange={(event) =>
									setNext(event.target.value as ZammadState | "")
								}
							>
								<option value="">{t("Статус не менять")}</option>
								{source.states.map((state) => (
									<option key={state.id} value={state.id}>
										{t("→ {state}", { state: ticketStateLabel(state) })}
									</option>
								))}
							</select>
							<Button
								type="submit"
								size="small"
								variant="primary"
								disabled={!body.trim() || sending}
							>
								<Send size={14} aria-hidden="true" /> {t("Отправить команде")}
							</Button>
						</div>
					</form>
				</div>
				<TicketDetails inline={inline}>
					{source.live ? (
						<PlayerPanel
							ticket={ticket}
							note={requestNote}
							letters={letters}
							onOpen={(id) => onOpen?.(id)}
						>
							<p className="zammad-customer">
								<Avatar name={ticket.customer.name} />
								<span>
									<strong>{ticket.customer.name}</strong>
									<span className="ticket-muted">{ticket.customer.email}</span>
								</span>
							</p>
						</PlayerPanel>
					) : (
						<section className="zammad-side-card" aria-label={t("Клиент")}>
							<h4>{t("Клиент")}</h4>
							<p className="zammad-customer">
								<Avatar name={ticket.customer.name} />
								<span>
									<strong>{ticket.customer.name}</strong>
									<span className="ticket-muted">{ticket.customer.email}</span>
								</span>
							</p>
						</section>
					)}
					{!source.live && (
						<section
							className="zammad-side-card zammad-player"
							aria-label={t("Игрок в SupportOS")}
						>
							<h4>{t("Игрок в SupportOS")}</h4>
							{ticket.player ? (
								<>
									<dl>
										<dt>{t("Логин")}</dt>
										<dd>{ticket.player.login}</dd>
										<dt>{t("Проект")}</dt>
										<dd>{ticket.player.project}</dd>
										<dt>{t("Сегмент")}</dt>
										<dd>{ticket.player.segment}</dd>
										<dt>{t("Баланс")}</dt>
										<dd>{ticket.player.balance}</dd>
									</dl>
									<p className="ticket-muted">
										{ticket.player.ticket
											? t("Связан с тикетом SupportOS {ticket}", {
													ticket: ticket.player.ticket,
												})
											: t("Найден по email клиента")}
									</p>
								</>
							) : (
								<p className="ticket-muted">
									{t(
										"Игрок с таким email не найден. Можно привязать вручную по логину.",
									)}
								</p>
							)}
						</section>
					)}
					<section className="zammad-side-card" aria-label={t("Теги")}>
						<h4>{t("Теги")}</h4>
						<CaseTagPicker
							tags={[...tagOptionsByKey.values()]}
							value={visibleTags.map(tagKey)}
							maxLength={60}
							canCreate={(name) => !isServiceTag(tagKey(name))}
							onToggle={(tag, selected) =>
								source.setTag(ticket.id, tag.name, selected)
							}
							onCreate={(name) => source.setTag(ticket.id, name, false)}
						/>
					</section>
					{source.live && source.applyMacro && (
						<MacroPicker
							ticketId={ticket.id}
							group={ticket.group}
							compact={inline}
							onApply={(macro) =>
								source.applyMacro?.(ticket.id, macro) ?? Promise.resolve()
							}
						/>
					)}
				</TicketDetails>
			</div>
			{writing && (
				<Suspense fallback={null}>
					<WriteToPlayer
						email={ticket.customer.email}
						subject={letter?.subject ?? ticket.title}
						preferredBox={letter?.boxId}
						threadId={letter?.threadId}
						ticketId={ticket.id}
						project={
							requestNote?.fields.find(([name]) => name === "Проект")?.[1] ??
							ticket.player?.project
						}
						text={answer}
						playerText={
							requestNote?.quotes.at(-1)?.text ??
							ticket.articles.findLast(
								(article) => article.sender === "customer",
							)?.body ??
							ticket.title
						}
						onClose={() => setWriting(false)}
					/>
				</Suspense>
			)}
		</TicketFrame>
	);
}

function NewTicket({ onClose }: { onClose: (id?: string) => void }) {
	const source = useZammad();
	const groupLabel = useGroupLabel();
	const [title, setTitle] = useState("");
	const [group, setGroup] = useState(source.groups[0] ?? "");
	const [saving, setSaving] = useState(false);
	const [priority, setPriority] = useState<ZammadPriority>(2);
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [body, setBody] = useState("");
	const [macro, setMacro] = useState<{
		id: string;
		name: string;
		group?: string;
	} | null>(null);
	const internal = source.live;
	const ready = title.trim() && group && email.includes("@") && body.trim();
	return (
		<BaseModal title={t("Новый тикет в Zammad")} size="lg" onClose={onClose}>
			<form
				className="ui-form ticket-form"
				onSubmit={async (event) => {
					event.preventDefault();
					if (!ready || saving) return;
					setSaving(true);
					try {
						const id = await source.create({
							title: title.trim(),
							group,
							priority,
							customer: { name: name.trim() || email, email: email.trim() },
							body: body.trim(),
							internal,
							...(macro ? { macro: macro.id } : {}),
						});
						onClose(id);
					} catch {
						setSaving(false);
					}
				}}
			>
				<Field label={t("Тема")}>
					<input
						className="ui-input w-full"
						value={title}
						onChange={(event) => setTitle(event.target.value)}
					/>
				</Field>
				<div className="ticket-form-row">
					<Field label={t("Имя клиента")}>
						<input
							className="ui-input w-full"
							value={name}
							onChange={(event) => setName(event.target.value)}
						/>
					</Field>
					<Field label="Email">
						<input
							className="ui-input w-full"
							type="email"
							value={email}
							onChange={(event) => setEmail(event.target.value)}
						/>
					</Field>
				</div>
				<div className="ticket-form-row">
					<Field label={t("Группа")}>
						<select
							className="ui-input w-full"
							value={group}
							onChange={(event) => {
								setGroup(event.target.value);
								// Macros belong to a team: another team has its own list.
								if (macro && title === macro.name) setTitle("");
								setMacro(null);
							}}
						>
							{source.groups.map((item) => (
								<option key={item} value={item}>
									{groupLabel(item)}
								</option>
							))}
						</select>
					</Field>
					<Field label={t("Приоритет")}>
						<select
							className="ui-input w-full"
							value={priority}
							onChange={(event) =>
								setPriority(Number(event.target.value) as ZammadPriority)
							}
						>
							{Object.entries(zammadPriorities).map(([id, label]) => (
								<option key={id} value={id}>
									{tv(label)}
								</option>
							))}
						</select>
					</Field>
				</div>
				{source.live && (
					<fieldset className="ui-field zammad-quick-field">
						<legend>{t("Быстрый запрос")}</legend>
						<QuickRequests
							group={group}
							selected={macro?.id ?? null}
							onSelect={(next) => {
								// The macro names the request unless the subject was typed by hand.
								if (!title.trim() || title === macro?.name)
									setTitle(next?.name ?? "");
								setMacro(next);
							}}
						/>
						{macro && (
							<p className="ticket-muted">
								{macro.group
									? t("Тикет сразу уйдёт команде {team}.", {
											team: groupLabel(macro.group),
										})
									: t("После создания тикета сработает макрос «{name}».", {
											name: macro.name,
										})}
							</p>
						)}
					</fieldset>
				)}
				<Field label={t("Сообщение")}>
					<textarea
						className="ui-input ticket-textarea w-full"
						rows={5}
						value={body}
						onChange={(event) => setBody(event.target.value)}
					/>
				</Field>
				<div className="zammad-actions-end">
					<Button variant="ghost" onClick={() => onClose()}>
						{t("Отмена")}
					</Button>
					<Button type="submit" variant="primary" disabled={!ready || saving}>
						{t("Создать тикет")}
					</Button>
				</div>
			</form>
		</BaseModal>
	);
}

type View = "board" | "list";

/** Players' letters still waiting for the team. */
const mailOverview: Overview = {
	id: "mail",
	name: "Письма игроков",
	match: (ticket) =>
		Boolean((ticket as Partial<MailTicket>).mail) &&
		!closedTypes.has(ticket.stateType ?? ticket.state),
};

/**
 * The tickets section: Zammad tickets once Zammad is connected, otherwise
 * the built-in tickets, so nothing breaks before the connection exists.
 */
export function TicketsSection({ offline }: { offline: React.ReactNode }) {
	const actor = useAuthStore((state) => state.session?.user.id);
	return (
		<ZammadSourceProvider
			offline={offline}
			fallback={
				<div className="zammad-page" aria-busy="true">
					<p className="ticket-muted">{t("Загружаем тикеты…")}</p>
				</div>
			}
		>
			<TicketDraftProvider key={actor}>
				<ZammadScreen workspace />
			</TicketDraftProvider>
		</ZammadSourceProvider>
	);
}

export function ZammadPage() {
	return (
		<ZammadSourceProvider
			fallback={
				<div className="zammad-page" aria-busy="true">
					<p className="ticket-muted">{t("Загружаем тикеты Zammad…")}</p>
				</div>
			}
		>
			<ZammadScreen />
		</ZammadSourceProvider>
	);
}

function InternalNote({ body }: { body: string }) {
	const match = /^Источник в SupportOS: (https?:\/\/\S+)$/m.exec(body);
	if (!match || !URL.canParse(match[1])) return body;
	const url = new URL(match[1]);
	if (
		url.origin !== window.location.origin ||
		(url.pathname !== "/inbox" && url.pathname !== "/mail")
	)
		return body;
	return (
		<>
			{body.slice(0, match.index)}
			<a href={url.href}>{match[0]}</a>
			{body.slice(match.index + match[0].length)}
		</>
	);
}

function ZammadScreen({ workspace = false }: { workspace?: boolean }) {
	const source = useZammad();
	const groupLabel = useGroupLabel();
	const zammadTickets = source.tickets;
	const now = useNow();
	const [overview, setOverview] = useState("open");
	const [view, setView] = useState<View>(
		() =>
			(localStorage.getItem("supportos-zammad-view") as View | null) ?? "board",
	);
	const [query, setQuery] = useState("");
	const [group, setGroup] = useState("");
	const [tagFilter, setTagFilter] = useState("");
	const [legacyOpen, setLegacyOpen] = useState<string>();
	const idParam = useMatch({ from: "/tickets/$ticketId", shouldThrow: false })
		?.params.ticketId;
	const open = workspace ? idParam : legacyOpen;
	const inWorkspace = workspace && Boolean(open);
	const activeTicket = useRef(open);
	const boardRef = useRef<HTMLDivElement>(null);
	const queueScroll = useRef<
		{ node: HTMLElement; top: number; left: number }[]
	>([]);
	useLayoutEffect(() => {
		if (inWorkspace) return;
		for (const { node, top, left } of queueScroll.current) {
			if (node.isConnected) {
				node.scrollTop = top;
				node.scrollLeft = left;
			}
		}
	}, [inWorkspace]);
	activeTicket.current = open;
	const takingRef = useRef(false);
	const [taking, setTaking] = useState(false);
	const client = useQueryClient();
	const hasDraft = useHasTicketDraft();
	const seenMessageCounts = useRef(new Map<string, number>());
	const [making, setMaking] = useState(false);
	const [automating, setAutomating] = useState(false);
	const [picked, setPicked] = useState<Set<string>>(() => new Set());
	const [creating, setCreating] = useState(false);
	const work = useWorkTabs();
	const { showToast } = useToast();
	const navigate = useNavigate();
	const destination = useRouterState({
		select: (state) => state.location.state.workspaceSearch,
	});
	useEffect(() => localStorage.setItem("supportos-zammad-view", view), [view]);
	// Players' letters are tickets too: they sit on the same board and list.
	const mail = useMailTickets({
		all: overview === "all",
		query,
		tag: tagFilter || undefined,
		states: source.states,
		me: source.me,
	});
	const ticketEvery = useLiveInterval(30_000);
	const tagged = useQuery({
		queryKey: ["zammad", "tagged-list", tagFilter],
		queryFn: ({ signal }) => zammadService.list("", signal, tagFilter),
		enabled: source.live && Boolean(tagFilter),
		refetchInterval: ticketEvery,
	});
	const zammadShown =
		source.live && tagFilter ? (tagged.data?.tickets ?? []) : zammadTickets;
	const tickets = useMemo(
		() => [...zammadShown, ...mail.tickets],
		[zammadShown, mail.tickets],
	);
	const tagOptions = useMemo(() => {
		const seen = new Map<string, CaseTag>();
		const add = (name: string, color?: number) => {
			const id = tagKey(name);
			if (id && !isServiceTag(id) && !seen.has(id))
				seen.set(id, { id, name, color });
		};
		for (const tag of mail.tags) add(tag.name, tag.color);
		for (const ticket of zammadTickets)
			for (const name of ticket.tags) add(name);
		if (tagFilter) add(tagFilter);
		return [...seen.values()].sort((a, b) =>
			a.name.localeCompare(b.name, localeTag()),
		);
	}, [zammadTickets, mail.tags, tagFilter]);

	const shownOverviews = useMemo(
		() => (mail.enabled ? [mailOverview, ...overviews] : overviews),
		[mail.enabled],
	);
	const setOpen = useCallback(
		(id?: string, replace = false) => {
			if (!workspace) {
				setLegacyOpen(id);
				return;
			}
			if (id && !activeTicket.current) {
				queueScroll.current = Array.from(
					boardRef.current?.querySelectorAll<HTMLElement>(
						".zammad-board, .zammad-main, .zammad-column-body, .zammad-table-wrap, .zammad-overviews",
					) ?? [],
				).map((node) => ({ node, top: node.scrollTop, left: node.scrollLeft }));
			}
			const state = (previous: typeof history.state) => ({
				...previous,
				workspaceSearch: undefined,
			});
			if (id)
				void navigate({
					to: "/tickets/$ticketId",
					params: { ticketId: id },
					state,
					replace,
					resetScroll: false,
				});
			else
				void navigate({ to: "/tickets", state, replace, resetScroll: false });
		},
		[navigate, workspace],
	);
	useEffect(() => {
		if (!workspace || !destination) return;
		if ("mailCase" in destination)
			setOpen(
				mailTicketId(destination.mailCase.boxId, destination.mailCase.threadId),
				true,
			);
		else if (
			"ticketId" in destination &&
			/^[1-9]\d*$/.test(destination.ticketId)
		)
			setOpen(destination.ticketId, true);
	}, [destination, setOpen, workspace]);

	const current =
		shownOverviews.find((item) => item.id === overview) ??
		overviews.find((item) => item.id === "open") ??
		overviews[0];
	const shown = useMemo(() => {
		const needle = query.trim().toLowerCase();
		return (
			tickets
				// On the board a just-solved ticket stays in the last column for a day.
				.filter(
					(ticket) =>
						current.match(ticket, now, source.me) ||
						(view === "board" && closedLately(current, ticket, now, source.me)),
				)
				// A letter belongs to a mailbox, not to a team's group.
				.filter((ticket) => boardTeamMatches(ticket, group, source.groupLabels))
				.filter(
					(ticket) =>
						!tagFilter ||
						ticket.tags.some((name) => tagKey(name) === tagKey(tagFilter)),
				)
				.filter(
					(ticket) =>
						!needle ||
						[
							ticket.number,
							ticket.title,
							ticket.customer.name,
							ticket.customer.email,
							ticket.player?.login ?? "",
							...ticket.tags.filter((name) => !isServiceTag(tagKey(name))),
						].some((value) => value.toLowerCase().includes(needle)),
				)
				.sort(
					(a, b) =>
						b.priority - a.priority ||
						Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
				)
		);
	}, [
		tickets,
		current,
		group,
		query,
		tagFilter,
		now,
		source.me,
		source.groupLabels,
		view,
	]);
	const openMail =
		mail.tickets.find((item) => item.id === open) ??
		mail.queueTickets.find((item) => item.id === open);
	const { ticket: zoom, loading: ticketLoading } = useZammadTicket(
		open && !isMailTicketId(open) && (!source.live || /^[1-9]\d*$/.test(open))
			? open
			: undefined,
	);
	// Whatever the agent opens stays in work as a tab until it is solved or put away.
	// biome-ignore lint/correctness/useExhaustiveDependencies: only a newly opened ticket is added
	useEffect(() => {
		if (open) work.add(open);
	}, [open]);
	const queue = ticketQueue([...zammadTickets, ...mail.queueTickets], {
		me: source.me,
		group,
		groupLabels: source.groupLabels,
		groupAgents: source.groupAgents,
		lettersOnly: overview === "mail",
		mailReady: mail.canTake,
		zammadReady: !source.loading && !source.error,
	});
	const tabTickets = [
		...tickets,
		...mail.queueTickets,
		...(zoom ? [zoom] : []),
	];
	const tabSignals = tabTickets.map((ticket) => {
		const mail = (ticket as Partial<MailTicket>).mail;
		return [
			ticket.id,
			mail?.inbound ?? ticket.articleCount ?? ticket.articles.length,
		] as const;
	});
	const signals = new Map(tabSignals);
	useLayoutEffect(() => {
		for (const id of seenMessageCounts.current.keys()) {
			if (id !== open && !work.tabs.includes(id))
				seenMessageCounts.current.delete(id);
		}
		for (const [id, count] of signals) {
			if (
				id === open ||
				(work.tabs.includes(id) && !seenMessageCounts.current.has(id))
			) {
				seenMessageCounts.current.set(id, count);
			}
		}
	});
	const queued = queue[0];
	const otherQueued = queue.find((ticket) => ticket.id !== open);
	const openState =
		source.states.find((state) => state.id === "open")?.id ??
		source.states.find((state) => state.type === "open")?.id;
	const queueSize = queue.length;
	const takeTicket = useCallback(
		async (picked: ZammadTicket | undefined) => {
			if (takingRef.current) return false;
			if (!picked) {
				showToast(t("Нет свободных обращений в этой очереди."));
				return false;
			}
			takingRef.current = true;
			setTaking(true);
			const letter = (picked as Partial<MailTicket>).mail;
			try {
				if (letter) {
					// Compare-and-set: do not take a thread another agent has already taken.
					await mailService.threadState(letter.boxId, {
						id: letter.threadId,
						assignee: "me",
						expected: null,
					});
				} else if (source.me) {
					await source.take(
						picked.id,
						source.me,
						(picked.stateType ?? picked.state) === "new"
							? openState
							: undefined,
					);
				}
				setMaking(false);
				setOpen(picked.id);
				showToast(t("Обращение назначено на вас."), { variant: "success" });
				return true;
			} catch (error) {
				// The Zammad source reports its own mutation error once.
				if (letter)
					showErrorToast(
						error instanceof Error
							? error.message
							: t("Не удалось взять письмо."),
					);
			} finally {
				void client.invalidateQueries({
					queryKey: letter ? ["mail-cases"] : ["zammad", "list"],
				});
				takingRef.current = false;
				setTaking(false);
			}
			return false;
		},
		[client, openState, setOpen, showToast, source.me, source.take],
	);
	const takeNext = useCallback(() => {
		void takeTicket(queued);
	}, [takeTicket, queued]);

	const resolved = (id: string) => {
		const after = work.after(id);
		work.remove(id);
		if (after) {
			setOpen(after);
			return;
		}
		setOpen(undefined);
		const waiting =
			queueSize -
			(zammadTickets.find((item) => item.id === id && !item.owner) ? 1 : 0);
		showToast(
			t("Тикет решён"),
			waiting > 0
				? { action: { label: t("Взять следующий"), onClick: takeNext } }
				: undefined,
		);
	};
	const workTabs = (keepPlace = false) => (
		<WorkTabs
			keepPlace={keepPlace}
			tabs={work.tabs}
			tickets={tabTickets}
			hasDraft={hasDraft}
			active={open}
			onOpen={(id) => {
				setMaking(false);
				setOpen(id);
			}}
			unread={(ticket) => {
				const lastSeen = seenMessageCounts.current.get(ticket.id);
				return (
					ticket.id !== open &&
					lastSeen !== undefined &&
					(signals.get(ticket.id) ?? 0) > lastSeen
				);
			}}
			onClose={(id) => {
				const after = work.after(id);
				work.remove(id);
				if (id === open) setOpen(after);
			}}
		/>
	);
	const playerLetters = (email: string) =>
		email
			? mail.tickets
					.filter(
						(item) => item.customer.email.toLowerCase() === email.toLowerCase(),
					)
					.map((item) => ({
						id: item.id,
						title: item.title,
						number: item.number,
					}))
			: [];
	// Alt+N takes the next free ticket from anywhere on the page.
	useEffect(() => {
		const listener = (event: globalThis.KeyboardEvent) => {
			if (
				!event.defaultPrevented &&
				!event.repeat &&
				!document.querySelector('[role="dialog"]') &&
				event.altKey &&
				event.code === "KeyN"
			) {
				event.preventDefault();
				takeNext();
			}
		};
		window.addEventListener("keydown", listener);
		return () => window.removeEventListener("keydown", listener);
	}, [takeNext]);

	return (
		<div className="ticket-workspace-shell">
			<div
				className="zammad-page ticket-queue-board"
				ref={boardRef}
				hidden={inWorkspace}
			>
				<header className="zammad-header">
					<h1 className="page-title">
						{source.live ? (
							<>
								<Ticket size={18} aria-hidden="true" /> {t("Тикеты")}
							</>
						) : (
							<>
								<ZammadMark size={18} /> Zammad
							</>
						)}
					</h1>
					{!source.live && (
						<span
							className="zammad-preview-tag"
							title={t(
								"Zammad не подключён: тикеты и сообщения придуманы для показа",
							)}
						>
							{t("Превью")}
						</span>
					)}
					<span
						className="zammad-connection"
						data-error={Boolean(source.error)}
						title={
							source.error ??
							(source.lastSyncAt
								? t("Синхронизировано {when}", {
										when: ago(source.lastSyncAt, now),
									})
								: undefined)
						}
					>
						<span className="zammad-live" aria-hidden="true" />
						{source.address}
					</span>
					<div className="zammad-header-spacer" />
					<label className="zammad-search">
						<Search size={14} aria-hidden="true" />
						<input
							aria-label={t("Поиск тикетов Zammad")}
							placeholder={t("Номер, тема, клиент, логин, тег")}
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
					</label>
					<select
						className="ui-input zammad-group-filter"
						aria-label={t("Группа")}
						value={group}
						onChange={(event) => setGroup(event.target.value)}
					>
						<option value="">{t("Все группы")}</option>
						{source.groups.map((item) => (
							<option key={item} value={item}>
								{groupLabel(item)}
							</option>
						))}
					</select>
					{tagOptions.length > 0 && (
						<select
							className="ui-input zammad-tag-filter"
							aria-label={t("Фильтр по тегу")}
							value={tagKey(tagFilter)}
							onChange={(event) =>
								setTagFilter(
									tagOptions.find((tag) => tag.id === event.target.value)
										?.name ?? "",
								)
							}
						>
							<option value="">{t("Все теги")}</option>
							{tagOptions.map((tag) => (
								<option key={tag.id} value={tag.id}>
									{tag.name}
								</option>
							))}
						</select>
					)}
					<div className="zammad-view" role="tablist" aria-label={t("Вид")}>
						<button
							type="button"
							role="tab"
							aria-selected={view === "board"}
							onClick={() => setView("board")}
						>
							<Columns3 size={14} aria-hidden="true" /> {t("Доска")}
						</button>
						<button
							type="button"
							role="tab"
							aria-selected={view === "list"}
							onClick={() => setView("list")}
						>
							<List size={14} aria-hidden="true" /> {t("Список")}
						</button>
					</div>
					<Button
						size="small"
						variant="secondary"
						onClick={() => setCreating(true)}
					>
						<Plus size={14} aria-hidden="true" /> {t("Новый тикет")}
					</Button>
					<Button
						size="small"
						variant="primary"
						disabled={!queued || taking}
						title={t("Взять самый срочный свободный тикет (Alt+N)")}
						onClick={takeNext}
					>
						<Hand size={14} aria-hidden="true" /> {t("Взять следующий")}
						<span
							className="zammad-queue-count"
							data-empty={queueSize === 0 || undefined}
						>
							{queueSize}
						</span>
					</Button>
				</header>
				{!inWorkspace && workTabs(true)}
				{mail.issue && (
					<p className="ticket-queue-warning" role="status">
						{t(
							"Очередь писем может быть неполной. Проверьте Gmail, если письма не видно.",
						)}
					</p>
				)}
				{!mail.settled ? (
					<LoadingState message={t("Загружаем тикеты…")} />
				) : (
					<div className="zammad-body">
						<nav className="zammad-overviews" aria-label={t("Обзоры Zammad")}>
							<p className="zammad-overviews-title">{t("Обзоры")}</p>
							{shownOverviews.map((item) => {
								const count = tickets.filter((ticket) =>
									item.match(ticket, now, source.me),
								).length;
								return (
									<button
										type="button"
										key={item.id}
										aria-current={item.id === overview ? "true" : undefined}
										data-alert={item.id === "escalated" && count > 0}
										onClick={() => setOverview(item.id)}
									>
										<span>{tv(item.name)}</span>
										<span className="zammad-count">{count}</span>
									</button>
								);
							})}
							{mail.enabled && (
								<button
									type="button"
									className="zammad-reset zammad-automation"
									onClick={() => setAutomating(true)}
								>
									<Settings2 size={12} aria-hidden="true" />{" "}
									{t("Автоматизация писем")}
								</button>
							)}
							{source.reset && (
								<button
									type="button"
									className="zammad-reset"
									onClick={source.reset}
									title={t("Вернуть придуманные тикеты к началу")}
								>
									<RotateCcw size={12} aria-hidden="true" />{" "}
									{t("Сбросить демо")}
								</button>
							)}
						</nav>
						<main className="zammad-main" aria-label={tv(current.name)}>
							{source.loading ||
							(source.live && tagFilter && tagged.isPending) ? (
								<p className="ticket-muted">{t("Загружаем тикеты Zammad…")}</p>
							) : source.live && tagFilter && tagged.isError ? (
								<p className="ticket-muted" role="status">
									{t("Не удалось загрузить тикеты по тегу.")}
								</p>
							) : view === "board" && (!tagFilter || shown.length > 0) ? (
								<Board
									tickets={shown}
									now={now}
									onOpen={setOpen}
									onMakeTicket={(id) => {
										setMaking(true);
										setOpen(id);
									}}
								/>
							) : shown.length === 0 ? (
								<EmptyState
									icon={<Search size={22} aria-hidden="true" />}
									title={t("Тикетов нет")}
									description={t(
										"В этом обзоре с такими фильтрами ничего не нашлось.",
									)}
								/>
							) : (
								<>
									{mail.enabled && (
										<MailBulkBar
											selected={shown.filter(
												(ticket): ticket is MailTicket =>
													picked.has(ticket.id) &&
													Boolean((ticket as Partial<MailTicket>).mail),
											)}
											onClear={() => setPicked(new Set())}
										/>
									)}
									<Table
										tickets={shown}
										now={now}
										onOpen={setOpen}
										selected={picked}
										onSelect={
											mail.enabled
												? (ids, on) =>
														setPicked((current) => {
															const next = new Set(current);
															for (const id of ids)
																on ? next.add(id) : next.delete(id);
															return next;
														})
												: undefined
										}
									/>
								</>
							)}
						</main>
					</div>
				)}
			</div>
			<div className={inWorkspace ? "ticket-workspace" : undefined}>
				{inWorkspace && (
					<>
						<TicketWorkspaceNav
							items={queue}
							now={now}
							busy={taking}
							issue={mail.issue}
							group={group ? groupLabel(group) : undefined}
							groupLabel={groupLabel}
							onBack={() => {
								setMaking(false);
								setOpen();
							}}
							onTake={takeTicket}
							onNext={takeNext}
						/>
						{workTabs()}
						{!zoom && open && !isMailTicketId(open) && (
							<p className="ticket-workspace-loading" role="status">
								{t(
									ticketLoading
										? "Открываем тикет…"
										: "Тикет не найден или недоступен.",
								)}
							</p>
						)}
					</>
				)}
				{open && isMailTicketId(open) && (
					<MailTicketZoom
						key={open}
						inline={inWorkspace}
						id={open}
						makeTicket={making}
						item={openMail?.mail}
						deadline={openMail?.escalationAt}
						now={now}
						related={openMail?.related}
						owner={openMail?.owner}
						team={openMail?.team}
						quickReplies={mail.quickReplies}
						onNextAfterSend={
							inWorkspace && otherQueued
								? () => {
										if (activeTicket.current === open)
											void takeTicket(otherQueued);
									}
								: undefined
						}
						onOpen={(id) => {
							setMaking(false);
							setOpen(id);
						}}
						onStep={(delta) => {
							const index = shown.findIndex((ticket) => ticket.id === open);
							const next = shown[index + delta];
							if (next) setOpen(next.id);
						}}
						onClose={() => {
							setOpen(undefined);
							setMaking(false);
						}}
					/>
				)}
				{automating && (
					<Suspense fallback={null}>
						<MailAutomation onClose={() => setAutomating(false)} />
					</Suspense>
				)}
				{zoom && (
					<TicketZoom
						key={zoom.id}
						ticket={zoom}
						tagOptions={tagOptions}
						now={now}
						inline={inWorkspace}
						tabs={!workspace && work.tabs.length > 1 ? workTabs() : undefined}
						onOpen={setOpen}
						onResolved={() => resolved(zoom.id)}
						letters={playerLetters(zoom.customer.email)}
						onClose={() => setOpen(undefined)}
					/>
				)}
				{creating && (
					<NewTicket
						onClose={(id) => {
							setCreating(false);
							if (id) setOpen(id);
						}}
					/>
				)}
			</div>
		</div>
	);
}
