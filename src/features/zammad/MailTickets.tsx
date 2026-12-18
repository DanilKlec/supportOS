import { tagKey } from "@/features/mail-cases/CaseTagPicker";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Keyboard,
	Mail,
	PenLine,
	Reply,
	Sparkles,
	Ticket as TicketIcon,
	UserRound,
	Zap,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, Field } from "@/components/ui";
import {
	emptyMailDraft,
	MailComposer,
	type MailWorkingCopy,
} from "@/features/mail/MailComposer";
import { MailPlayerCard } from "@/features/mail/MailPlayerCard";
import {
	MailMessages,
	plainMailBody,
	replyDraft,
} from "@/features/mail/MailThread";
import { mailPlayer } from "@/features/mail/MailThreadOwner";
import { mailCandidates } from "@/features/mail/mail-quotes";
import {
	fillMailTemplate,
	mailRecipientContext,
} from "@/features/mail/mail-template-variables";
import {
	MailCaseTags,
	MailTagManager,
} from "@/features/mail-cases/MailCaseTags";
import { CreateTicketDialog } from "@/features/tickets/CreateTicketDialog";
import { answerAssistantService } from "@/services/answer-assistant.service";
import {
	type MailDraft,
	type MailMessage,
	type MailTemplateSummary,
	type MailThreadStatus,
	mailService,
} from "@/services/mail.service";
import {
	type MailCase,
	type MailCaseStatus,
	type MailQuickReply,
	mailCasesService,
} from "@/services/mail-cases.service";
import { translatorService } from "@/services/translator.service";
import { showErrorToast } from "@/shared/errors/error-toasts";
import { useActionToast } from "@/shared/hooks/useActionToast";
import { localeTag, t, translateMessage } from "@/shared/i18n";
import {
	TranslatedText,
	useContentTranslation,
} from "@/shared/translation/content-translation";
import { useAuthStore } from "@/store/auth.store";
import { can } from "../../../shared/access.js";
import {
	addWorkingMinutes,
	type WorkingHours,
} from "../../../shared/working-hours.js";
import type { ZammadState, ZammadTicket } from "./zammad-mock";
import { useZammad } from "./zammad-source";
import "../mail/mail.css";
import "../mail-cases/mail-cases.css";
import { useLiveInterval } from "@/features/live/work-live";
import { mailNextStep, ticketHandoff } from "./ticket-next-step";
import { TicketDetails, TicketFrame, TicketNextStep } from "./TicketWorkspace";
import {
	restoreTicketPosition,
	useTicketDraftValue,
	useTicketPosition,
	useTicketSendLock,
} from "./ticket-drafts";
import { BackofficeCard } from "@/features/players/BackofficeCard";

/** A player's letter shown among the tickets: it opens as a ticket and is answered by mail. */
export type MailTicket = ZammadTicket & {
	mail: MailCase;
	/** Other letters still in work from the same player to the same mailbox. */
	related: MailCase[];
	team: string | null;
};

const prefix = "mail:";
export const mailTicketId = (boxId: string, threadId: string) =>
	`${prefix}${boxId}:${threadId}`;
export const isMailTicketId = (id: string) => id.startsWith(prefix);
function parseMailTicketId(id: string) {
	const match = /^mail:([a-z0-9_-]{1,100}):([a-z0-9_-]{1,1600})$/i.exec(id);
	return match ? { boxId: match[1], threadId: match[2] } : null;
}

export const mailCaseLabels: Record<MailCaseStatus, string> = {
	new: t("Новое письмо"),
	open: t("Новое письмо"),
	pending: t("Ждём игрока"),
	closed: t("Закрыто"),
};

/**
 * The board column of a letter. A letter is a light ticket, so until it is
 * answered and waits for the player it stays in "new"; "open" is for full
 * tickets a team works on.
 */
export function mailState(
	status: MailCaseStatus,
	states: { id: string; type?: string }[],
): ZammadState {
	const type =
		status === "pending"
			? "pending reminder"
			: status === "closed"
				? "closed"
				: "new";
	const matches = (kind: string) =>
		states.find((state) => state.id === kind) ??
		states.find((state) => state.type === kind);
	return (
		matches(type)?.id ??
		(type === "pending reminder" ? matches("pending close")?.id : undefined) ??
		(type === "new" ? matches("open")?.id : undefined) ??
		type
	);
}

/** Where a letter goes when it is dropped on a board column; null: it becomes a full ticket. */
export function mailStatusFor(state: ZammadState): MailThreadStatus | null {
	if (state.startsWith("pending")) return "pending";
	if (state === "closed") return "closed";
	if (state === "new") return "open";
	return null;
}

