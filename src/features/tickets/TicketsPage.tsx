import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
	ArrowLeft,
	Clock,
	Download,
	FileText,
	GitMerge,
	Image as ImageIcon,
	Mail,
	MessageSquare,
	Paperclip,
	Search,
	Ticket as TicketIcon,
	Trash2,
	UserRound,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Field } from "@/components/ui";
import { confirmAction } from "@/components/ui/ConfirmDialog";
import { LoadingState } from "@/components/ui/LoadingState";
import {
	type Ticket,
	type TicketAttachment,
	type TicketChange,
	type TicketEvent,
	type TicketMeta,
	type TicketTeamReport,
	ticketsService,
} from "@/services/tickets.service";
import { useAuthStore } from "@/store/auth.store";
import { can } from "../../../shared/access.js";
import { ticketMacrosFor } from "../../../shared/ticket-macros.js";
import type {
	TicketPriority,
	TicketStatus,
} from "../../../shared/ticket-types.js";
import {
	ticketNumber,
	ticketPriorities,
	ticketSlaState,
	ticketStatuses,
	ticketType,
} from "../../../shared/ticket-types.js";
import "./tickets.css";
import { ErrorToast } from "@/shared/errors/error-toasts";
import { localeTag, t, tv } from "@/shared/i18n";
import {
	TranslatedBlock,
	TranslatedText,
} from "@/shared/translation/content-translation";
import { useLiveInterval } from "@/features/live/work-live";

type Scope = "team" | "assigned" | "mine" | "report";
const dateFormat = new Intl.DateTimeFormat(localeTag(), {
	dateStyle: "short",
	timeStyle: "short",
});
const when = (value: string | null) =>
	value ? dateFormat.format(new Date(value)) : "";

/** The current time, refreshed every half minute for SLA countdowns. */
function useNow() {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 30_000);
		return () => window.clearInterval(timer);
	}, []);
	return now;
}

function duration(ms: number) {
	const minutes = Math.max(1, Math.round(Math.abs(ms) / 60_000));
	if (minutes < 60) return t("{count} мин", { count: minutes });
	const hours = Math.floor(minutes / 60);
	if (hours < 24)
		return minutes % 60
			? t("{hours} ч {minutes} мин", { hours, minutes: minutes % 60 })
			: t("{hours} ч", { hours });
	return t("{days} д {hours} ч", {
		days: Math.floor(hours / 24),
		hours: hours % 24,
	});
}

/** Time left before the team must react or resolve, or how late it already is. */
function SlaBadge({ ticket, now }: { ticket: Ticket; now: number }) {
	const state = ticketSlaState(ticket, now);
	if (!state) return null;
	let label: string;
	if (state.kind === "paused") label = t("SLA на паузе");
	else {
		const left = state.leftMs ?? 0;
		const time = duration(left);
		if (state.kind === "response")
			label =
				left < 0
					? t("Реакция просрочена на {time}", { time })
					: t("Реакция через {time}", { time });
		else
			label =
				left < 0
					? t("Решение просрочено на {time}", { time })
					: t("Решение через {time}", { time });
	}
	return (
		<span
			className="ticket-sla"
			data-level={state.level}
			title={
				state.kind === "paused"
					? t("Ждём ответа автора, время решения не идёт")
					: t("Срок: {date}", { date: when(state.dueAt) })
			}
		>
			<Clock size={11} aria-hidden="true" /> {label}
		</span>
	);
}

function fileSize(bytes: number) {
	return bytes < 1024 * 1024
		? `${Math.max(1, Math.round(bytes / 1024))} ${t("КБ")}`
		: `${(bytes / 1024 / 1024).toFixed(1)} ${t("МБ")}`;
}

const ATTACHMENT_LIMIT = 2.5 * 1024 * 1024;

function readBase64(file: File) {
	return new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
		reader.onerror = () => reject(new Error(t("Не удалось прочитать файл.")));
		reader.readAsDataURL(file);
	});
}

