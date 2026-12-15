import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, Reply, Ticket as TicketIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Button, Field } from "@/components/ui";
import { emptyMailDraft, MailComposer } from "@/features/mail/MailComposer";
import { MailPlayerCard } from "@/features/mail/MailPlayerCard";
import { MailMessages, replyDraft } from "@/features/mail/MailThread";
import { mailPlayer } from "@/features/mail/MailThreadOwner";
import {
	MailCaseTags,
	MailTagManager,
} from "@/features/mail-cases/MailCaseTags";
import { CreateTicketDialog } from "@/features/tickets/CreateTicketDialog";
import {
	type MailDraft,
	type MailMessage,
	type MailThreadStatus,
	mailService,
} from "@/services/mail.service";
import {
	type MailCase,
	type MailCaseStatus,
	mailCasesService,
} from "@/services/mail-cases.service";
import { showErrorToast } from "@/shared/errors/error-toasts";
import { useActionToast } from "@/shared/hooks/useActionToast";
import { localeTag, t } from "@/shared/i18n";
import { BaseModal } from "@/shared/modals/BaseModal";
import { useAuthStore } from "@/store/auth.store";
import { can } from "../../../shared/access.js";
import type { ZammadState, ZammadTicket } from "./zammad-mock";
import "../mail/mail.css";
import "../mail-cases/mail-cases.css";

/** A player's letter shown among the tickets: it opens as a ticket and is answered by mail. */
export type MailTicket = ZammadTicket & { mail: MailCase };

const prefix = "mail:";
export const mailTicketId = (boxId: string, threadId: string) =>
	`${prefix}${boxId}:${threadId}`;
export const isMailTicketId = (id: string) => id.startsWith(prefix);
function parseMailTicketId(id: string) {
	const [boxId, threadId] = id.slice(prefix.length).split(":");
	return boxId && threadId ? { boxId, threadId } : null;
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
	states: { id: string }[],
): ZammadState {
	if (status === "pending")
		return (
			states.find((state) => state.id.startsWith("pending"))?.id ??
			"pending reminder"
		);
	if (status === "closed") return "closed";
	return "new";
}

/** Where a letter goes when it is dropped on a board column; null: it becomes a full ticket. */
export function mailStatusFor(state: ZammadState): MailThreadStatus | null {
	if (state.startsWith("pending")) return "pending";
	if (state === "closed") return "closed";
	if (state === "new") return "open";
	return null;
}

export function mailTicket(
	item: MailCase,
	states: { id: string }[],
	tagNames: Map<string, string>,
): MailTicket {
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
		owner: null,
		customer: {
			name: item.player.name ?? item.player.email ?? t("Отправитель не указан"),
			email: item.player.email ?? "",
		},
		channel: "email",
		tags: item.tags.flatMap((id) => tagNames.get(id) ?? []),
		createdAt: item.receivedAt,
		updatedAt: item.lastInboundAt ?? item.receivedAt,
		escalationAt: null,
		pendingUntil: null,
		articles: [],
		articleCount: item.inbound + item.replies,
		mail: item,
	};
}

/**
 * Players' letters as tickets, for whoever works with at least one mailbox.
 * Letters still in work come all at once; "all" adds the latest closed ones.
 */