type Names = {
	tags: Map<string, string>;
	users: Record<string, string>;
	teams: Record<string, string>;
	/** Who is looking: their letters are theirs in "Мои назначенные". */
	userId?: string;
	me?: string | null;
	slaMinutes?: number;
	workingHours?: WorkingHours | null;
};

export function mailTicket(
	item: MailCase,
	states: { id: string; type?: string }[],
	names: Names,
	related: MailCase[] = [],
): MailTicket {
	const tagNames = names.tags;
	const waiting = item.status === "new" || item.status === "open";
	const since = item.lastInboundAt ?? item.receivedAt;
	const owner = item.assigneeId
		? item.assigneeId === names.userId
			? (names.me ?? names.users[item.assigneeId] ?? t("Вы"))
			: (names.users[item.assigneeId] ?? t("Сотрудник"))
		: null;
	return {
		id: mailTicketId(item.boxId, item.threadId),
		number: String(item.number),
		title: item.subject || t("Без темы"),
		state: mailState(item.status, states),
		stateType:
			item.status === "pending"
				? "pending reminder"
				: item.status === "closed"
					? "closed"
					: "new",
		priority: 2,
		group: "",
		owner,
		customer: {
			name: item.player.name ?? item.player.email ?? t("Отправитель не указан"),
			email: item.player.email ?? "",
		},
		channel: "email",
		tags: item.tags.flatMap((id) => tagNames.get(id) ?? []),
		createdAt: item.receivedAt,
		updatedAt: item.lastInboundAt ?? item.receivedAt,
		// The response target runs from the player's last letter until someone answers.
		escalationAt:
			waiting && names.slaMinutes && since
				? new Date(
						addWorkingMinutes(since, names.slaMinutes, names.workingHours),
					).toISOString()
				: null,
		pendingUntil: null,
		articles: [],
		articleCount:
			item.inbound +
			item.replies +
			related.reduce((sum, other) => sum + other.inbound + other.replies, 0),
		mail: item,
		related,
		team: item.teamId ? (names.teams[item.teamId] ?? null) : null,
	};
}

/**
 * Players' letters as tickets, for whoever works with at least one mailbox.
 * Letters still in work come all at once; "all" adds the latest closed ones.
 */
export function useMailTickets({
	all,
	query,
	tag,
	states,
	me,
}: {
	all: boolean;
	query: string;
	tag?: string;
	states: { id: string; type?: string }[];
	/** The viewer's Zammad name, so their letters fall into "Мои назначенные". */
	me?: string | null;
}) {
	const access = useAuthStore((state) => state.session?.user.access);
	const allowed = can(access, "mail.use");
	const boxes = useQuery({
		queryKey: ["mail-cases", "mailboxes"],
		queryFn: async ({ signal }) => (await mailService.list(signal)).mailboxes,
		enabled: allowed,
		staleTime: 60_000,
		retry: false,
	});
	const enabled = allowed && Boolean(boxes.data?.length);
	const status = all ? "all" : "active";
	const q = query.trim();
	const listEvery = useLiveInterval(15_000, "mail");
	const tags = useQuery({
		queryKey: ["mail-cases", "tags"],
		queryFn: ({ signal }) => mailCasesService.tags(signal),
		enabled,
		staleTime: 60_000,
	});
	const tagId = tag
		? tags.data?.tags?.find((item) => tagKey(item.name) === tagKey(tag))?.id
		: undefined;
	const unmatched = Boolean(tag && !tagId);
	const filtered = all || Boolean(q) || Boolean(tagId);
	const list = useQuery({
		queryKey: ["mail-cases", "tickets", status, q, tagId],
		queryFn: ({ signal }) =>
			mailCasesService.list({ status, q, tag: tagId, size: 200 }, signal),
		enabled: enabled && filtered && !unmatched,
		placeholderData: tagId ? undefined : (previous) => previous,
		refetchInterval: listEvery,
		retry: false,
	});
	const queue = useQuery({
		queryKey: ["mail-cases", "ticket-queue"],
		queryFn: ({ signal }) =>
			mailCasesService.list({ status: "active", size: 200 }, signal),
		enabled,
		refetchInterval: listEvery,
		retry: false,
	});
	const shown = !unmatched && filtered ? list : queue;
	const tagNames = useMemo(
		() => new Map((tags.data?.tags ?? []).map((tag) => [tag.id, tag.name])),
		[tags.data],
	);
	const userId = useAuthStore((state) => state.session?.user.id);
	const makeTickets = useMemo(
		() =>
			(data: typeof shown.data, forQueue = false) => {
				const cases = data?.ready === false ? [] : (data?.cases ?? []);
				const names: Names = {
					tags: tagNames,
					users: data?.people?.users ?? {},
					teams: data?.people?.teams ?? {},
					userId,
					me,
					slaMinutes: data?.slaMinutes,
					workingHours: data?.workingHours,
				};
				// Several letters in a row from one player to one mailbox are one ticket.
				const groups = new Map<string, MailCase[]>();
				for (const item of cases) {
					const key =
						item.status !== "closed" && item.player.email
							? `${item.boxId}:${item.player.email}`
							: `${item.boxId}:${item.threadId}`;
					groups.set(key, [...(groups.get(key) ?? []), item]);
				}
				// The board groups conversations visually, but taking work assigns
				// exactly one Gmail thread; a pending sibling cannot hide new work.
				return [...groups.values()].flatMap((items) =>
					(forQueue ? items : items.slice(0, 1)).map((item) =>
						mailTicket(
							item,
							states,
							names,
							items.filter((other) => item !== other),
						),
					),
				);
			},
		[states, tagNames, userId, me],
	);
	const queueData = queue.data;
	const tickets = useMemo(
		() => (unmatched ? [] : makeTickets(shown.data)),
		[makeTickets, shown.data, unmatched],
	);
	const queueTickets = useMemo(
		() => makeTickets(queueData, true),
		[makeTickets, queueData],
	);
	const sync = shown.data?.sync;
	return {
		// Keep the board steady while the first page from each enabled source arrives.
		settled:
			!allowed ||
			boxes.isError ||
			(boxes.isSuccess && (!enabled || !shown.isPending)),
		enabled: enabled && shown.data?.ready !== false,
		canTake: Boolean(userId && queueData && queueData.ready !== false),
		issue:
			allowed &&
			Boolean(
				boxes.isError ||
					shown.isError ||
					(queue.isEnabled && queue.isError) ||
					shown.data?.ready === false ||
					sync?.incomplete ||
					queueData?.sync?.incomplete ||
					queueData?.next != null,
			),
		loading: allowed && (boxes.isPending || (enabled && shown.isPending)),
		queueTickets,
		tickets,
		mailboxes: boxes.data ?? [],
		tags: tags.data?.tags ?? [],
		canManage: Boolean(tags.data?.canManage),
		quickReplies:
			shown.data?.ready === false ? [] : (shown.data?.quickReplies ?? []),
	};
}