/** Files on the ticket: anyone who sees the ticket can add and open them. */
function TicketFiles({
	ticketId,
	files,
	onChange,
}: {
	ticketId: string;
	files: TicketAttachment[];
	onChange: () => void;
}) {
	const input = useRef<HTMLInputElement>(null);
	const upload = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: async (list: File[]) => {
			for (const file of list) {
				if (file.size > ATTACHMENT_LIMIT)
					throw new Error(
						t("Файл «{name}» больше 2,5 МБ.", { name: file.name }),
					);
				await ticketsService.attach(
					ticketId,
					file.name,
					await readBase64(file),
				);
			}
		},
		onSettled: onChange,
	});
	const open = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: async (file: TicketAttachment) => {
			const image = file.mime.startsWith("image/");
			// Open the tab while the click still counts, so the popup blocker lets it through.
			const tab = image ? window.open("about:blank", "_blank") : null;
			try {
				const { url } = await ticketsService.attachmentUrl(file.id, !image);
				if (tab) {
					tab.opener = null;
					tab.location.href = url;
				} else window.location.assign(url);
			} catch (error) {
				tab?.close();
				throw error;
			}
		},
	});
	return (
		<section className="ticket-files" aria-label={t("Файлы")}>
			<div className="ticket-files-head">
				<h3>{t("Файлы")}</h3>
				<input
					ref={input}
					type="file"
					multiple
					hidden
					accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,.txt,.log,.csv,.xlsx,.docx,.zip"
					onChange={(event) => {
						const list = [...(event.target.files ?? [])];
						event.target.value = "";
						if (list.length) upload.mutate(list);
					}}
				/>
				<Button
					size="small"
					variant="secondary"
					disabled={upload.isPending}
					onClick={() => input.current?.click()}
				>
					<Paperclip size={13} aria-hidden="true" />{" "}
					{upload.isPending ? t("Загружаем…") : t("Прикрепить файл")}
				</Button>
			</div>
			{files.length > 0 ? (
				<ul>
					{files.map((file) => (
						<li key={file.id}>
							<button
								type="button"
								className="ticket-file"
								disabled={open.isPending}
								onClick={() => open.mutate(file)}
								title={
									file.mime.startsWith("image/") ? t("Открыть") : t("Скачать")
								}
							>
								{file.mime.startsWith("image/") ? (
									<ImageIcon size={14} aria-hidden="true" />
								) : (
									<FileText size={14} aria-hidden="true" />
								)}
								<span className="ticket-file-name">{file.name}</span>
								<span className="ticket-muted">
									{fileSize(file.size)} · {file.uploadedBy?.name ?? "—"} ·{" "}
									{when(file.createdAt)}
								</span>
								<Download size={13} aria-hidden="true" />
							</button>
						</li>
					))}
				</ul>
			) : (
				<p className="ticket-muted">
					{t("Скриншоты, выписки, документы до 2,5 МБ")}
				</p>
			)}
			<ErrorToast
				message={
					upload.error || open.error
						? (upload.error ?? open.error)?.message
						: undefined
				}
			/>
		</section>
	);
}

function percent(value: number | null) {
	return value == null ? "—" : `${value}%`;
}

function ReportRow({ name, row }: { name: string; row: TicketTeamReport }) {
	return (
		<tr>
			<th scope="row">{name}</th>
			<td>{row.created}</td>
			<td>{row.open}</td>
			<td data-alert={row.overdue > 0 || undefined}>{row.overdue}</td>
			<td>{row.resolved}</td>
			<td>{percent(row.reactionOnTime)}</td>
			<td>{percent(row.resolvedOnTime)}</td>
			<td>
				{row.medianReactionMinutes == null
					? "—"
					: duration(row.medianReactionMinutes * 60_000)}
			</td>
		</tr>
	);
}

/** How each team keeps up with its queue: load, SLA hits and reaction time. */
function TicketReportView() {
	const [days, setDays] = useState(30);
	const report = useQuery({
		queryKey: ["tickets", "report", days],
		queryFn: ({ signal }) => ticketsService.report(days, signal),
	});
	return (
		<section className="ticket-report" aria-label={t("Отчёт по командам")}>
			<div className="ticket-report-head">
				<h2>{t("Отчёт по командам")}</h2>
				<select
					className="ui-input"
					aria-label={t("Период")}
					value={days}
					onChange={(event) => setDays(Number(event.target.value))}
				>
					<option value={7}>{t("7 дней")}</option>
					<option value={30}>{t("30 дней")}</option>
					<option value={90}>{t("90 дней")}</option>
				</select>
			</div>
			{report.isPending ? (
				<LoadingState message={t("Загружаем…")} />
			) : report.error ? (
				<p role="alert" className="ticket-error">
					{report.error.message}
				</p>
			) : (
				<div className="ticket-report-scroll">
					<table>
						<thead>
							<tr>
								<th scope="col">{t("Команда")}</th>
								<th scope="col">{t("Создано")}</th>
								<th scope="col">{t("Открыто")}</th>
								<th scope="col">{t("Просрочено")}</th>
								<th scope="col">{t("Решено")}</th>
								<th scope="col">{t("Реакция в срок")}</th>
								<th scope="col">{t("Решено в срок")}</th>
								<th scope="col">{t("Время реакции (медиана)")}</th>
							</tr>
						</thead>
						<tbody>
							{report.data.teams.map((team) => (
								<ReportRow key={team.id} name={tv(team.name)} row={team} />
							))}
						</tbody>
						{report.data.teams.length > 1 && (
							<tfoot>
								<ReportRow name={t("Всего")} row={report.data.total} />
							</tfoot>
						)}
					</table>
				</div>
			)}
			<p className="ticket-muted">
				{t(
					"Тикеты, созданные за период. «Открыто» и «Просрочено» показывают состояние на сейчас.",
				)}
			</p>
		</section>
	);
}

