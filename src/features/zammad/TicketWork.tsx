import { useQuery } from "@tanstack/react-query";
import {
	ArrowRightLeft,
	CheckCircle2,
	Hand,
	Hourglass,
	Mail,
	MoreHorizontal,
	Paperclip,
	Ticket as TicketIcon,
	X,
} from "lucide-react";
import {
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useId,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui";
import { zammadService } from "@/services/zammad.service";
import { t, tv } from "@/shared/i18n";
import type { SourceNote } from "./source-note";
import type { ZammadTicket } from "./zammad-mock";
import { BackofficeCard } from "@/features/players/BackofficeCard";

const closedTypes = new Set(["closed", "merged", "removed"]);
export const ticketClosed = (
	ticket: Pick<ZammadTicket, "state" | "stateType">,
) => closedTypes.has(ticket.stateType ?? ticket.state);

/* ---------- Several tickets at once: the ones in work stay as tabs ---------- */

const tabsKey = "supportos-zammad-work-tabs";
const maxTabs = 8;

function readTabs(): string[] {
	try {
		const saved = JSON.parse(localStorage.getItem(tabsKey) ?? "[]");
		return Array.isArray(saved)
			? saved.filter((id) => typeof id === "string").slice(0, maxTabs)
			: [];
	} catch {
		return [];
	}
}

/** Tickets the agent has open in work, kept between visits. */
export function useWorkTabs() {
	const [tabs, setTabs] = useState<string[]>(readTabs);
	useEffect(() => {
		try {
			localStorage.setItem(tabsKey, JSON.stringify(tabs));
		} catch {
			/* Tabs live in this page only. */
		}
	}, [tabs]);
	return {
		tabs,
		add: (id: string) =>
			setTabs((current) =>
				current.includes(id) ? current : [...current, id].slice(-maxTabs),
			),
		remove: (id: string) =>
			setTabs((current) => current.filter((item) => item !== id)),
		/** The tab to go to once this one is done: the next one, or the one before. */
		after: (id: string) => {
			const index = tabs.indexOf(id);
			const rest = tabs.filter((item) => item !== id);
			return rest[Math.min(Math.max(index, 0), rest.length - 1)];
		},
	};
}

export function WorkTabs({
	tabs,
	tickets,
	active,
	onOpen,
	onClose,
	unread,
	keepPlace = false,
	hasDraft,
}: {
	/** Show the strip even when empty, so the board under it never moves. */
	keepPlace?: boolean;
	tabs: string[];
	tickets: ZammadTicket[];
	active?: string;
	onOpen: (id: string) => void;
	onClose: (id: string) => void;
	unread: (ticket: ZammadTicket) => boolean;
	hasDraft?: (id: string) => boolean;
}) {
	if (!tabs.length && !keepPlace) return null;
	return (
		<nav className="zammad-work-tabs" aria-label={t("В работе")}>
			<span className="zammad-work-label">{t("В работе")}</span>
			{!tabs.length && (
				// The same height as a ticket tab: the strip keeps its size.
				<span className="zammad-work-tab" data-empty="true">
					<span className="zammad-work-text">
						<small>{t("Пока пусто")}</small>
						<span>{t("Открытые тикеты появятся здесь")}</span>
					</span>
				</span>
			)}
			{tabs.map((id) => {
				const ticket = tickets.find((item) => item.id === id);
				const label = ticket ? ticket.title : t("Тикет");
				const changed = ticket ? unread(ticket) : false;
				return (
					<span
						key={id}
						className="zammad-work-tab"
						data-active={id === active}
						data-unread={changed}
					>
						<button
							type="button"
							className="zammad-work-open"
							aria-current={id === active ? "page" : undefined}
							title={label}
							onClick={() => onOpen(id)}
						>
							{id.startsWith("mail:") ? (
								<Mail size={12} aria-hidden="true" />
							) : (
								<TicketIcon size={12} aria-hidden="true" />
							)}
							<span className="zammad-work-text">
								{ticket?.number && (
									<small>
										{id.startsWith("mail:") ? t("Письмо") : t("Тикет")} #
										{ticket.number}
									</small>
								)}
								<span>{label}</span>
								{changed && (
									<span className="sr-only">
										{" "}
										· {t("Есть новые сообщения")}
									</span>
								)}
								{hasDraft?.(id) && (
									<small className="ticket-draft-mark">{t("Черновик")}</small>
								)}
							</span>
						</button>
						<button
							type="button"
							className="zammad-work-close"
							aria-label={t("Убрать из работы: {title}", { title: label })}
							onClick={() => onClose(id)}
						>
							<X size={11} aria-hidden="true" />
						</button>
					</span>
				);
			})}
		</nav>
	);
}

/* ---------- The queue: one ticket taken, solved, the next one ---------- */

/**
 * The ticket to take next: unassigned, not closed, in a team the agent can own,
 * the one whose SLA runs out first, then the most urgent, then the oldest.
 */
export function nextTicket(
	tickets: ZammadTicket[],
	me: string | null,
	groupAgents?: Record<string, string[]>,
) {
	const due = (ticket: ZammadTicket) =>
		ticket.escalationAt
			? Date.parse(ticket.escalationAt)
			: Number.POSITIVE_INFINITY;
	return tickets
		.filter(
			(ticket) =>
				!ticketClosed(ticket) &&
				!ticket.owner &&
				!ticket.id.startsWith("mail:") &&
				(!me ||
					!groupAgents?.[ticket.group] ||
					groupAgents[ticket.group].includes(me)),
		)
		.sort(
			(a, b) =>
				due(a) - due(b) ||
				b.priority - a.priority ||
				Date.parse(a.createdAt) - Date.parse(b.createdAt),
		)[0];
}

/* ---------- What is new since the agent last looked ---------- */

const seenKey = "supportos-zammad-seen";
const listeners = new Set<() => void>();
let seen: Record<string, string> = (() => {
	try {
		const saved = JSON.parse(localStorage.getItem(seenKey) ?? "{}");
		return saved && typeof saved === "object" ? saved : {};
	} catch {
		return {};
	}
})();

export function markSeen(id: string, at = new Date().toISOString()) {
	if (seen[id] && seen[id] >= at) return;
	const entries = Object.entries({ ...seen, [id]: at })
		.sort((a, b) => b[1].localeCompare(a[1]))
		.slice(0, 500);
	seen = Object.fromEntries(entries);
	try {
		localStorage.setItem(seenKey, JSON.stringify(seen));
	} catch {
		/* Kept in memory. */
	}
	for (const listener of listeners) listener();
}

export function useSeen() {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => seen,
	);
}

