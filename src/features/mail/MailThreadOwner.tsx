import {
	type InfiniteData,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { Ticket as TicketIcon, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { CreateTicketDialog } from "@/features/tickets/CreateTicketDialog";
import {
	type MailMessage,
	type MailPlayerCard,
	type MailThreadState,
	type MailThreadStateChange,
	type MailThreadStatus,
	mailService,
} from "@/services/mail.service";
import { ErrorToast } from "@/shared/errors/error-toasts";
import { t } from "@/shared/i18n";
import { mailCandidates } from "./mail-quotes";

export const mailStatusLabels: Record<MailThreadStatus, string> = {
	open: t("Открыто"),
	pending: t("Ждём клиента"),
	closed: t("Закрыто"),
};

/** "Name <email>" → the player's email and name. */
export function mailPlayer(from: string) {
	const parts = /^(.*?)\s*<([^<>]+)>$/.exec(from.trim());
	const email = (parts?.[2] ?? from).trim().toLowerCase();
	const name = parts?.[1].trim().replace(/^"|"$/g, "");
	return {
		...(email.includes("@") ? { email } : {}),
		...(name ? { name } : {}),
	};
}

export const mailPlayerKey = (box: string, threadId: string, email = "") => [
	"mail",
	"player",
	box,
	threadId,
	email,
];

/**
 * Who leads a letter ("Взять в работу", "Ведёт", the "Мои" queue) is hidden for now:
 * the team replies from shared mailboxes and only needs to see who sent a reply.
 * Flip it back to bring the assignment UI back; the server side stays as is.
 */
export const mailAssigneesShown = false;

const freeThread: MailThreadState = { status: "open", assignee: null };

/** Who leads the thread and its queue status, shown above the messages. */
export function MailThreadOwner({
	box,
	threadId,
	initial,
	userId,
	ticket,
}: {
	box: string;
	threadId: string;
	/** Letter data for a new ticket: the sender becomes the player. */
	ticket?: { from: string; subject: string; address: string };
	initial?: MailThreadState;
	userId?: string;
}) {
	const client = useQueryClient();
	const [state, setState] = useState<MailThreadState>(initial ?? freeThread);
	const [ticketOpen, setTicketOpen] = useState(false);
	// The player card may already know the login from chats.
	const ticketPlayer = (from: string) => {
		const player = mailPlayer(from);
		const login = client.getQueryData<MailPlayerCard>(
			mailPlayerKey(box, threadId, player.email),
		)?.contact?.login;
		return login ? { ...player, login } : player;
	};
	// The letters already shown in the thread, oldest first, to attach to a ticket.
	const threadLetters = () => {
		const pages =
			client.getQueryData<InfiniteData<{ messages: MailMessage[] }>>([
				"mail",
				"thread",
				box,
				threadId,
			])?.pages ?? [];
		return [
			...new Map(
				pages
					.slice()
					.reverse()
					.flatMap(({ messages }) =>
						messages.map((message) => [message.id, message] as const),
					),
			).values(),
		];
	};
	const initialStatus = initial?.status;
	const initialAssignee = initial?.assignee?.id;
	// The list refetches after every change; follow it when another agent moves the thread.
	// biome-ignore lint/correctness/useExhaustiveDependencies: compare by value, not by object identity
	useEffect(() => {
		if (initial) setState(initial);
	}, [initialStatus, initialAssignee]);
	const change = useMutation({
		mutationFn: (next: Omit<MailThreadStateChange, "id">) =>
			mailService.threadState(box, { id: threadId, ...next }),
		onSuccess: ({ state: saved }) => {
			setState(saved);
			void client.invalidateQueries({ queryKey: ["mail", "folder", box] });
			// The same status drives the case on the Tickets page.
			void client.invalidateQueries({ queryKey: ["mail-cases"] });
		},
		onError: (error) => {
			const current = (error as { state?: MailThreadState }).state;
			if (current) setState(current);
			void client.invalidateQueries({ queryKey: ["mail", "folder", box] });
		},
	});
	const mine = Boolean(userId) && state.assignee?.id === userId;
	const expected = state.assignee?.id ?? null;
	return (
		<div className="mail-owner" role="group" aria-label={t("Работа с письмом")}>
			{mailAssigneesShown && (
				<span className="mail-owner-who" data-mine={mine}>
					<UserRound size={13} aria-hidden="true" />
					{state.assignee
						? mine
							? t("Письмо ведёте вы")
							: t("Ведёт: {name}", { name: state.assignee.name })
						: t("Без исполнителя")}
				</span>
			)}
			{mailAssigneesShown && !mine && (
				<button
					type="button"
					className="mail-button"
					data-mail-hotkey="take"
					title="Alt + A"
					disabled={change.isPending}
					onClick={() => change.mutate({ assignee: "me", expected })}
				>
					{state.assignee ? t("Забрать себе") : t("Взять в работу")}
				</button>
			)}
			<select
				className="mail-owner-select"
				value={state.status}
				disabled={change.isPending}
				aria-label={t("Статус письма")}
				onChange={(event) =>
					change.mutate({ status: event.target.value as MailThreadStatus })
				}
			>
				{(Object.keys(mailStatusLabels) as MailThreadStatus[]).map((status) => (
					<option key={status} value={status}>
						{mailStatusLabels[status]}
					</option>
				))}
			</select>
			{ticket && (
				<button
					type="button"
					className="mail-button"
					data-mail-hotkey="ticket"
					title={t("Создать тикет для команды (Alt + K)")}
					aria-label={t("Тикет")}
					onClick={() => setTicketOpen(true)}
				>
					<TicketIcon size={13} aria-hidden="true" />
					<span className="mail-tool-text">{t("Тикет")}</span>
				</button>
			)}
			{ticket && ticketOpen && (
				<CreateTicketDialog
					sourceKind="mail"
					source={{
						mailboxId: box,
						threadId,
						subject: ticket.subject.slice(0, 300),
						address: ticket.address,
					}}
					player={ticketPlayer(ticket.from)}
					title={ticket.subject.slice(0, 200)}
					candidates={mailCandidates(threadLetters(), ticket.address)}
					onClose={() => setTicketOpen(false)}
				/>
			)}
			<ErrorToast message={change.error ? change.error.message : undefined} />
		</div>
	);
}