/** Closes this ticket as a duplicate of another and copies its request there. */
function MergeTicket({
	id,
	onDone,
}: {
	id: string;
	onDone: (target: string) => void;
}) {
	const [open, setOpen] = useState(false);
	const [into, setInto] = useState("");
	const merge = useMutation({
		mutationFn: () => ticketsService.merge(id, into.trim()),
		onSuccess: (result) => onDone(result.into.id),
	});
	if (!open)
		return (
			<Button size="small" variant="ghost" onClick={() => setOpen(true)}>
				<GitMerge size={13} aria-hidden="true" /> {t("Это дубликат")}
			</Button>
		);
	return (
		<form
			className="ticket-merge"
			onSubmit={(event) => {
				event.preventDefault();
				if (into.trim()) merge.mutate();
			}}
		>
			<input
				className="ui-input"
				aria-label={t("Номер основного тикета")}
				placeholder="T-12"
				value={into}
				maxLength={20}
				onChange={(event) => setInto(event.target.value)}
			/>
			<Button
				type="submit"
				size="small"
				variant="secondary"
				disabled={merge.isPending || !into.trim()}
			>
				{t("Объединить")}
			</Button>
			<Button
				type="button"
				size="small"
				variant="ghost"
				disabled={merge.isPending}
				onClick={() => setOpen(false)}
			>
				{t("Отмена")}
			</Button>
			<span className="ticket-muted">
				{t("Этот тикет закроется, его суть перейдёт в основной.")}
			</span>
			<ErrorToast message={merge.error ? merge.error.message : undefined} />
		</form>
	);
}

function downloadBase64(name: string, type: string, data: string) {
	const bytes = Uint8Array.from(
		atob(data.replace(/-/g, "+").replace(/_/g, "/")),
		(char) => char.charCodeAt(0),
	);
	const url = URL.createObjectURL(
		new Blob([bytes], { type: type || "application/octet-stream" }),
	);
	const link = document.createElement("a");
	link.href = url;
	link.download = name;
	link.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * The letter the ticket came from, readable by everyone who sees the ticket,
 * including teams without access to the support mailbox.
 */
function TicketLetter({ ticketId }: { ticketId: string }) {
	const [open, setOpen] = useState(false);
	const letter = useQuery({
		queryKey: ["tickets", "mail", ticketId],
		queryFn: ({ signal }) => ticketsService.mail(ticketId, signal),
		enabled: open,
		staleTime: 60_000,
	});
	const file = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: async (target: { message: string; id: string }) => {
			const result = await ticketsService.mailAttachment(
				ticketId,
				target.message,
				target.id,
			);
			downloadBase64(result.name, result.type, result.data);
		},
	});
	const messages = letter.data?.messages ?? [];
	return (
		<details
			className="ticket-letter"
			onToggle={(event) => setOpen(event.currentTarget.open)}
		>
			<summary>
				<Mail size={14} aria-hidden="true" />{" "}
				{t("Письмо, из которого создан тикет")}
			</summary>
			{letter.isPending && open ? (
				<LoadingState message={t("Загружаем письмо…")} />
			) : letter.error ? (
				<p role="alert" className="ticket-error">
					{letter.error.message}
				</p>
			) : (
				<ol>
					{messages.map((message) => (
						<li key={message.id} data-sent={message.sent || undefined}>
							<p className="ticket-muted">
								<strong>{message.from}</strong> ·{" "}
								{when(new Date(message.date).toISOString())}
								{message.sent ? ` · ${t("ответ поддержки")}` : ""}
							</p>
							{message.subject && (
								<p className="ticket-letter-subject">{message.subject}</p>
							)}
							<p className="ticket-letter-text">
								{message.text || t("Письмо без текста")}
							</p>
							{message.clipped && (
								<p className="ticket-muted">
									{t("Текст обрезан, письмо очень длинное.")}
								</p>
							)}
							{message.attachments.length > 0 && (
								<ul className="ticket-letter-files">
									{message.attachments.map((attachment) => (
										<li key={attachment.id}>
											<button
												type="button"
												className="ticket-file"
												disabled={file.isPending}
												onClick={() =>
													file.mutate({
														message: message.id,
														id: attachment.id,
													})
												}
											>
												<Paperclip size={13} aria-hidden="true" />
												<span className="ticket-file-name">
													{attachment.name}
												</span>
												<span className="ticket-muted">
													{fileSize(attachment.size)}
												</span>
												<Download size={13} aria-hidden="true" />
											</button>
										</li>
									))}
								</ul>
							)}
						</li>
					))}
				</ol>
			)}
			<ErrorToast message={file.error ? file.error.message : undefined} />
		</details>
	);
}

/** A type from the admin directory; the built-in list until the directory loads. */
function typeOf(meta: TicketMeta | undefined, id: string) {
	return meta?.types.find((type) => type.id === id) ?? ticketType(id);
}

/** Macros the ticket's team may apply. */
function macrosFor(meta: TicketMeta | undefined, team: string) {
	if (!meta) return ticketMacrosFor(team);
	return (meta.macros ?? []).filter(
		(macro) => !macro.archived && (!macro.teams || macro.teams.includes(team)),
	);
}

function teamName(meta: TicketMeta | undefined, id: string) {
	return meta?.teams.find((team) => team.id === id)?.name ?? id;
}

function eventText(event: TicketEvent, meta: TicketMeta | undefined) {
	const { from, to } = event.data ?? {};
	if (event.kind === "created") return t("создал(а) тикет");
	if (event.kind === "comment") return event.body;
	if (event.kind === "status")
		return t("статус: {value} → {value2}", {
			value: tv(ticketStatuses[from as TicketStatus]) ?? from ?? "—",
			value2: tv(ticketStatuses[to as TicketStatus]) ?? to,
		});
	if (event.kind === "priority")
		return t("приоритет: {value} → {value2}", {
			value: tv(ticketPriorities[from as TicketPriority]) ?? from,
			value2: tv(ticketPriorities[to as TicketPriority]) ?? to,
		});
	if (event.kind === "assignee")
		return to ? t("назначил(а) исполнителя") : t("снял(а) исполнителя");
	if (event.kind === "attachment")
		return t("прикрепил(а) файл «{name}»", { name: event.body });
	void meta;
	return "";
}