/** Changed by someone since the agent last opened it; a ticket never opened is not flagged. */
export const hasNews = (
	ticket: Pick<ZammadTicket, "id" | "updatedAt">,
	map: Record<string, string>,
) =>
	Boolean(map[ticket.id]) &&
	Date.parse(ticket.updatedAt) - Date.parse(map[ticket.id]) > 5_000;

/* ---------- Actions in one click ---------- */

export function TicketActions({
	ticket,
	me,
	groups,
	groupLabel,
	onUpdate,
	onResolve,
	children,
	workspace = false,
	onTake,
	primaryReply,
	reminderState,
	openState,
}: {
	ticket: ZammadTicket;
	me: string | null;
	/** Further actions, such as writing to the player, at the end of the row. */
	children?: ReactNode;
	workspace?: boolean;
	onTake?: () => Promise<void>;
	primaryReply?: ReactNode;
	reminderState?: string;
	openState?: string;
	groups: string[];
	groupLabel: (group: string) => string;
	onUpdate: (change: {
		owner?: string | null;
		state?: string;
		group?: string;
	}) => void;
	onResolve: (summary: string) => Promise<void>;
}) {
	const [menu, setMenu] = useState<"move" | "resolve" | null>(null);
	const [summary, setSummary] = useState("");
	const [busy, setBusy] = useState(false);
	const [more, setMore] = useState(false);
	const [taking, setTaking] = useState(false);
	const secondaryId = useId();
	const moreButton = useRef<HTMLButtonElement>(null);
	const toolbar = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!more) return;
		const outside = (event: PointerEvent) => {
			if (
				event.target instanceof Node &&
				!toolbar.current?.contains(event.target)
			) {
				setMenu(null);
				setMore(false);
			}
		};
		document.addEventListener("pointerdown", outside);
		return () => document.removeEventListener("pointerdown", outside);
	}, [more]);
	const closed = ticketClosed(ticket);
	const mine = Boolean(me) && ticket.owner === me;
	// One main button: take the ticket while nobody has it, then solve it.
	const canTake = workspace ? Boolean(onTake) : !mine && Boolean(me) && !closed;
	const responseFirst = workspace && mine && !closed && primaryReply;
	const take = async () => {
		if (!workspace) {
			onUpdate({
				owner: me,
				...(ticket.state === "new" ? { state: "open" } : {}),
			});
			return;
		}
		if (!onTake || taking) return;
		setTaking(true);
		try {
			await onTake();
		} catch {
			/* The source has already shown the error. */
		} finally {
			setTaking(false);
		}
	};
	const resolve = async () => {
		setBusy(true);
		try {
			await onResolve(summary.trim());
			setSummary("");
			setMenu(null);
		} catch {
			// The error toast says what went wrong; the text stays.
		} finally {
			setBusy(false);
		}
	};
	return (
		<div
			className="zammad-actions"
			ref={toolbar}
			role="toolbar"
			aria-label={t("Действия с тикетом")}
			data-workspace={workspace || undefined}
			onKeyDown={(event) => {
				if (event.key !== "Escape" || !more || event.defaultPrevented) return;
				event.preventDefault();
				event.stopPropagation();
				if (menu) {
					setMenu(null);
					return;
				}
				setMore(false);
				moreButton.current?.focus();
			}}
		>
			{canTake && (
				<button
					type="button"
					className="zammad-action"
					data-primary="true"
					disabled={taking}
					onClick={() => void take()}
				>
					<Hand size={14} aria-hidden="true" />{" "}
					{taking ? t("Назначаю…") : t("Взять себе")}
				</button>
			)}
			{responseFirst}
			{workspace && (
				<button
					type="button"
					className="zammad-action ticket-more-actions"
					ref={moreButton}
					aria-expanded={more}
					aria-controls={secondaryId}
					onClick={() => {
						setMore(!more);
						if (more) setMenu(null);
					}}
				>
					<MoreHorizontal size={15} aria-hidden="true" /> {t("Ещё")}
				</button>
			)}
			<div
				className="ticket-secondary-actions"
				data-compact={workspace || undefined}
				data-expanded={more || undefined}
				id={secondaryId}
			>
				{workspace && !responseFirst && primaryReply}

				{!closed && (
					<span className="zammad-action-wrap">
						<button
							type="button"
							className="zammad-action"
							aria-expanded={menu === "move"}
							onClick={() => setMenu(menu === "move" ? null : "move")}
						>
							<ArrowRightLeft size={14} aria-hidden="true" /> {t("Передать в…")}
						</button>
						{menu === "move" && (
							<div
								className="zammad-action-menu"
								role="menu"
								aria-label={t("Передать в команду")}
							>
								<span className="zammad-action-menu-title" aria-hidden="true">
									{t("Передать в команду")}
								</span>
								{groups
									.filter((group) => group !== ticket.group)
									.map((group) => (
										<button
											type="button"
											role="menuitem"
											key={group}
											onClick={() => {
												onUpdate({ group, owner: null });
												setMenu(null);
											}}
										>
											{groupLabel(group)}
										</button>
									))}
							</div>
						)}
					</span>
				)}
				{!closed &&
					(!workspace || reminderState) &&
					(ticket.stateType ?? ticket.state) !== "pending reminder" && (
						<button
							type="button"
							className="zammad-action"
							onClick={() =>
								onUpdate({ state: reminderState ?? "pending reminder" })
							}
							title={t("Напомнит через сутки")}
						>
							<Hourglass size={14} aria-hidden="true" />{" "}
							{t("Отложить на сутки")}
						</button>
					)}
				{closed ? (
					<button
						type="button"
						className="zammad-action"
						disabled={workspace && !openState}
						onClick={() => onUpdate({ state: openState ?? "open" })}
					>
						{t("Открыть снова")}
					</button>
				) : (
					<span className="zammad-action-wrap">
						<button
							type="button"
							className="zammad-action"
							data-tone="done"
							data-primary={(!workspace && !canTake) || undefined}
							aria-expanded={menu === "resolve"}
							onClick={() => setMenu(menu === "resolve" ? null : "resolve")}
						>
							<CheckCircle2 size={14} aria-hidden="true" /> {t("Решено")}
						</button>
						{menu === "resolve" && (
							<div
								className="zammad-action-menu zammad-resolve"
								role="dialog"
								aria-label={t("Решено")}
							>
								<label>
									<span>{t("Итог для игрока")}</span>
									<textarea
										className="ui-input ticket-textarea"
										rows={3}
										maxLength={2000}
										// biome-ignore lint/a11y/noAutofocus: the popover is opened to type the result
										autoFocus
										placeholder={t("Что сделали и что сказать игроку")}
										value={summary}
										onChange={(event) => setSummary(event.target.value)}
										onKeyDown={(event: KeyboardEvent) => {
											if (
												event.key === "Enter" &&
												(event.ctrlKey || event.metaKey)
											) {
												event.preventDefault();
												void resolve();
											}
											if (event.key === "Escape") setMenu(null);
										}}
									/>
								</label>
								<p className="ticket-muted">
									{t(
										"Тот, кто создал тикет, получит уведомление и черновик ответа игроку.",
									)}
								</p>
								<Button
									type="button"
									size="small"
									variant="primary"
									disabled={busy}
									onClick={() => void resolve()}
								>
									<CheckCircle2 size={14} aria-hidden="true" />{" "}
									{busy ? t("Закрываем…") : t("Закрыть тикет")}
								</Button>
							</div>
						)}
					</span>
				)}
				{children}
			</div>
		</div>
	);
}