/** Moves a letter between columns: the same status as in the mailbox. */
export function useMoveMailTicket() {
	const client = useQueryClient();
	const move = useMutation({
		mutationFn: ({
			item,
			status,
		}: {
			item: MailCase;
			status: MailThreadStatus;
		}) => mailService.threadState(item.boxId, { id: item.threadId, status }),
		onSettled: () => client.invalidateQueries({ queryKey: ["mail-cases"] }),
		onError: (error) => showErrorToast(error.message),
	});
	/** False when the letter was dropped on a full tickets' column: it has to become one. */
	return (item: MailCase, state: ZammadState) => {
		const status = mailStatusFor(state);
		if (!status) return false;
		const current = item.status === "new" ? "open" : item.status;
		if (status !== current) move.mutate({ item, status });
		return true;
	};
}

const time = new Intl.DateTimeFormat(localeTag(), {
	day: "numeric",
	month: "short",
	hour: "2-digit",
	minute: "2-digit",
});
const when = (iso: string | null) => (iso ? time.format(new Date(iso)) : "—");

const words = (value: string) =>
	value
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word.length > 3);

/**
 * Templates that fit a letter: their title words found in the letter's subject
 * and text, a long word counting by its first five letters so "выводом" meets "вывод".
 */
export function suggestTemplates(
	letter: string,
	templates: MailTemplateSummary[],
	limit = 3,
) {
	const stems = new Set(words(letter).map((word) => word.slice(0, 5)));
	return templates
		.map((template) => ({
			template,
			score: words(`${template.title} ${template.subject}`).filter((word) =>
				stems.has(word.slice(0, 5)),
			).length,
		}))
		.filter((item) => item.score > 0)
		.sort((a, b) => b.score - a.score)
		.slice(0, limit)
		.map((item) => item.template);
}