/** Where the request came from; opens that chat or mailbox. */
function TicketSourceLine({ ticket }: { ticket: Ticket }) {
	const navigate = useNavigate();
	const access = useAuthStore((state) => state.session?.user.access);
	const canOpenMail = can(access, "mail.use");
	const { conversationId, mailboxId } = ticket.source;
	if (ticket.sourceKind === "chat" && conversationId)
		return (
			<button
				type="button"
				className="ticket-source"
				title={t("Открыть чат")}
				onClick={() =>
					void navigate({
						to: "/inbox",
						state: { workspaceSearch: { chatId: conversationId } },
					})
				}
			>
				<MessageSquare size={13} aria-hidden="true" /> {t("Чат #")}
				{conversationId}
			</button>
		);
	if (ticket.sourceKind === "mail" && mailboxId && canOpenMail)
		return (
			<button
				type="button"
				className="ticket-source"
				title={t("Открыть письмо в почте")}
				onClick={() =>
					void navigate({
						to: "/mail",
						state: {
							workspaceSearch: {
								mailboxId,
								threadId: ticket.source.threadId,
								subject: ticket.source.subject,
							},
						},
					})
				}
			>
				<Mail size={13} aria-hidden="true" /> {t("Письмо «")}
				{ticket.source.subject || t("Без темы")}»
				{ticket.source.address ? ` · ${ticket.source.address}` : ""}
			</button>
		);
	return null;
}

function DeleteTicket({
	ticket,
	onDone,
}: {
	ticket: Ticket;
	onDone: () => void;
}) {
	const client = useQueryClient();
	const remove = useMutation({
		mutationFn: () => ticketsService.remove(ticket.id),
		onSuccess: () => {
			client.removeQueries({ queryKey: ["tickets", "detail", ticket.id] });
			void client.invalidateQueries({ queryKey: ["tickets"] });
			onDone();
		},
	});
	return (
		<section className="ticket-delete" aria-label={t("Удаление тикета")}>
			<Button
				size="small"
				variant="danger-quiet"
				disabled={remove.isPending}
				onClick={async () => {
					if (
						await confirmAction({
							title: t("Удалить тикет {ticketNumber}?", {
								ticketNumber: ticketNumber(ticket.number),
							}),
							description: t(
								"Тикет, его история, комментарии и файлы удалятся без возможности восстановления. Запись об удалении останется в журнале аудита.",
							),
							confirmLabel: t("Удалить"),
							danger: true,
						})
					)
						remove.mutate();
				}}
			>
				<Trash2 size={13} aria-hidden="true" />{" "}
				{remove.isPending ? t("Удаляем…") : t("Удалить тикет")}
			</Button>
			<ErrorToast message={remove.error ? remove.error.message : undefined} />
		</section>
	);
}