/* ---------- The result for the player, once the team solved the ticket ---------- */

const summaryHead = "Итог для игрока:";
/** The last result the team left when it solved the ticket. */
export function ticketSummary(ticket: ZammadTicket) {
	const note = ticket.articles.findLast(
		(article) => article.internal && article.body.startsWith(summaryHead),
	);
	return note ? note.body.slice(summaryHead.length).trim() : null;
}

export const isSummaryNote = (body: string) => body.startsWith(summaryHead);

export function ResolvedBanner({
	summary,
	onAnswer,
	answerLabel,
}: {
	summary: string;
	onAnswer: () => void;
	answerLabel: string;
}) {
	return (
		<section className="zammad-resolved" aria-label={t("Тикет решён")}>
			<CheckCircle2 size={16} aria-hidden="true" />
			<div>
				<strong>{t("Команда решила тикет")}</strong>
				<p>{summary || t("Итог не указан.")}</p>
			</div>
			<Button type="button" size="small" variant="primary" onClick={onAnswer}>
				{answerLabel}
			</Button>
		</section>
	);
}

/* ---------- The player, beside the ticket ---------- */

export function PlayerPanel({
	ticket,
	note,
	letters,
	onOpen,
	children,
}: {
	ticket: ZammadTicket;
	note: SourceNote | null;
	letters: { id: string; title: string; number?: string }[];
	onOpen: (id: string) => void;
	children?: ReactNode;
}) {
	const email = ticket.customer.email;
	const others = useQuery({
		queryKey: ["zammad", "player", email.trim().toLowerCase()],
		queryFn: ({ signal }) => zammadService.player(email, signal),
		enabled: email.includes("@"),
		retry: false,
		staleTime: 30_000,
	});
	const tickets = (others.data?.tickets ?? []).filter(
		(item) => item.id !== ticket.id,
	);
	// What the request card above already says is not repeated here.
	const inNote = (label: string) =>
		Boolean(note?.fields.some(([name]) => name === label));
	const facts = [
		[t("Логин"), inNote("Логин") ? undefined : ticket.player?.login],
		[t("Проект"), inNote("Проект") ? undefined : ticket.player?.project],
	].filter((item): item is [string, string] => Boolean(item[1]));
	return (
		<section
			className="zammad-side-card zammad-player-panel"
			aria-label={t("Игрок")}
		>
			<h4>{t("Игрок")}</h4>
			{children}
			{facts.length > 0 && (
				<dl>
					{facts.map(([label, value]) => (
						<div key={label}>
							<dt>{label}</dt>
							<dd>{tv(value)}</dd>
						</div>
					))}
				</dl>
			)}
			<BackofficeCard
				email={email}
				login={
					ticket.player?.login ??
					note?.fields.find(([name]) => name === "Логин")?.[1]
				}
				project={
					ticket.player?.project ??
					note?.fields.find(([name]) => name === "Проект")?.[1]
				}
			/>
			{(tickets.length > 0 || letters.length > 0) && (
				<div className="zammad-player-links">
					<span className="ticket-muted">{t("Ещё у игрока")}</span>
					<ul>
						{tickets.map((item) => (
							<li key={item.id}>
								<button type="button" onClick={() => onOpen(item.id)}>
									<TicketIcon size={12} aria-hidden="true" />#{item.number} ·{" "}
									{item.title}
								</button>
							</li>
						))}
						{letters.map((item) => (
							<li key={item.id}>
								<button type="button" onClick={() => onOpen(item.id)}>
									<Mail size={12} aria-hidden="true" />
									{item.number ? `#${item.number} · ` : ""}
									{item.title}
								</button>
							</li>
						))}
					</ul>
				</div>
			)}
		</section>
	);
}

