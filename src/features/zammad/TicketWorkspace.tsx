import {
	ArrowLeft,
	Clock3,
	Copy,
	Link2,
	ChevronDown,
	Inbox,
	Mail,
	Ticket,
	UserRound,
} from "lucide-react";
import {
	type ReactNode,
	type RefObject,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { Button } from "@/components/ui";
import { useProjectEmailRecords } from "@/features/project-emails/useProjectEmailRecords";
import { emailAddresses } from "../../../shared/project-emails.js";
import { copyToClipboard } from "@/shared/lib/clipboard";
import { useToast } from "@/shared/hooks/useToast";
import { localeTag, t } from "@/shared/i18n";
import { BaseModal } from "@/shared/modals/BaseModal";
import { useAuthStore } from "@/store/auth.store";
import { can } from "../../../shared/access.js";
import type { TicketStep } from "./ticket-next-step";
import type { MailTicket } from "./MailTickets";
import type { ZammadTicket } from "./zammad-mock";
import { useZammadTicket } from "./zammad-source";
import { parseSourceNote } from "./source-note";

export function TicketFrame({
	title,
	children,
	onClose,
	inline,
	dockedReply = false,
	copy,
	variant = "",
	scrollRef,
	onScroll,
}: {
	title: string;
	children: ReactNode;
	onClose: () => void;
	inline?: boolean;
	dockedReply?: boolean;
	copy?: { number?: string | number; summary: string };
	variant?: string;
	scrollRef?: RefObject<HTMLDivElement | null>;
	onScroll?: () => void;
}) {
	const id = useId();
	const heading = useRef<HTMLHeadingElement>(null);
	const { showToast } = useToast();
	const copyValue = async (kind: "url" | "summary") => {
		const url = new URL(window.location.pathname, window.location.origin).href;
		const text =
			kind === "url" ? url : [copy?.summary, url].filter(Boolean).join("\n");
		const ok = await copyToClipboard(text).catch(() => false);
		showToast(
			ok
				? t(kind === "url" ? "Ссылка скопирована" : "Сводка скопирована")
				: t("Не удалось скопировать"),
			{ variant: ok ? "success" : "error" },
		);
	};
	const prefix = copy?.number ? `#${copy.number} · ` : "";
	const numberIndex = prefix ? title.indexOf(prefix) : -1;
	const numbered = numberIndex >= 0;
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
				<div className="ticket-heading-content">
					<p>{t(variant ? "Письмо игрока" : "Тикет Zammad")}</p>
					<h1 id={id} ref={heading} tabIndex={-1}>
						{numbered ? (
							<>
								{title.slice(0, numberIndex)}
								<button
									type="button"
									className="ticket-copy-number"
									title={t("Скопировать ссылку на тикет")}
									onClick={() => void copyValue("url")}
								>
									#{copy?.number}
									<Link2 size={13} aria-hidden="true" />
								</button>
								{" · "}
								{title.slice(numberIndex + prefix.length)}
							</>
						) : (
							title
						)}
					</h1>
				</div>
				{copy && (
					<div className="ticket-heading-tools">
						{!numbered && (
							<Button
								size="small"
								variant="ghost"
								onClick={() => void copyValue("url")}
							>
								<Link2 size={14} aria-hidden="true" />
								{t("Скопировать ссылку")}
							</Button>
						)}
						<Button
							size="small"
							variant="secondary"
							className="ticket-copy-brief"
							aria-label={t("Скопировать сводку")}
							title={t("Скопировать сводку")}
							onClick={() => void copyValue("summary")}
						>
							<Copy size={14} aria-hidden="true" />
							<span>{t("Скопировать сводку")}</span>
						</Button>
					</div>
				)}
			</div>
			<div
				className="ticket-workspace-scroll"
				ref={scrollRef}
				onScroll={onScroll}
			>
				{children}
			</div>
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
	groupLabel,
	onBack,
	onTake,
	onNext,
}: {
	items: ZammadTicket[];
	now: number;
	busy: boolean;
	issue: boolean;
	group?: string;
	groupLabel: (group: string) => string;
	onBack: () => void;
	onTake: (ticket: ZammadTicket) => Promise<boolean>;
	onNext: () => void;
}) {
	const [open, setOpen] = useState(false);
	const [preview, setPreview] = useState<string>();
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
								<QueueRows
									items={items}
									now={now}
									busy={busy}
									preview={preview}
									groupLabel={groupLabel}
									onPreview={setPreview}
									onTake={async (ticket) => {
										if (await onTake(ticket)) {
											setPreview(undefined);
											setOpen(false);
										}
									}}
								/>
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

function QueueRows({
	items,
	now,
	busy,
	preview,
	groupLabel,
	onPreview,
	onTake,
}: {
	items: ZammadTicket[];
	now: number;
	busy: boolean;
	preview?: string;
	groupLabel: (group: string) => string;
	onPreview: (id: string | undefined) => void;
	onTake: (ticket: ZammadTicket) => Promise<void>;
}) {
	const records = useProjectEmailRecords();
	const mayReadProjects = useAuthStore((state) =>
		can(state.session?.user.access, "projects.read"),
	);
	const byAddress = useMemo(() => {
		const map = new Map<string, string | null>();
		if (!mayReadProjects) return map;
		for (const record of records) {
			for (const { email } of emailAddresses(record)) {
				const key = email.trim().toLowerCase();
				const name = record.projectName.trim();
				if (!key || !name) continue;
				map.set(key, map.has(key) && map.get(key) !== name ? null : name);
			}
		}
		return map;
	}, [mayReadProjects, records]);
	return (
		<ul>
			{items.map((ticket) => {
				const mail = (ticket as Partial<MailTicket>).mail;
				const project = mail
					? (byAddress.get(mail.address.trim().toLowerCase()) ?? undefined)
					: undefined;
				return (
					<QueueRow
						key={ticket.id}
						ticket={ticket}
						now={now}
						busy={busy}
						project={project}
						groupLabel={groupLabel}
						expanded={preview === ticket.id}
						onPreview={() =>
							onPreview(preview === ticket.id ? undefined : ticket.id)
						}
						onTake={() => onTake(ticket)}
					/>
				);
			})}
		</ul>
	);
}

function queuePreview(ticket: ZammadTicket) {
	const ordered = [...ticket.articles].sort(
		(a, b) => Date.parse(a.at) - Date.parse(b.at),
	);
	const last = ordered.findLast((article) => article.sender !== "system");
	const planted = ordered
		.flatMap((article) =>
			article.internal ? (parseSourceNote(article.body)?.fields ?? []) : [],
		)
		.find(([label]) => label === "Проект" || label === "Project");
	const request = last?.internal ? parseSourceNote(last.body) : null;
	return {
		project: ticket.player?.project || planted?.[1],
		snippet: (request
			? request.quotes.at(-1)?.text ||
				request.fields.find(
					([label]) => label === "Причина" || label === "Reason",
				)?.[1]
			: last?.body
		)
			?.trim()
			.replace(/\s+/g, " ")
			.slice(0, 160),
	};
}

function QueueRow({
	ticket,
	now,
	busy,
	expanded,
	project,
	groupLabel,
	onPreview,
	onTake,
}: {
	ticket: ZammadTicket;
	now: number;
	busy: boolean;
	expanded: boolean;
	project?: string;
	groupLabel: (group: string) => string;
	onPreview: () => void;
	onTake: () => Promise<void>;
}) {
	const mail = ticket as Partial<MailTicket>;
	const previewId = useId();
	const loadPreview =
		!mail.mail && !ticket.articles.length && Boolean(ticket.articleCount);
	const zammad = queuePreview(ticket);
	const snippet =
		mail.mail?.snippet.trim().replace(/\s+/g, " ").slice(0, 160) ||
		zammad.snippet;
	const group = mail.mail
		? mail.team || mail.mail.address.split("@").at(-1)
		: groupLabel(ticket.group);
	const Icon = mail.mail ? Mail : Ticket;
	const stamp = Date.parse(ticket.escalationAt ?? "");
	const due = Number.isFinite(stamp) ? new Date(stamp) : null;
	const remaining = stamp - now;
	const magnitude = Math.max(1, Math.ceil(Math.abs(remaining) / 60_000));
	const timer = new Intl.NumberFormat(localeTag(), {
		style: "unit",
		unit: magnitude < 60 ? "minute" : magnitude < 1440 ? "hour" : "day",
		unitDisplay: "short",
	}).format(
		magnitude < 60
			? magnitude
			: magnitude < 1440
				? Math.floor(magnitude / 60)
				: Math.floor(magnitude / 1440),
	);
	return (
		<li>
			<Icon size={15} aria-hidden="true" />
			<div className="ticket-queue-copy">
				<small>
					#{ticket.number} · {mail.mail ? "Gmail" : "Zammad"}
					{group ? ` · ${group}` : ""}
				</small>
				<strong>{ticket.title || t("Без темы")}</strong>
				{(project || zammad.project) && (
					<small>
						{t("Проект")}: {project || zammad.project}
					</small>
				)}
				{snippet && !loadPreview && (
					<p className="ticket-queue-snippet" title={snippet}>
						{snippet}
					</p>
				)}
				{loadPreview && (
					<>
						<button
							type="button"
							className="ticket-queue-peek"
							aria-expanded={expanded}
							aria-controls={previewId}
							onClick={onPreview}
						>
							{t(expanded ? "Свернуть превью" : "Последнее сообщение")}
						</button>
						<div
							id={previewId}
							hidden={!expanded}
							className="ticket-queue-preview"
							role="status"
						>
							{expanded && <QueueZammadPreview id={ticket.id} />}
						</div>
					</>
				)}
				{due && (
					<time
						dateTime={ticket.escalationAt ?? undefined}
						data-late={remaining <= 0 || undefined}
						title={new Intl.DateTimeFormat(localeTag(), {
							dateStyle: "short",
							timeStyle: "short",
						}).format(due)}
					>
						{t(
							remaining <= 0
								? "Просрочено на {time}"
								: mail.mail
									? "Ответить за {time}"
									: "До срока по тикету: {time}",
							{ time: timer },
						)}
					</time>
				)}
			</div>
			<Button
				variant="secondary"
				size="small"
				disabled={busy}
				aria-label={t("Взять #{number}", { number: ticket.number })}
				onClick={() => void onTake()}
			>
				{t("Взять")}
			</Button>
		</li>
	);
}

function QueueZammadPreview({ id }: { id: string }) {
	const { ticket, loading } = useZammadTicket(id, { preview: true });
	const detail = ticket ? queuePreview(ticket) : null;
	return (
		<>
			{detail?.project && (
				<small className="ticket-queue-preview-project">
					{t("Проект")}: {detail.project}
				</small>
			)}
			<span className="ticket-queue-snippet">
				{detail?.snippet ||
					t(
						loading
							? "Загружаем переписку…"
							: "Нет доступного текста для превью.",
					)}
			</span>
		</>
	);
}

export function TicketNextStep({ step }: { step: TicketStep }) {
	return (
		<div
			className="ticket-next-step"
			data-tone={step.tone}
			title={step.title}
			role="group"
			aria-label={t("Следующий шаг")}
		>
			<Clock3 size={15} aria-hidden="true" />
			<strong>{step.label}</strong>
			{step.detail && <span>{step.detail}</span>}
		</div>
	);
}