function TicketDetail({
	id,
	meta,
	userId,
	onBack,
	onOpen,
}: {
	id: string;
	meta?: TicketMeta;
	userId?: string;
	onBack: () => void;
	onOpen: (id: string) => void;
}) {
	const client = useQueryClient();
	const detailEvery = useLiveInterval(60_000);
	const detail = useQuery({
		queryKey: ["tickets", "detail", id],
		queryFn: ({ signal }) => ticketsService.get(id, signal),
		refetchInterval: detailEvery,
	});
	const team = useQuery({
		queryKey: ["tickets", "team", detail.data?.ticket.teamId],
		queryFn: ({ signal }) =>
			ticketsService.team(detail.data?.ticket.teamId ?? "", signal),
		enabled: Boolean(detail.data?.canWork),
		staleTime: 5 * 60_000,
	});
	const now = useNow();
	const [comment, setComment] = useState("");
	const [macroStatus, setMacroStatus] = useState<TicketStatus>();
	const [resolution, setResolution] = useState("");
	const ticket = detail.data?.ticket;
	useEffect(
		() => setResolution(ticket?.resolution ?? ""),
		[ticket?.resolution],
	);
	const refresh = () =>
		void client.invalidateQueries({ queryKey: ["tickets"] });
	const update = useMutation({
		mutationFn: (change: Omit<TicketChange, "id">) =>
			ticketsService.update({ id, ...change }),
		onSuccess: refresh,
	});
	const note = useMutation({
		// A macro sends its status together with the comment.
		mutationFn: async (body: string) => {
			if (macroStatus)
				await ticketsService.update({ id, status: macroStatus, comment: body });
			else await ticketsService.comment(id, body);
		},
		onSuccess: () => {
			setComment("");
			setMacroStatus(undefined);
			refresh();
		},
	});
	if (detail.isPending) return <LoadingState message={t("Загружаем тикет…")} />;
	if (detail.error || !ticket)
		return (
			<p role="alert" className="ticket-empty ticket-error">
				{detail.error?.message ?? t("Тикет не найден.")}
			</p>
		);
	const type = typeOf(meta, ticket.type);
	const canWork = detail.data.canWork;
	const busy = update.isPending || note.isPending;
	return (
		<article
			className="ticket-detail"
			aria-label={t("Тикет {ticketNumber}", {
				ticketNumber: ticketNumber(ticket.number),
			})}
		>
			<header className="ticket-detail-header">
				<button type="button" className="ticket-back" onClick={onBack}>
					<ArrowLeft size={14} aria-hidden="true" /> {t("К списку")}
				</button>
				<p className="ticket-muted">
					{ticketNumber(ticket.number)} · {type?.name ?? ticket.type} ·{" "}
					{teamName(meta, ticket.teamId)}
				</p>
				<h2>
					<TranslatedText text={ticket.title} />
				</h2>
				<div className="ticket-chips">
					<span className="ticket-chip" data-status={ticket.status}>
						{tv(ticketStatuses[ticket.status])}
					</span>
					<span className="ticket-chip" data-priority={ticket.priority}>
						{tv(ticketPriorities[ticket.priority])}
					</span>
					<SlaBadge ticket={ticket} now={now} />
					<TicketSourceLine ticket={ticket} />
				</div>
			</header>
			<dl className="ticket-facts">
				{ticket.player.login && (
					<>
						<dt>{t("Логин")}</dt>
						<dd>{ticket.player.login}</dd>
					</>
				)}
				{ticket.player.email && (
					<>
						<dt>Email</dt>
						<dd>{ticket.player.email}</dd>
					</>
				)}
				{ticket.player.name && (
					<>
						<dt>{t("Имя")}</dt>
						<dd>{ticket.player.name}</dd>
					</>
				)}
				{ticket.player.project && (
					<>
						<dt>{t("Проект")}</dt>
						<dd>{ticket.player.project}</dd>
					</>
				)}
				{type?.fields.map(
					(field) =>
						ticket.fields[field.id] && (
							<div key={field.id} className="contents">
								<dt>{tv(field.label)}</dt>
								<dd>{tv(ticket.fields[field.id])}</dd>
							</div>
						),
				)}
				<dt>{t("Создал(а)")}</dt>
				<dd>
					{ticket.author?.name ?? "—"} · {when(ticket.createdAt)}
				</dd>
				<dt>{t("Исполнитель")}</dt>
				<dd>{ticket.assignee?.name ?? t("Не назначен")}</dd>
				{ticket.responseDueAt && (
					<>
						<dt>{t("Срок реакции")}</dt>
						<dd>
							{when(ticket.responseDueAt)}
							{ticket.firstResponseAt &&
								` · ${t("отреагировали {date}", { date: when(ticket.firstResponseAt) })}`}
						</dd>
					</>
				)}
				{ticket.resolveDueAt && (
					<>
						<dt>{t("Срок решения")}</dt>
						<dd>
							{when(ticket.resolveDueAt)}
							{ticket.slaPausedAt && ` · ${t("SLA на паузе")}`}
							{ticket.resolvedAt &&
								` · ${
									Date.parse(ticket.resolvedAt) <=
									Date.parse(ticket.resolveDueAt)
										? t("решён в срок")
										: t("решён с опозданием")
								}`}
						</dd>
					</>
				)}
			</dl>
			{ticket.details && <p className="ticket-details">{ticket.details}</p>}
			{ticket.sourceKind === "mail" && ticket.source.threadId && (
				<TicketLetter ticketId={ticket.id} />
			)}
			{canWork && (
				<section className="ticket-controls" aria-label={t("Работа с тикетом")}>
					{ticket.assignee?.id !== userId && (
						<Button
							size="small"
							variant="primary"
							disabled={busy}
							onClick={() => update.mutate({ assignee: "me" })}
						>
							{t("Взять в работу")}
						</Button>
					)}
					<select
						className="ui-input"
						aria-label={t("Исполнитель")}
						value={ticket.assignee?.id ?? ""}
						disabled={busy}
						onChange={(event) =>
							update.mutate({ assignee: event.target.value || null })
						}
					>
						<option value="">{t("Не назначен")}</option>
						{ticket.assignee &&
							!team.data?.members.some(
								({ id }) => id === ticket.assignee?.id,
							) && (
								<option value={ticket.assignee.id}>
									{ticket.assignee.name}
								</option>
							)}
						{team.data?.members.map((member) => (
							<option key={member.id} value={member.id}>
								{member.name}
							</option>
						))}
					</select>
					<select
						className="ui-input"
						aria-label={t("Статус тикета")}
						value={ticket.status}
						disabled={busy}
						onChange={(event) =>
							update.mutate({ status: event.target.value as TicketStatus })
						}
					>
						{Object.entries(ticketStatuses).map(([value, label]) => (
							<option key={value} value={value}>
								{tv(label)}
							</option>
						))}
					</select>
					<select
						className="ui-input"
						aria-label={t("Приоритет тикета")}
						value={ticket.priority}
						disabled={busy}
						onChange={(event) =>
							update.mutate({ priority: event.target.value as TicketPriority })
						}
					>
						{Object.entries(ticketPriorities).map(([value, label]) => (
							<option key={value} value={value}>
								{tv(label)}
							</option>
						))}
					</select>
					{["new", "in_progress", "need_info"].includes(ticket.status) && (
						<MergeTicket
							id={ticket.id}
							onDone={(target) => {
								refresh();
								onOpen(target);
							}}
						/>
					)}
				</section>
			)}
			{canWork && (
				<form
					className="ticket-resolution"
					onSubmit={(event) => {
						event.preventDefault();
						update.mutate({ resolution, status: "resolved" });
					}}
				>
					<Field label={t("Итог для агента")}>
						<textarea
							className="ui-input ticket-textarea"
							rows={2}
							maxLength={4000}
							value={resolution}
							placeholder={t("Что сделано. Агент увидит это и ответит игроку")}
							onChange={(event) => setResolution(event.target.value)}
						/>
					</Field>
					<Button
						type="submit"
						size="small"
						variant="secondary"
						disabled={busy || !resolution.trim()}
					>
						{t("Отметить решённым")}
					</Button>
				</form>
			)}
			{!canWork && ticket.resolution && (
				<p className="ticket-details">
					<strong>{t("Итог:")}</strong> {ticket.resolution}
				</p>
			)}
			<ErrorToast
				message={
					update.error || note.error
						? (update.error ?? note.error)?.message
						: undefined
				}
			/>
			<TicketFiles
				ticketId={ticket.id}
				files={detail.data.attachments ?? []}
				onChange={refresh}
			/>
			<section className="ticket-events" aria-label={t("История")}>
				<h3>{t("История")}</h3>
				<ol>
					{detail.data.events.map((event) => (
						<li key={event.id} data-kind={event.kind}>
							<span className="ticket-muted">
								{event.actor?.name ?? t("Система")} · {when(event.createdAt)}
							</span>
							<span>
								{event.kind === "comment" ? (
									<TranslatedBlock text={event.body}>
										{event.body}
									</TranslatedBlock>
								) : (
									eventText(event, meta)
								)}
							</span>
						</li>
					))}
				</ol>
				{canWork && (
					<div className="ticket-macros">
						<select
							className="ui-input"
							aria-label={t("Макрос")}
							value=""
							disabled={busy}
							onChange={(event) => {
								const macro = macrosFor(meta, ticket.teamId).find(
									({ id: macroId }) => macroId === event.target.value,
								);
								if (!macro) return;
								setComment(tv(macro.comment));
								setMacroStatus(macro.status);
							}}
						>
							<option value="">{t("Макрос…")}</option>
							{macrosFor(meta, ticket.teamId).map((macro) => (
								<option key={macro.id} value={macro.id}>
									{tv(macro.name)}
								</option>
							))}
						</select>
						{macroStatus && (
							<span className="ticket-muted">
								{t("После отправки статус станет «{status}»", {
									status: tv(ticketStatuses[macroStatus]),
								})}
								<button
									type="button"
									className="ticket-link"
									onClick={() => setMacroStatus(undefined)}
								>
									{t("не менять")}
								</button>
							</span>
						)}
					</div>
				)}
				<form
					className="ticket-comment"
					onSubmit={(event) => {
						event.preventDefault();
						if (comment.trim()) note.mutate(comment);
					}}
				>
					<textarea
						className="ui-input ticket-textarea"
						rows={2}
						maxLength={4000}
						aria-label={t("Комментарий")}
						placeholder={
							ticket.status === "need_info" && !canWork
								? t("Ответьте команде — тикет вернётся в работу")
								: t("Комментарий")
						}
						value={comment}
						onChange={(event) => setComment(event.target.value)}
					/>
					<Button
						type="submit"
						size="small"
						variant="secondary"
						disabled={busy || !comment.trim()}
					>
						{t("Отправить")}
					</Button>
				</form>
			</section>
			{detail.data.canDelete && (
				<DeleteTicket ticket={ticket} onDone={onBack} />
			)}
		</article>
	);
}