/* ---------- @mentions in the team's messages ---------- */

const mentionAt = /(^|\s)@([\p{L}\p{N}._-]*)$/u;

/** A textarea that offers colleagues after "@"; the server tells the mentioned ones. */
export function MentionTextarea({
	value,
	onChange,
	people,
	onSubmit,
	...props
}: {
	value: string;
	onChange: (value: string) => void;
	people: string[];
	onSubmit: () => void;
	"aria-label": string;
	"aria-describedby"?: string;
	placeholder: string;
}) {
	const field = useRef<HTMLTextAreaElement>(null);
	const [query, setQuery] = useState<string | null>(null);
	const [index, setIndex] = useState(0);
	const found =
		query === null
			? []
			: people
					.filter((name) => name.toLowerCase().includes(query.toLowerCase()))
					.slice(0, 6);
	const update = (next: string, caret: number) => {
		onChange(next);
		const match = mentionAt.exec(next.slice(0, caret));
		setQuery(match ? match[2] : null);
		setIndex(0);
	};
	const pick = (name: string) => {
		const element = field.current;
		const caret = element?.selectionStart ?? value.length;
		const before = value.slice(0, caret).replace(mentionAt, `$1@${name} `);
		const next = before + value.slice(caret);
		onChange(next);
		setQuery(null);
		requestAnimationFrame(() => {
			element?.focus();
			element?.setSelectionRange(before.length, before.length);
		});
	};
	return (
		<div className="zammad-mention">
			<textarea
				ref={field}
				className="ui-input ticket-textarea"
				rows={3}
				{...props}
				value={value}
				onChange={(event) =>
					update(event.target.value, event.target.selectionStart)
				}
				onKeyDown={(event) => {
					if (found.length) {
						if (event.key === "ArrowDown" || event.key === "ArrowUp") {
							event.preventDefault();
							const step = event.key === "ArrowDown" ? 1 : -1;
							setIndex((index + step + found.length) % found.length);
							return;
						}
						if (event.key === "Enter" || event.key === "Tab") {
							event.preventDefault();
							pick(found[index]);
							return;
						}
						if (event.key === "Escape") {
							event.stopPropagation();
							setQuery(null);
							return;
						}
					}
					if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
						event.preventDefault();
						onSubmit();
					}
				}}
			/>
			{found.length > 0 && (
				<ul className="zammad-mention-list" aria-label={t("Упомянуть коллегу")}>
					{found.map((name, position) => (
						<li key={name} data-active={position === index}>
							<button
								type="button"
								aria-current={position === index || undefined}
								onMouseDown={(event) => event.preventDefault()}
								onClick={() => pick(name)}
							>
								@{name}
							</button>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

/* ---------- Files of a message: pictures shown, the rest downloaded ---------- */

type ArticleFile = { id: number; name: string; size: number; type: string };

function FileThumb({
	ticketId,
	articleId,
	file,
}: {
	ticketId: string;
	articleId: string;
	file: ArticleFile;
}) {
	const image = file.type.startsWith("image/") && file.size < 5_000_000;
	const blob = useQuery({
		queryKey: ["zammad", "file", ticketId, articleId, file.id],
		queryFn: ({ signal }) =>
			zammadService.file(ticketId, articleId, file.id, signal),
		enabled: image,
		staleTime: Number.POSITIVE_INFINITY,
		retry: false,
	});
	const [url, setUrl] = useState<string>();
	useEffect(() => {
		if (!blob.data) return;
		const next = URL.createObjectURL(blob.data);
		setUrl(next);
		return () => URL.revokeObjectURL(next);
	}, [blob.data]);
	const download = async () => {
		const data =
			blob.data ?? (await zammadService.file(ticketId, articleId, file.id));
		const link = document.createElement("a");
		const href = URL.createObjectURL(data);
		link.href = href;
		link.download = file.name;
		link.click();
		setTimeout(() => URL.revokeObjectURL(href), 1_000);
	};
	return (
		<button
			type="button"
			className="zammad-file"
			data-image={Boolean(url) || undefined}
			title={t("Скачать {name}", { name: file.name })}
			onClick={() => void download().catch(() => {})}
		>
			{url ? (
				<img src={url} alt={file.name} />
			) : (
				<Paperclip size={12} aria-hidden="true" />
			)}
			<span>{file.name}</span>
		</button>
	);
}

export function ArticleFiles({
	ticketId,
	articleId,
	files,
}: {
	ticketId: string;
	articleId: string;
	files?: ArticleFile[];
}) {
	if (!files?.length) return null;
	return (
		<span className="zammad-files">
			{files.map((file) => (
				<FileThumb
					key={file.id}
					ticketId={ticketId}
					articleId={articleId}
					file={file}
				/>
			))}
		</span>
	);
}
