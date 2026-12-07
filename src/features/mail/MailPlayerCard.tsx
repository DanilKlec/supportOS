import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
	ChevronDown,
	History,
	MessagesSquare,
	Ticket as TicketIcon,
	UserRound,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { depositTags, totalDepositFrom } from "@/features/chatwoot/chat-tags";
import { mailService } from "@/services/mail.service";
import { ticketsService } from "@/services/tickets.service";
import { t, tv } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { canAccessPage } from "../../../shared/access.js";
import { ticketNumber, ticketStatuses } from "../../../shared/ticket-types.js";
import { mailPlayer, mailPlayerKey } from "./MailThreadOwner";
import { ErrorToast } from "@/shared/errors/error-toasts";

/** Who wrote the letter: their chat profile, deposits and open tickets, beside the thread. */
export function MailPlayerCard({
	box,
	threadId,
	from,
	onLetters,
}: {
	box: string;
	threadId: string;
	from: string;
	/** Show every letter from this address in the mailbox. */
	onLetters?: (email: string) => void;
}) {
	const navigate = useNavigate();
	const access = useAuthStore((state) => state.session?.user.access);
	const [open, setOpen] = useState(false);
	const root = useRef<HTMLElement>(null);
	// The details drop down over the letter: close them on a click outside or Escape.
	useEffect(() => {
		if (!open) return;
		const away = (event: PointerEvent) => {
			if (!root.current?.contains(event.target as Node)) setOpen(false);
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") setOpen(false);
		};
		document.addEventListener("pointerdown", away);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("pointerdown", away);
			document.removeEventListener("keydown", onKey);
		};
	}, [open]);
	const sender = mailPlayer(from);
	const email = sender.email ?? "";
	const card = useQuery({
		queryKey: mailPlayerKey(box, threadId, email),
		queryFn: ({ signal }) => mailService.player(box, threadId, email, signal),
		enabled: Boolean(email),
		staleTime: 5 * 60_000,
		retry: false,
	});
	const contact = card.data?.contact ?? null;
	const tickets = useQuery({
		queryKey: ["tickets", "player", contact?.login ?? "", email],
		queryFn: ({ signal }) =>
			ticketsService.player(
				{ email, ...(contact?.login ? { login: contact.login } : {}) },
				signal,
			),
		enabled: Boolean(email) && !card.isPending,
		staleTime: 60_000,
		retry: false,
	});
	if (!email) return null;
	const name = contact?.name || sender.name || email;
	const deposit = contact ? totalDepositFrom(contact.attributes) : undefined;
	const deposits = contact ? depositTags(contact.labels) : [];
	const openTickets = tickets.data?.tickets ?? [];
	const canChats = canAccessPage(access, "/inbox");
	return (
		<section
			ref={root}
			className="mail-player"
			aria-label={t("Карточка игрока")}
		>
			<button
				type="button"
				className="mail-player-summary"
				aria-expanded={open}
				onClick={() => setOpen((value) => !value)}
			>
				<UserRound size={14} aria-hidden="true" />
				<span className="mail-player-name">{name}</span>
				{contact?.blocked && (
					<span className="mail-player-chip" data-tone="danger">
						{t("Заблокирован в чатах")}
					</span>
				)}
				{openTickets.length > 0 && (
					<span
						className="mail-player-chip"
						data-tone="accent"
						title={`${t("Открытых тикетов:")} ${openTickets.length}`}
					>
						<TicketIcon size={12} aria-hidden="true" />
						{openTickets.length}
					</span>
				)}
				{card.isPending && (
					<span className="mail-player-muted mail-tool-text">
						{t("Ищем в чатах…")}
					</span>
				)}
				<ChevronDown
					size={14}
					aria-hidden="true"
					className="mail-player-toggle"
				/>
			</button>
			{open && (
				<div className="mail-player-details mail-float">
					<dl>
						<dt>Email</dt>
						<dd>{email}</dd>
						{contact?.login && (
							<>
								<dt>{t("Логин")}</dt>
								<dd>{contact.login}</dd>
							</>
						)}
						{deposit && (
							<>
								<dt>{t("Депозиты")}</dt>
								<dd>{deposit}</dd>
							</>
						)}
						{contact?.phone && (
							<>
								<dt>{t("Телефон")}</dt>
								<dd>{contact.phone}</dd>
							</>
						)}
						{deposits.length > 0 && (
							<>
								<dt>{t("Теги депозитов")}</dt>
								<dd>{deposits.join(" · ")}</dd>
							</>
						)}
					</dl>
					{card.data && !card.data.chats && (
						<p className="mail-player-muted">{t("Чаты не подключены.")}</p>
					)}
					{card.data?.unavailable && (
						<p className="mail-player-muted">
							{t("Чаты сейчас не ответили, данные игрока появятся позже.")}
						</p>
					)}
					{card.data?.chats && !card.data.unavailable && !contact && (
						<p className="mail-player-muted">
							{t("В чатах нет контакта с этим email.")}
						</p>
					)}
					<ErrorToast message={card.error ? card.error.message : undefined} />
					{openTickets.length > 0 && (
						<ul
							className="mail-player-tickets"
							aria-label={t("Открытые тикеты")}
						>
							{openTickets.map((ticket) => (
								<li key={ticket.id}>
									<button
										type="button"
										disabled={!ticket.title}
										title={
											ticket.title
												? t("Открыть тикет")
												: t("Тикет другой команды, открыть его может она")
										}
										onClick={() =>
											void navigate({
												to: "/tickets",
												state: { workspaceSearch: { ticketId: ticket.id } },
											})
										}
									>
										{ticketNumber(ticket.number)} ·{" "}
										{tv(ticketStatuses[ticket.status])}
										{ticket.title ? ` · ${ticket.title}` : ""}
									</button>
								</li>
							))}
						</ul>
					)}
					<div className="mail-player-actions">
						{onLetters && (
							<button
								type="button"
								className="mail-button"
								onClick={() => onLetters(email)}
							>
								<History size={13} aria-hidden="true" /> {t("Письма игрока")}
							</button>
						)}
						{canChats && (
							<button
								type="button"
								className="mail-button"
								onClick={() =>
									void navigate({
										to: "/inbox",
										state: { workspaceSearch: { archiveEmail: email } },
									})
								}
							>
								<MessagesSquare size={13} aria-hidden="true" />{" "}
								{t("Чаты игрока")}
							</button>
						)}
					</div>
				</div>
			)}
		</section>
	);
}