function TeamAdministration({ meta }: { meta: TicketMeta }) {
	const client = useQueryClient();
	const [teamId, setTeamId] = useState(meta.teams[0]?.id ?? "");
	const [email, setEmail] = useState("");
	const members = useQuery({
		queryKey: ["tickets", "team", teamId],
		queryFn: ({ signal }) => ticketsService.team(teamId, signal),
		enabled: Boolean(teamId),
	});
	const change = useMutation({
		mutationFn: (step: { add?: string; remove?: string }) =>
			step.add
				? ticketsService.teamAdd(teamId, step.add)
				: ticketsService.teamRemove(teamId, step.remove ?? ""),
		onSuccess: () => {
			setEmail("");
			void client.invalidateQueries({ queryKey: ["tickets"] });
		},
	});
	return (
		<details className="ticket-admin">
			<summary>{t("Состав команд")}</summary>
			<div className="ticket-admin-body">
				<select
					className="ui-input"
					aria-label={t("Команда")}
					value={teamId}
					onChange={(event) => setTeamId(event.target.value)}
				>
					{meta.teams.map((team) => (
						<option key={team.id} value={team.id}>
							{team.name}
						</option>
					))}
				</select>
				<ul>
					{members.data?.members.map((member) => (
						<li key={member.id}>
							<span>{member.name}</span>
							<Button
								size="small"
								variant="danger-quiet"
								disabled={change.isPending}
								onClick={async () => {
									if (
										await confirmAction({
											title: t("Убрать {name} из команды?", {
												name: member.name,
											}),
											description: t(
												"Сотрудник перестанет видеть очередь этой команды.",
											),
											confirmLabel: t("Убрать"),
											danger: true,
										})
									)
										change.mutate({ remove: member.id });
								}}
							>
								{t("Убрать")}
							</Button>
						</li>
					))}
					{members.data?.members.length === 0 && (
						<li className="ticket-muted">{t("В команде пока никого")}</li>
					)}
				</ul>
				<form
					className="ticket-comment"
					onSubmit={(event) => {
						event.preventDefault();
						if (email.trim()) change.mutate({ add: email.trim() });
					}}
				>
					<input
						className="ui-input"
						type="email"
						aria-label={t("Почта сотрудника")}
						placeholder={t("Почта сотрудника в SupportOS")}
						value={email}
						onChange={(event) => setEmail(event.target.value)}
					/>
					<Button type="submit" size="small" disabled={change.isPending}>
						{t("Добавить")}
					</Button>
				</form>
				<ErrorToast message={change.error ? change.error.message : undefined} />
			</div>
		</details>
	);
}