export function useMailTickets({
	all,
	query,
	states,
}: {
	all: boolean;
	query: string;
	states: { id: string }[];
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
	const list = useQuery({
		queryKey: ["mail-cases", "tickets", status, q],
		queryFn: ({ signal }) =>
			mailCasesService.list({ status, q, size: 200 }, signal),
		enabled,
		placeholderData: (previous) => previous,
		refetchInterval: 15_000,
		retry: false,
	});
	const tags = useQuery({
		queryKey: ["mail-cases", "tags"],
		queryFn: ({ signal }) => mailCasesService.tags(signal),
		enabled: enabled && list.data?.ready !== false,
		staleTime: 60_000,
	});
	const tagNames = useMemo(
		() => new Map((tags.data?.tags ?? []).map((tag) => [tag.id, tag.name])),
		[tags.data],
	);
	const tickets = useMemo(
		() =>
			(list.data?.ready === false ? [] : (list.data?.cases ?? [])).map((item) =>
				mailTicket(item, states, tagNames),
			),
		[list.data, states, tagNames],
	);
	return {
		enabled: enabled && list.data?.ready !== false,
		tickets,
		mailboxes: boxes.data ?? [],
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

/**
 * A player's letter opened like any ticket: the letters on the left with a reply
 * from our mailbox (templates, signatures, files), status, tags and the player on
 * the right, and a full ticket for another team when the letter needs one.
 */
export function MailTicketZoom({
	id,
	item,
	makeTicket = false,
	onClose,
}: {
	id: string;
	/** Opens straight on the full ticket form, e.g. after a drop on "open". */
	makeTicket?: boolean;
	/** Missing when the letter is not in the loaded list, e.g. opened from a notice. */
	item?: MailCase;
	onClose: () => void;
}) {
	const target = parseMailTicketId(id);
	const userId = useAuthStore((state) => state.session?.user.id);
	const client = useQueryClient();
	const notify = useActionToast();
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
	const [draft, setDraft] = useState<MailDraft>();
	const [last, setLast] = useState<MailMessage>();
	const [making, setMaking] = useState(makeTicket);
	const created = useRef(false);
	const [managing, setManaging] = useState(false);
	const [status, setStatus] = useState<MailThreadStatus>();
	const box = boxes.data?.find(({ id: boxId }) => boxId === target?.boxId);
	const change = useMutation({
		mutationFn: (next: MailThreadStatus) =>
			mailService.threadState(target?.boxId ?? "", {
				id: target?.threadId ?? "",
				status: next,
			}),
		onSuccess: ({ state }) => {
			setStatus(state.status);
			void client.invalidateQueries({ queryKey: ["mail-cases"] });
		},
		onError: (error) => showErrorToast(error.message),
	});
	if (!target) return null;
	const address = item?.address ?? box?.address ?? "";
	const shown: MailThreadStatus =
		status ?? (item ? (item.status === "new" ? "open" : item.status) : "open");
	// The player is whoever wrote to us: the last letter from outside the mailbox.
	const from =
		(last && !last.from.toLowerCase().includes(address.toLowerCase())
			? last.from
			: undefined) ??
		(item?.player.email
			? item.player.name
				? `${item.player.name} <${item.player.email}>`
				: item.player.email
			: "");
	const subject = item?.subject || last?.subject || "";
	return (
		<BaseModal
			title={
				item
					? `${t("Письмо")} #${item.number} · ${subject || t("Без темы")}`
					: subject || t("Письмо игрока")
			}
			size="xl"
			placement="right"
			onClose={onClose}
			className="zammad-zoom mail-ticket-zoom"
		>
			<div className="zammad-zoom-grid">
				<div className="zammad-conversation">
					<MailMessages
						box={target.boxId}
						address={address}
						threadId={target.threadId}
						onCompose={setDraft}
						onLoaded={(messages) => {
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
						<Button
							variant="primary"
							size="small"
							disabled={!last || !box}
							onClick={() => last && setDraft(replyDraft(last, address))}
						>
							<Reply size={14} aria-hidden="true" /> {t("Ответить игроку")}
						</Button>
						<Button
							variant="secondary"
							size="small"
							disabled={!box}
							onClick={() =>
								setDraft({
									...emptyMailDraft,
									to: item?.player.email ?? "",
									subject: /^re:/i.test(subject)
										? subject
										: subject
											? `Re: ${subject}`
											: "",
									threadId: target.threadId,
								})
							}
						>
							<Mail size={14} aria-hidden="true" /> {t("Новое письмо игроку")}
						</Button>
					</div>
				</div>
				<aside className="zammad-side">
					<section className="zammad-side-card" aria-label={t("Тикет")}>
						<Field label={t("Статус")}>
							<select
								className="ui-input w-full"
								value={shown}
								disabled={change.isPending}
								onChange={(event) =>
									change.mutate(event.target.value as MailThreadStatus)
								}
							>
								<option value="open">{mailCaseLabels.new}</option>
								<option value="pending">{mailCaseLabels.pending}</option>
								<option value="closed">{mailCaseLabels.closed}</option>
							</select>
						</Field>
						<Field label={t("Ящик")}>
							<p className="mail-ticket-box">{address || "—"}</p>
						</Field>
						{item && (
							<div className="mail-ticket-tags">
								<span className="ticket-muted">{t("Теги")}</span>
								<MailCaseTags
									box={item.boxId}
									threadId={item.threadId}
									value={item.tags}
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
						>
							<TicketIcon size={14} aria-hidden="true" />{" "}
							{t("Сделать полным тикетом")}
						</Button>
					</section>
					<section className="zammad-side-card" aria-label={t("Игрок")}>
						<h4>{t("Игрок")}</h4>
						<p className="mail-ticket-player">
							<strong>{item?.player.name ?? item?.player.email ?? "—"}</strong>
							{item?.player.name && item.player.email && (
								<span className="ticket-muted">{item.player.email}</span>
							)}
						</p>
						{from && (
							<MailPlayerCard
								box={target.boxId}
								threadId={target.threadId}
								from={from}
							/>
						)}
					</section>
					{item && (
						<section className="zammad-side-card" aria-label={t("Сроки")}>
							<h4>{t("Сроки")}</h4>
							<dl className="mail-ticket-times">
								<dt>{t("Пришло")}</dt>
								<dd>{when(item.receivedAt)}</dd>
								<dt>{t("Первый ответ")}</dt>
								<dd>{when(item.firstReplyAt)}</dd>
								<dt>{t("Писем от игрока")}</dt>
								<dd>{item.inbound}</dd>
								<dt>{t("Наших ответов")}</dt>
								<dd>{item.replies}</dd>
							</dl>
						</section>
					)}
				</aside>
			</div>
			{draft && box && (
				<MailComposer
					key={`${userId ?? ""}:${box.id}`}
					box={box}
					userId={userId}
					draft={draft}
					onClose={() => setDraft(undefined)}
					onDone={(message) => {
						notify(message);
						setDraft(undefined);
						void client.invalidateQueries({ queryKey: ["mail-cases"] });
						void client.invalidateQueries({
							queryKey: ["mail", "thread", target.boxId, target.threadId],
						});
					}}
				/>
			)}
			{making && (
				<CreateTicketDialog
					sourceKind="mail"
					source={{
						mailboxId: target.boxId,
						threadId: target.threadId,
						subject: subject.slice(0, 300),
						address,
					}}
					player={mailPlayer(from)}
					title={subject.slice(0, 200)}
					onClose={() => {
						setMaking(false);
						if (created.current) onClose();
					}}
					onCreated={async () => {
						created.current = true;
						// The team works on the full ticket now: the letter leaves the queue.
						// A new letter from the player brings it back.
						await mailService
							.threadState(target.boxId, {
								id: target.threadId,
								status: "closed",
							})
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
		</BaseModal>
	);
}