const typing = (target: EventTarget | null) =>
	target instanceof HTMLElement &&
	(target.isContentEditable ||
		["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/**
 * A player's letter opened like any ticket: the letters on the left with a reply
 * from our mailbox (templates, signatures, files), status, tags, the player and
 * their history on the right, and a full ticket for another team when needed.
 */
export function MailTicketZoom({
	id,
	inline,
	deadline,
	now = Date.now(),
	item,
	related = [],
	owner,
	team,
	makeTicket = false,
	onClose,
	onOpen,
	onNextAfterSend,
	onStep,
	quickReplies = [],
}: {
	id: string;
	inline?: boolean;
	deadline?: string | null;
	now?: number;
	/** Missing when the letter is not in the loaded list, e.g. opened from a notice. */
	item?: MailCase;
	/** Other letters in work from the same player to the same mailbox. */
	related?: MailCase[];
	owner?: string | null;
	team?: string | null;
	/** Opens straight on the full ticket form, e.g. after a drop on "open". */
	makeTicket?: boolean;
	onClose: () => void;
	/** Opens another ticket or letter of the player. */
	onOpen?: (id: string) => void;
	onNextAfterSend?: () => void;
	/** The next (1) or previous (-1) ticket on the board. */
	onStep?: (delta: 1 | -1) => void;
	/** Answers in one click: template, tags and status after sending. */
	quickReplies?: MailQuickReply[];
}) {
	const target = parseMailTicketId(id);
	const source = useZammad();
	const userId = useAuthStore((state) => state.session?.user.id);
	const client = useQueryClient();
	const notify = useActionToast();
	const letters = item ? [item, ...related] : [];
	const [threadId, setThreadId] = useState(target?.threadId ?? "");
	const current =
		letters.find((letter) => letter.threadId === threadId) ?? item;
	const boxId = target?.boxId ?? "";
	const boxes = useQuery({
		queryKey: ["mail-cases", "mailboxes"],
		queryFn: async ({ signal }) => (await mailService.list(signal)).mailboxes,
		staleTime: 60_000,
	});
	const tags = useQuery({
		queryKey: ["mail-cases", "tags"],
		queryFn: ({ signal }) => mailCasesService.tags(signal),
		staleTime: 60_000,
	});
	const templates = useQuery({
		queryKey: ["mail", "templates", boxId, "shared", "suggest"],
		queryFn: ({ signal }) =>
			mailService.templates(boxId, "shared", "", 0, signal),
		enabled: Boolean(boxId),
		staleTime: 5 * 60_000,
		retry: false,
	});
	const email = current?.player.email ?? "";
	const history = useQuery({
		queryKey: ["mail-cases", "player", email],
		queryFn: ({ signal }) =>
			mailCasesService.list({ status: "all", q: email, size: 20 }, signal),
		enabled: Boolean(email),
		staleTime: 60_000,
		retry: false,
	});
	const draftKey = inline ? id : undefined;
	const sendLock = useTicketSendLock(draftKey);
	const [draft, setDraft] = useTicketDraftValue<MailDraft | undefined>(
		draftKey ? `${draftKey}|mail` : undefined,
		undefined,
		Boolean,
	);
	const draftRef = useRef(draft);
	draftRef.current = draft;
	const [workingCopy, setWorkingCopy] = useTicketDraftValue<
		MailWorkingCopy | undefined
	>(draftKey ? `${draftKey}|mail-copy` : undefined, undefined, Boolean);
	const replyRegion = useRef<HTMLDivElement>(null);
	const scrollToNewReply = useRef(false);
	const [last, setLast] = useState<MailMessage>();
	const [threadLetters, setThreadLetters] = useState<MailMessage[]>([]);
	const viewport = useRef<HTMLDivElement>(null);
	const didRestore = useRef(false);
	const { get: getPosition, save: savePosition } = useTicketPosition(
		inline ? id : undefined,
	);
	useLayoutEffect(() => {
		if (
			!inline ||
			!viewport.current ||
			!threadLetters.length ||
			didRestore.current
		)
			return;
		const saved = getPosition();
		if (saved) restoreTicketPosition(viewport.current, saved);
		didRestore.current = true;
	}, [getPosition, inline, threadLetters]);
	const [making, setMaking] = useState(makeTicket);
	const created = useRef(false);
	const [managing, setManaging] = useState(false);
	const [status, setStatus] = useState<MailThreadStatus>();
	const [claimedThread, setClaimedThread] = useState<string>();
	const box = boxes.data?.find(({ id: candidate }) => candidate === boxId);
	const change = useMutation({
		mutationFn: (next: {
			status?: MailThreadStatus;
			assignee?: "me";
			expected?: null;
		}) => mailService.threadState(boxId, { id: threadId, ...next }),
		onSuccess: ({ state }, next) => {
			setStatus(state.status);
			if (next.assignee === "me") {
				setClaimedThread(threadId);
				notify(t("Обращение назначено на вас."));
			}
			void client.invalidateQueries({ queryKey: ["mail-cases"] });
		},
		onError: (error) => showErrorToast(error.message),
	});
	const address = current?.address ?? box?.address ?? "";
	const shown: MailThreadStatus =
		status ??
		(current ? (current.status === "new" ? "open" : current.status) : "open");
	// The player is whoever wrote to us: the last letter from outside the mailbox.
	const from =
		(last && !last.from.toLowerCase().includes(address.toLowerCase())
			? last.from
			: undefined) ??
		(current?.player.email
			? current.player.name
				? `${current.player.name} <${current.player.email}>`
				: current.player.email
			: "");
	const subject = current?.subject || last?.subject || "";
	const shownSubject = useContentTranslation(subject).text;
	// The answer carries the rating link when ratings are on (the server decides).
	const reply = () => {
		if (draft || !last || !box) return;
		scrollToNewReply.current = Boolean(inline);
		setDraft({ ...replyDraft(last, address), rate: true });
	};
	useEffect(() => {
		if (!draft || !scrollToNewReply.current) return;
		scrollToNewReply.current = false;
		replyRegion.current?.scrollIntoView({ block: "start" });
	}, [draft]);
	// What to do once the quick answer is sent: its tags and status.
	const [afterSend, setAfterSend] = useTicketDraftValue<
		MailQuickReply | undefined
	>(draftKey ? `${draftKey}|after-send` : undefined, undefined, Boolean);
	const writers = useDrafting(boxId, threadId, Boolean(draft));
	const quick = quickReplies.filter((item) =>
		templates.data?.templates.some(({ id }) => id === item.templateId),
	);
	const aiDraft = useMutation({
		mutationFn: async () => {
			if (!last) throw new Error(t("Письмо ещё загружается."));
			const { settings } = answerAssistantService.load();
			const result = await answerAssistantService.generateReadyAnswer({
				purpose: "composer",
				customerMessage: plainMailBody(last).slice(0, 6000),
				context: [
					`${t("Тема")}: ${subject}`,
					...others
						.slice(0, 5)
						.map((other) => `${other.label}: ${other.title}`),
				].join("\n"),
				settings: {
					...settings,
					aiEnabled: true,
					language: translatorService.detectLanguage(plainMailBody(last)),
				},
				glossary: [],
				memory: [],
			});
			return result;
		},
		onSuccess: (result) => {
			if (!last || !box || draftRef.current) return;
			if (result.warning) showErrorToast(translateMessage(result.warning));
			setDraft({
				...replyDraft(last, address),
				text: result.answer,
				rate: true,
			});
		},
		onError: (error) => showErrorToast(error.message),
	});
	const suggested = useMemo(
		() =>
			suggestTemplates(
				`${subject} ${current?.snippet ?? ""} ${last?.text ?? ""}`,
				templates.data?.templates ?? [],
			),
		[subject, current?.snippet, last?.text, templates.data],
	);
	const applyQuick = (item: MailQuickReply) => {
		const summary = templates.data?.templates.find(
			({ id }) => id === item.templateId,
		);
		if (!summary) return;
		void applyTemplate(summary, item);
	};
	const finishQuick = async (item: MailQuickReply, skipStatus = false) => {
		if (!current) return;
		try {
			if (item.tagIds.some((tag) => !current.tags.includes(tag)))
				await mailCasesService.setTags(boxId, current.threadId, [
					...new Set([...current.tags, ...item.tagIds]),
				]);
			if (!skipStatus && item.statusAfter)
				await mailService.threadState(boxId, {
					id: current.threadId,
					status: item.statusAfter,
				});
			if (!skipStatus && item.statusAfter) setStatus(item.statusAfter);
		} catch (error) {
			showErrorToast((error as Error).message);
		}
	};
	const applyTemplate = async (
		summary: MailTemplateSummary,
		quickAction?: MailQuickReply,
	) => {
		if (!last || !box || draftRef.current) return;
		try {
			const template = await mailService.template(boxId, "shared", summary.id);
			if (draftRef.current) return;
			setAfterSend(quickAction);
			const base = replyDraft(last, address);
			const filled = fillMailTemplate(template, mailRecipientContext(base.to));
			setDraft({
				...base,
				text: filled.body,
				html: filled.html ?? undefined,
				rate: true,
			});
		} catch (error) {
			showErrorToast((error as Error).message);
		}
	};
	const others = [
		...(history.data?.cases ?? [])
			.filter(
				(other) =>
					!letters.some((letter) => letter.threadId === other.threadId),
			)
			.map((other) => ({
				id: mailTicketId(other.boxId, other.threadId),
				label: `${t("Письмо")} #${other.number}`,
				title: other.subject || t("Без темы"),
				at: other.lastInboundAt ?? other.receivedAt,
			})),
		...source.tickets
			.filter(
				(ticket) =>
					email && ticket.customer.email.toLowerCase() === email.toLowerCase(),
			)
			.map((ticket) => ({
				id: ticket.id,
				label: `#${ticket.number}`,
				title: ticket.title,
				at: ticket.updatedAt,
			})),
	]
		.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
		.slice(0, 8);

	// Keys for the whole letter: answer, ticket, status and the next letter without the mouse.
	const busy = Boolean(draft) || making || managing;
	const keys = useRef({ reply, busy, onStep, setMaking, change });
	keys.current = { reply, busy, onStep, setMaking, change };
	useEffect(() => {
		const press = (event: KeyboardEvent) => {
			const now = keys.current;
			if (now.busy || event.ctrlKey || event.metaKey || event.altKey) return;
			if (typing(event.target)) return;
			const key = event.code;
			if (key === "KeyR") now.reply();
			else if (key === "KeyT") now.setMaking(true);
			else if (key === "KeyC") now.change.mutate({ status: "closed" });
			else if (key === "KeyP") now.change.mutate({ status: "pending" });
			else if (key === "KeyJ") now.onStep?.(1);
			else if (key === "KeyK") now.onStep?.(-1);
			else return;
			event.preventDefault();
		};
		window.addEventListener("keydown", press);
		return () => window.removeEventListener("keydown", press);
	}, []);

	const composer = draft && box && (
		<MailComposer
			key={`${userId ?? ""}:${box.id}`}
			box={box}
			userId={userId}
			draft={draft}
			inline={inline}
			workingCopy={workingCopy}
			onWorkingCopy={inline ? setWorkingCopy : undefined}
			canTakeNext={Boolean(onNextAfterSend)}
			draftBusy={inline && sendLock.pending}
			beforeSend={inline ? sendLock.begin : undefined}
			afterSend={inline ? sendLock.end : undefined}
			playerText={last?.text || current?.snippet}
			onClose={() => {
				setDraft(undefined);
				setWorkingCopy(undefined);
				setAfterSend(undefined);
			}}
			onActionDone={async (message, action) => {
				notify(message);
				setDraft(undefined);
				setWorkingCopy(undefined);
				setAfterSend(undefined);
				const explicitStatus =
					action === "send-wait"
						? "pending"
						: action === "send-close"
							? "closed"
							: undefined;
				if (action.startsWith("send") && afterSend)
					await finishQuick(afterSend, Boolean(explicitStatus));
				if (explicitStatus) {
					try {
						const result = await mailService.threadState(boxId, {
							id: draft.threadId ?? threadId,
							status: explicitStatus,
						});
						setStatus(result.state.status);
					} catch {
						showErrorToast(
							t("Письмо отправлено, но статус изменить не удалось."),
						);
					}
				}
				void client.invalidateQueries({ queryKey: ["mail-cases"] });
				void client.invalidateQueries({
					queryKey: ["mail", "thread", boxId, threadId],
				});
				if (action === "send-next") onNextAfterSend?.();
			}}
		/>
	);
	const canClaim = Boolean(
		userId &&
			current &&
			!current.assigneeId &&
			current.threadId !== claimedThread &&
			shown === "open",
	);
	const canReply = Boolean(last && box && !draft);
	const step = current ? mailNextStep(shown, deadline, now) : null;
	const handoff = current
		? ticketHandoff({
				number: current.number,
				title: subject,
				status: mailCaseLabels[shown],
			})
		: null;
	if (!target) return null;
	return (
		<TicketFrame
			title={
				current
					? `${t("Письмо")} #${current.number} · ${shownSubject || t("Без темы")}`
					: shownSubject || t("Письмо игрока")
			}
			inline={inline}
			scrollRef={viewport}
			onScroll={() => {
				if (inline && didRestore.current && viewport.current)
					savePosition(viewport.current);
			}}
			copy={
				inline && handoff
					? { number: current?.number, summary: handoff }
					: undefined
			}
			onClose={onClose}
			variant="mail-ticket-zoom"
		>
			<div className="zammad-zoom-grid">
				<div className="zammad-conversation">
					{inline && (
						<div className="ticket-mail-primary">
							<div className="ticket-mail-actions-row">
								{canClaim && (
									<Button
										size="small"
										variant="primary"
										disabled={change.isPending}
										onClick={() =>
											change.mutate({ assignee: "me", expected: null })
										}
									>
										{t("Взять себе")}
									</Button>
								)}
								<Button
									size="small"
									variant={canClaim ? "secondary" : "primary"}
									disabled={!canReply}
									onClick={reply}
									title="R"
								>
									<Reply size={14} aria-hidden="true" />
									{t("Ответить игроку · Почта")}
								</Button>
							</div>
							{step && <TicketNextStep step={step} />}
						</div>
					)}
					{letters.length > 1 && (
						<div
							className="zammad-view-tabs mail-ticket-threads"
							role="tablist"
							aria-label={t("Письма игрока")}
						>
							{letters.map((letter) => (
								<button
									key={letter.threadId}
									type="button"
									role="tab"
									aria-selected={letter.threadId === threadId}
									title={letter.subject}
									onClick={() => {
										if (inline && onOpen) {
											onOpen(mailTicketId(boxId, letter.threadId));
											return;
										}
										setThreadId(letter.threadId);
										setStatus(undefined);
										setLast(undefined);
										setThreadLetters([]);
									}}
								>
									#{letter.number} ·{" "}
									{letter.subject ? (
										<TranslatedText text={letter.subject} />
									) : (
										t("Без темы")
									)}
								</button>
							))}
						</div>
					)}
					<MailMessages
						key={threadId}
						workspace={inline}
						box={boxId}
						address={address}
						threadId={threadId}
						onCompose={(next) => {
							if (!draftRef.current) setDraft(next);
						}}
						onLoaded={(messages) => {
							setThreadLetters(messages);
							const lastIn =
								[...messages]
									.reverse()
									.find(
										(message) =>
											!message.from
												.toLowerCase()
												.includes(address.toLowerCase()),
									) ?? messages.at(-1);
							setLast(lastIn);
						}}
					/>
					<div className="zammad-composer mail-ticket-actions">
						{writers.length > 0 && (
							<p className="mail-ticket-writers" role="status">
								<PenLine size={13} aria-hidden="true" />
								{t("Сейчас отвечает: {names}", {
									names: writers.map((writer) => writer.name).join(", "),
								})}
							</p>
						)}
						{quick.length > 0 && (
							<div
								className="mail-ticket-suggest"
								role="group"
								aria-label={t("Быстрые ответы")}
							>
								<Zap size={13} aria-hidden="true" />
								<span className="ticket-muted">{t("Быстрые ответы:")}</span>
								{quick.map((item) => (
									<button
										key={item.id}
										type="button"
										className="mail-ticket-suggestion"
										data-quick="true"
										disabled={Boolean(draft) || !last || !box}
										title={[
											item.tagIds.length
												? t("Теги: {count}", { count: item.tagIds.length })
												: "",
											item.statusAfter
												? t("После отправки: {status}", {
														status: mailCaseLabels[item.statusAfter],
													})
												: "",
										]
											.filter(Boolean)
											.join(" · ")}
										onClick={() => applyQuick(item)}
									>
										<TranslatedText text={item.name} />
									</button>
								))}
							</div>
						)}
						{suggested.length > 0 && (
							<div
								className="mail-ticket-suggest"
								role="group"
								aria-label={t("Подходящие шаблоны")}
							>
								<Sparkles size={13} aria-hidden="true" />
								<span className="ticket-muted">{t("Подходящие шаблоны:")}</span>
								{suggested.map((template) => (
									<button
										key={template.id}
										type="button"
										className="mail-ticket-suggestion"
										disabled={Boolean(draft) || !last || !box}
										onClick={() => void applyTemplate(template)}
									>
										<TranslatedText text={template.title} />
									</button>
								))}
							</div>
						)}
						{!inline && (
							<Button
								variant="primary"
								size="small"
								disabled={Boolean(draft) || !last || !box}
								onClick={reply}
								title="R"
							>
								<Reply size={14} aria-hidden="true" /> {t("Ответить игроку")}
							</Button>
						)}
						<Button
							variant="secondary"
							size="small"
							disabled={Boolean(draft) || !last || !box || aiDraft.isPending}
							onClick={() => aiDraft.mutate()}
						>
							<Sparkles size={14} aria-hidden="true" />{" "}
							{aiDraft.isPending ? t("Готовлю черновик…") : t("Черновик ИИ")}
						</Button>
						<Button
							variant="secondary"
							size="small"
							disabled={Boolean(draft) || !box}
							onClick={() =>
								setDraft({
									...emptyMailDraft,
									to: current?.player.email ?? "",
									subject: /^re:/i.test(subject)
										? subject
										: subject
											? `Re: ${subject}`
											: "",
									threadId,
								})
							}
						>
							<Mail size={14} aria-hidden="true" /> {t("Новое письмо игроку")}
						</Button>
						<span className="mail-ticket-keys ticket-muted">
							<Keyboard size={13} aria-hidden="true" />
							{t(
								"R ответить · T полный тикет · P ждём игрока · C закрыть · J/K следующее/предыдущее",
							)}
						</span>
					</div>
					{inline && composer && <div ref={replyRegion}>{composer}</div>}
				</div>
				<TicketDetails inline={inline}>
					<section className="zammad-side-card" aria-label={t("Тикет")}>
						<Field label={t("Статус")}>
							<select
								className="ui-input w-full"
								value={shown}
								disabled={change.isPending}
								onChange={(event) =>
									change.mutate({
										status: event.target.value as MailThreadStatus,
									})
								}
							>
								<option value="open">{mailCaseLabels.new}</option>
								<option value="pending">{mailCaseLabels.pending}</option>
								<option value="closed">{mailCaseLabels.closed}</option>
							</select>
						</Field>
						<div className="mail-ticket-owner">
							<span className="ticket-muted">{t("Ответственный")}</span>
							<strong className="mail-ticket-owner-name">
								<UserRound size={13} aria-hidden="true" />
								{owner ?? t("Не назначен")}
							</strong>
							{!inline && current?.assigneeId !== userId && (
								<button
									type="button"
									className="stats-person-reset"
									disabled={change.isPending}
									onClick={() => change.mutate({ assignee: "me" })}
								>
									{t("Взять себе")}
								</button>
							)}
						</div>
						<Field label={t("Ящик")}>
							<p className="mail-ticket-box">
								{address || "—"}
								{team && (
									<span className="ticket-muted">
										{" "}
										· {t("команда {team}", { team })}
									</span>
								)}
							</p>
						</Field>
						{current && (
							<div className="mail-ticket-tags">
								<span className="ticket-muted">{t("Теги")}</span>
								<MailCaseTags
									box={current.boxId}
									threadId={current.threadId}
									value={current.tags}
									tags={tags.data?.tags ?? []}
									canManage={Boolean(tags.data?.canManage)}
									onManage={() => setManaging(true)}
								/>
							</div>
						)}
						<Button
							variant="secondary"
							size="small"
							onClick={() => setMaking(true)}
							title="T"
						>
							<TicketIcon size={14} aria-hidden="true" />{" "}
							{t("Сделать полным тикетом")}
						</Button>
					</section>
					{/* Above the player: the player's card fills in from several
					    sources and would push the deadlines down as it grows. */}
					{current && (
						<section className="zammad-side-card" aria-label={t("Сроки")}>
							<h4>{t("Сроки")}</h4>
							<dl className="mail-ticket-times">
								<dt>{t("Пришло")}</dt>
								<dd>{when(current.receivedAt)}</dd>
								<dt>{t("Первый ответ")}</dt>
								<dd>{when(current.firstReplyAt)}</dd>
								<dt>{t("Писем от игрока")}</dt>
								<dd>{current.inbound}</dd>
								<dt>{t("Наших ответов")}</dt>
								<dd>{current.replies}</dd>
							</dl>
						</section>
					)}
					<section className="zammad-side-card" aria-label={t("Игрок")}>
						<h4>{t("Игрок")}</h4>
						<p className="mail-ticket-player">
							<strong>
								{current?.player.name ?? current?.player.email ?? "—"}
							</strong>
							{current?.player.name && current.player.email && (
								<span className="ticket-muted">{current.player.email}</span>
							)}
						</p>
						{from && (
							<MailPlayerCard box={boxId} threadId={threadId} from={from} />
						)}
						<BackofficeCard email={current?.player.email} />
						{others.length > 0 && (
							<div className="mail-ticket-history">
								<span className="ticket-muted">{t("Раньше писал")}</span>
								<ul>
									{others.map((other) => (
										<li key={other.id}>
											<button
												type="button"
												disabled={!onOpen}
												onClick={() => onOpen?.(other.id)}
											>
												<strong>{other.label}</strong>{" "}
												<TranslatedText text={other.title} />
											</button>
										</li>
									))}
								</ul>
							</div>
						)}
					</section>
				</TicketDetails>
			</div>
			{!inline && composer}
			{making && (
				<CreateTicketDialog
					sourceKind="mail"
					source={{
						mailboxId: boxId,
						threadId,
						subject: subject.slice(0, 300),
						address,
					}}
					player={mailPlayer(from)}
					title={subject.slice(0, 200)}
					candidates={mailCandidates(threadLetters, address)}
					onClose={() => {
						setMaking(false);
						if (created.current) onClose();
					}}
					onCreated={async () => {
						created.current = true;
						// The team works on the full ticket now: the letter leaves the queue.
						// A new letter from the player brings it back.
						await mailService
							.threadState(boxId, { id: threadId, status: "closed" })
							.catch(() => undefined);
						void client.invalidateQueries({ queryKey: ["mail-cases"] });
					}}
				/>
			)}
			{managing && (
				<MailTagManager
					tags={tags.data?.tags ?? []}
					onClose={() => setManaging(false)}
				/>
			)}
		</TicketFrame>
	);
}

/** Tells colleagues that this person is writing an answer, and returns who else is. */
function useDrafting(box: string, threadId: string, writing: boolean) {
	const [writers, setWriters] = useState<{ id: string; name: string }[]>([]);
	useEffect(() => {
		if (!box || !threadId) return;
		let stopped = false;
		const tell = (active: boolean) =>
			mailCasesService
				.drafting(box, threadId, active)
				.then(({ writers: found }) => !stopped && setWriters(found ?? []))
				.catch(() => undefined);
		void tell(writing);
		const timer = window.setInterval(() => void tell(writing), 20_000);
		return () => {
			stopped = true;
			window.clearInterval(timer);
			if (writing)
				void mailCasesService
					.drafting(box, threadId, false)
					.catch(() => undefined);
		};
	}, [box, threadId, writing]);
	return writers;
}