export function TicketsPage() {
	const userId = useAuthStore((state) => state.session?.user.id);
	const meta = useQuery({
		queryKey: ["tickets", "meta"],
		queryFn: ({ signal }) => ticketsService.meta(signal),
		refetchInterval: 60_000,
	});
	const inTeam = Boolean(meta.data?.admin || meta.data?.myTeams.length);
	const [scope, setScope] = useState<Scope>();
	const activeScope: Scope = scope ?? (inTeam ? "team" : "mine");
	const [state, setState] = useState<"open" | "done" | "all">("open");
	// Admins see every queue at once and may narrow it to one team.
	const [team, setTeam] = useState("");
	const queues = (meta.data?.teams ?? []).filter(
		(item) => meta.data?.admin || meta.data?.myTeams.includes(item.id),
	);
	const teamFilter = activeScope === "team" ? team : "";
	const listEvery = useLiveInterval(30_000);
	const [search, setSearch] = useState("");
	const [query, setQuery] = useState("");
	useEffect(() => {
		const timer = window.setTimeout(() => setQuery(search.trim()), 300);
		return () => window.clearTimeout(timer);
	}, [search]);
	const [selected, setSelected] = useState<string>();
	const navigate = useNavigate();
	const destination = useRouterState({
		select: (route) => route.location.state.workspaceSearch,
	});
	// A notification opens its ticket directly, whichever list is showing.
	useEffect(() => {
		if (!destination || !("ticketId" in destination)) return;
		setSelected(destination.ticketId);
		void navigate({
			to: "/tickets",
			replace: true,
			state: (previous) => ({ ...previous, workspaceSearch: undefined }),
		});
	}, [destination, navigate]);
	const list = useQuery({
		queryKey: ["tickets", "list", activeScope, state, teamFilter, query],
		queryFn: ({ signal }) =>
			ticketsService.list(
				activeScope === "report" ? "team" : activeScope,
				state,
				teamFilter,
				signal,
				query,
			),
		enabled: meta.isSuccess && activeScope !== "report",
		refetchInterval: listEvery,
	});
	const tabs: { id: Scope; label: string }[] = [
		...(inTeam ? [{ id: "team" as const, label: t("Очередь команды") }] : []),
		...(inTeam ? [{ id: "assigned" as const, label: t("Назначены мне") }] : []),
		{ id: "mine", label: t("Мои запросы") },
		...(inTeam ? [{ id: "report" as const, label: t("Отчёт") }] : []),
	];
	const now = useNow();
	// Open tickets: the nearest deadline first; paused ones wait at the end.
	const tickets = useMemo(() => {
		const rows = list.data?.tickets ?? [];
		if (state !== "open") return rows;
		const due = (ticket: Ticket) => {
			const sla = ticketSlaState(ticket, now);
			return sla?.dueAt && sla.kind !== "paused"
				? Date.parse(sla.dueAt)
				: Number.POSITIVE_INFINITY;
		};
		return [...rows].sort((a, b) => due(a) - due(b));
	}, [list.data, state, now]);
	// Until the teams are known, show only the loader: the tabs, filters and
	// counters depend on them, and drawn early they jumped into place.
	if (meta.isPending)
		return (
			<div className="tickets-page">
				<header className="tickets-header">
					<h1>
						<TicketIcon size={18} aria-hidden="true" /> {t("Тикеты")}
					</h1>
				</header>
				<LoadingState message={t("Загружаем тикеты…")} />
			</div>
		);
	return (
		<div className="tickets-page">
			<header className="tickets-header">
				<h1>
					<TicketIcon size={18} aria-hidden="true" /> {t("Тикеты")}
					{meta.data && meta.data.waiting > 0 && (
						<span className="ticket-count" title={t("Новые тикеты в очереди")}>
							{meta.data.waiting}
						</span>
					)}
					{meta.data && meta.data.overdue > 0 && (
						<span
							className="ticket-sla"
							data-level="breached"
							title={t("Открытые тикеты с просроченным SLA в ваших очередях")}
						>
							<Clock size={11} aria-hidden="true" />{" "}
							{t("Просрочено: {count}", { count: meta.data.overdue })}
						</span>
					)}
				</h1>
				<div
					className="tickets-tabs"
					role="tablist"
					aria-label={t("Списки тикетов")}
				>
					{tabs.map((tab) => (
						<button
							key={tab.id}
							type="button"
							role="tab"
							aria-selected={activeScope === tab.id}
							onClick={() => {
								setScope(tab.id);
								setSelected(undefined);
							}}
						>
							{tab.label}
						</button>
					))}
				</div>
				{activeScope !== "report" && (
					<>
						<label className="ticket-search">
							<Search size={14} aria-hidden="true" />
							<input
								type="search"
								aria-label={t("Поиск по тикетам")}
								placeholder={t("Номер, логин, email, текст")}
								value={search}
								maxLength={100}
								onChange={(event) => setSearch(event.target.value)}
							/>
						</label>
						<select
							className="ui-input"
							aria-label={t("Показать")}
							value={state}
							onChange={(event) => {
								setState(event.target.value as "open" | "done" | "all");
								setSelected(undefined);
							}}
						>
							<option value="open">{t("Открытые")}</option>
							<option value="done">{t("Завершённые")}</option>
							<option value="all">{t("Все")}</option>
						</select>
						{activeScope === "team" && queues.length > 1 && (
							<select
								className="ui-input"
								aria-label={t("Команда")}
								value={team}
								onChange={(event) => {
									setTeam(event.target.value);
									setSelected(undefined);
								}}
							>
								<option value="">{t("Все команды")}</option>
								{queues.map((item) => (
									<option key={item.id} value={item.id}>
										{tv(item.name)}
									</option>
								))}
							</select>
						)}
					</>
				)}
				{meta.data?.admin && <TeamAdministration meta={meta.data} />}
			</header>
			{activeScope === "report" ? (
				<TicketReportView />
			) : (
				<div className="tickets-body" data-selected={Boolean(selected)}>
					<section className="tickets-list" aria-label={t("Список тикетов")}>
						{meta.error ? (
							<div className="ticket-empty">
								<p role="alert" className="ticket-error">
									{meta.error.message}
								</p>
								<Button
									size="small"
									variant="secondary"
									onClick={() => void meta.refetch()}
								>
									{t("Повторить")}
								</Button>
							</div>
						) : list.isPending ? (
							<LoadingState message={t("Загружаем…")} />
						) : list.error ? (
							<p role="alert" className="ticket-empty ticket-error">
								{list.error.message}
							</p>
						) : tickets.length === 0 && query ? (
							<p className="ticket-empty">
								{t("Ничего не нашлось по запросу «{query}»", { query })}
							</p>
						) : tickets.length === 0 ? (
							<p className="ticket-empty">
								{activeScope === "mine"
									? t(
											"Вы ещё не создавали тикетов. Создать тикет можно из чата или письма.",
										)
									: state === "open"
										? t(
												"Открытых тикетов нет. Решённые и закрытые — в фильтре «Все» или «Завершённые».",
											)
										: t("Тикетов нет")}
							</p>
						) : (
							<ul>
								{tickets.map((ticket) => (
									<li key={ticket.id}>
										<button
											type="button"
											className="ticket-row"
											aria-pressed={selected === ticket.id}
											onClick={() => setSelected(ticket.id)}
										>
											<span className="ticket-row-top">
												<span>
													{ticketNumber(ticket.number)} ·{" "}
													{tv(typeOf(meta.data, ticket.type)?.name) ??
														ticket.type}
												</span>
												<time>{when(ticket.createdAt)}</time>
											</span>
											<span className="ticket-row-title">
												<TranslatedText text={ticket.title} />
											</span>
											<span className="ticket-chips">
												<span
													className="ticket-chip"
													data-status={ticket.status}
												>
													{tv(ticketStatuses[ticket.status])}
												</span>
												{ticket.priority !== "normal" && (
													<span
														className="ticket-chip"
														data-priority={ticket.priority}
													>
														{tv(ticketPriorities[ticket.priority])}
													</span>
												)}
												<SlaBadge ticket={ticket} now={now} />
												{activeScope === "team" && !teamFilter && (
													<span className="ticket-muted">
														{tv(teamName(meta.data, ticket.teamId))}
													</span>
												)}
												<span className="ticket-muted">
													{ticket.player.login || ticket.player.email}
												</span>
												{ticket.assignee && (
													<span className="ticket-muted">
														<UserRound size={11} aria-hidden="true" />{" "}
														{ticket.assignee.id === userId
															? t("Моё")
															: ticket.assignee.name}
													</span>
												)}
											</span>
										</button>
									</li>
								))}
							</ul>
						)}
					</section>
					<section className="tickets-pane" aria-label={t("Тикет")}>
						{selected ? (
							<TicketDetail
								key={selected}
								id={selected}
								meta={meta.data}
								userId={userId}
								onBack={() => setSelected(undefined)}
								onOpen={setSelected}
							/>
						) : (
							<p className="ticket-empty">{t("Выберите тикет из списка")}</p>
						)}
					</section>
				</div>
			)}
		</div>
	);
}
