import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ticket as TicketIcon, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { CreateTicketDialog } from "@/features/tickets/CreateTicketDialog";
import {
	type MailPlayerCard,
	type MailThreadState,
	type MailThreadStateChange,
	type MailThreadStatus,
	mailService,
} from "@/services/mail.service";
import { t } from "@/shared/i18n";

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
	const [picking, setPicking] = useState(false);
	const [ticketOpen, setTicketOpen] = useState(false);
	// The player card may already know the login from chats.
	const ticketPlayer = (from: string) => {
		const player = mailPlayer(from);
		const login = client.getQueryData<MailPlayerCard>(
			mailPlayerKey(box, threadId, player.email),
		)?.contact?.login;
		return login ? { ...player, login } : player;
	};
	const initialStatus = initial?.status;
	const initialAssignee = initial?.assignee?.id;
	// The list refetches after every change; follow it when another agent moves the thread.
	// biome-ignore lint/correctness/useExhaustiveDependencies: compare by value, not by object identity
	useEffect(() => {
		if (initial) setState(initial);
	}, [initialStatus, initialAssignee]);
	const assignees = useQuery({
		queryKey: ["mail", "assignees", box],
		queryFn: ({ signal }) => mailService.assignees(box, signal),
		enabled: picking,
		staleTime: 5 * 60_000,
	});
	const change = useMutation({
		mutationFn: (next: Omit<MailThreadStateChange, "id">) =>
			mailService.threadState(box, { id: threadId, ...next }),
		onSuccess: ({ state: saved }) => {
			setState(saved);
			void client.invalidateQueries({ queryKey: ["mail", "folder", box] });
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
			<span className="mail-owner-who" data-mine={mine}>
				<UserRound size={13} aria-hidden="true" />
				{state.assignee
					? mine
						? t("Письмо ведёте вы")
						: t("Ведёт: {name}", { name: state.assignee.name })
					: t("Без исполнителя")}
			</span>
			{!mine && (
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
			{picking ? (
				<select
					className="mail-owner-select"
					// biome-ignore lint/a11y/noAutofocus: the list opens on the agent's own click
					autoFocus
					value=""
					aria-label={t("Передать письмо")}
					onBlur={() => setPicking(false)}
					onChange={(event) => {
						const value = event.target.value;
						setPicking(false);
						if (value)
							change.mutate({
								assignee: value === "none" ? null : value,
								expected,
							});
					}}
				>
					<option value="">
						{assignees.isPending
							? t("Загружаем сотрудников…")
							: assignees.error
								? t("Не удалось загрузить список")
								: t("Кому передать")}
					</option>
					{assignees.data?.assignees
						.filter(({ id }) => id !== state.assignee?.id)
						.map(({ id, name }) => (
							<option key={id} value={id}>
								{id === userId ? t("{name} (вы)", { name }) : name}
							</option>
						))}
					{state.assignee && (
						<option value="none">{t("Снять исполнителя")}</option>
					)}
				</select>
			) : (
				<button
					type="button"
					className="mail-button"
					data-mail-hotkey="transfer"
					title={t("Передать коллеге (Alt + T)")}
					disabled={change.isPending}
					onClick={() => setPicking(true)}
				>
					{t("Передать")}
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
					onClick={() => setTicketOpen(true)}
				>
					<TicketIcon size={13} aria-hidden="true" /> {t("Тикет")}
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
					onClose={() => setTicketOpen(false)}
				/>
			)}
			{change.error && (
				<p role="alert" className="mail-error mail-owner-error">
					{change.error.message}
				</p>
			)}
		</div>
	);
}
