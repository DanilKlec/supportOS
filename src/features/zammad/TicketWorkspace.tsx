import {
	ArrowLeft,
	ChevronDown,
	Inbox,
	Mail,
	Ticket,
	UserRound,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { localeTag, t } from "@/shared/i18n";
import { BaseModal } from "@/shared/modals/BaseModal";
import type { MailTicket } from "./MailTickets";
import type { ZammadTicket } from "./zammad-mock";

export function TicketFrame({
	title,
	children,
	onClose,
	inline,
	dockedReply = false,
	variant = "",
}: {
	title: string;
	children: ReactNode;
	onClose: () => void;
	inline?: boolean;
	dockedReply?: boolean;
	variant?: string;
}) {
	const id = useId();
	const heading = useRef<HTMLHeadingElement>(null);
	useEffect(() => {
		if (inline) heading.current?.focus({ preventScroll: true });
	}, [inline]);
	if (!inline)
		return (
			<BaseModal
				title={title}
				size="xl"
				placement="right"
				onClose={onClose}
				className={`zammad-zoom ${variant}`}
			>
				{children}
			</BaseModal>
		);
	return (
		<section
			className={`zammad-zoom ticket-workspace-frame ${variant}`}
			data-docked-reply={dockedReply || undefined}
			aria-labelledby={id}
		>
			<div className="ticket-workspace-heading">
				<p>{t(variant ? "Письмо игрока" : "Тикет Zammad")}</p>
				<h1 id={id} ref={heading} tabIndex={-1}>
					{title}
				</h1>
			</div>
			<div className="ticket-workspace-scroll">{children}</div>
		</section>
	);
}

export function TicketDetails({
	children,
	inline,
}: {
	children: ReactNode;
	inline?: boolean;
}) {
	const [expanded, setExpanded] = useState(false);
	const id = useId();
	return (
		<div className="ticket-workspace-detail" data-expanded={expanded}>
			{inline && (
				<Button
					size="small"
					variant="secondary"
					className="ticket-detail-toggle"
					aria-expanded={expanded}
					aria-controls={id}
					onClick={() => setExpanded(!expanded)}
				>
					<UserRound size={15} aria-hidden="true" /> {t("Игрок и детали")}
					<ChevronDown size={14} aria-hidden="true" />
				</Button>
			)}
			<aside id={id} className="zammad-side">
				{children}
			</aside>
		</div>
	);
}

export function TicketWorkspaceNav({
	items,
	now,
	busy,
	issue,
	group,
	onBack,
	onTake,
	onNext,
}: {
	items: ZammadTicket[];
	now: number;
	busy: boolean;
	issue: boolean;
	group?: string;
	onBack: () => void;
	onTake: (ticket: ZammadTicket) => Promise<boolean>;
	onNext: () => void;
}) {
	const [open, setOpen] = useState(false);
	const trigger = useRef<HTMLButtonElement>(null);
	const panel = useRef<HTMLDivElement>(null);
	const menuId = useId();
	useEffect(() => {
		if (!open) return;
		const outside = (event: PointerEvent) => {
			if (
				event.target instanceof Node &&
				!panel.current?.contains(event.target) &&
				!trigger.current?.contains(event.target)
			)
				setOpen(false);
		};
		const keyboard = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			event.preventDefault();
			setOpen(false);
			trigger.current?.focus();
		};
		document.addEventListener("pointerdown", outside);
		document.addEventListener("keydown", keyboard);
		return () => {
			document.removeEventListener("pointerdown", outside);
			document.removeEventListener("keydown", keyboard);
		};
	}, [open]);
	return (
		<div className="ticket-workspace-nav">
			<Button variant="secondary" size="small" onClick={onBack}>
				<ArrowLeft size={15} aria-hidden="true" />
				{t("Назад к очереди")}
			</Button>
			<div className="ticket-workspace-nav-actions">
				<div className="ticket-queue-trigger">
					<Button
						ref={trigger}
						variant="secondary"
						size="small"
						aria-expanded={open}
						aria-controls={menuId}
						onClick={() => setOpen(!open)}
					>
						<Inbox size={15} aria-hidden="true" />
						{t("Очередь")}
						<span className="zammad-queue-count">{items.length}</span>
						<ChevronDown size={13} aria-hidden="true" />
					</Button>
					{open && (
						<div
							id={menuId}
							ref={panel}
							className="ticket-queue-panel"
							aria-label={t("Доступные обращения")}
							role="region"
						>
							<header>
								<strong>{t("Доступные обращения")}</strong>
								<span>
									{group || t("Все группы")} · {t("Сначала ближайший SLA")}
								</span>
							</header>
							{issue && (
								<p className="ticket-queue-warning" role="status">
									{t("Очередь писем может быть неполной.")}
								</p>
							)}
							{items.length ? (
								<ul>
									{items.map((ticket) => {
										const mail = (ticket as Partial<MailTicket>).mail;
										const Icon = mail ? Mail : Ticket;
										const date = ticket.escalationAt
											? new Date(ticket.escalationAt)
											: null;
										const minutes =
											date && Number.isFinite(date.valueOf())
												? Math.ceil((date.valueOf() - now) / 60_000)
												: null;
										const timer =
											minutes === null
												? null
												: new Intl.RelativeTimeFormat(localeTag(), {
														style: "short",
														numeric: "always",
													}).format(
														Math.abs(minutes) < 60
															? minutes
															: Math.abs(minutes) < 1440
																? Math.trunc(minutes / 60)
																: Math.trunc(minutes / 1440),
														Math.abs(minutes) < 60
															? "minute"
															: Math.abs(minutes) < 1440
																? "hour"
																: "day",
													);
										const due =
											date && Number.isFinite(date.valueOf())
												? new Intl.DateTimeFormat(localeTag(), {
														dateStyle: "short",
														timeStyle: "short",
													}).format(date)
												: null;
										return (
											<li key={ticket.id}>
												<Icon size={15} aria-hidden="true" />
												<div className="ticket-queue-copy">
													<small>
														#{ticket.number} · {ticket.group}
														{mail ? " · Gmail" : " · Zammad"}
													</small>
													<strong>{ticket.title || t("Без темы")}</strong>
													{due && (
														<time
															dateTime={ticket.escalationAt ?? undefined}
															title={due}
														>
															SLA · {timer}
														</time>
													)}
												</div>
												<Button
													variant="secondary"
													size="small"
													disabled={busy}
													aria-label={t("Взять #{number}", {
														number: ticket.number,
													})}
													onClick={async () => {
														if (await onTake(ticket)) setOpen(false);
													}}
												>
													{t("Взять")}
												</Button>
											</li>
										);
									})}
								</ul>
							) : (
								<p className="ticket-queue-empty">
									{t("Нет свободных обращений в этой очереди.")}
								</p>
							)}
						</div>
					)}
				</div>
				<Button
					variant="primary"
					size="small"
					disabled={busy || !items.length}
					onClick={() => {
						setOpen(false);
						onNext();
					}}
				>
					{t("Взять следующий")}
				</Button>
			</div>
		</div>
	);
}
