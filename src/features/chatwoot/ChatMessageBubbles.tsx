import { LockKeyhole, Ticket } from "lucide-react";
import { createElement, type ReactNode } from "react";
import type {
	ChatwootCoachingNote,
	ChatwootMessage,
} from "@/services/chatwoot.service";
import { localeTag, t } from "@/shared/i18n";
import { ChatAvatar } from "./ChatAvatar";
import { chatElapsedTime, useChatClock } from "./ChatClock";
import { dateLabel, timestampMs } from "./chat-dates";

function ReplyTime({ timestamp }: { timestamp?: number }) {
	const now = useChatClock();
	return timestamp ? (
		<time title={new Date(timestampMs(timestamp)).toLocaleString(localeTag())}>
			{dateLabel(timestamp)}{" "}
			<span className="tabular-nums opacity-80">
				· {chatElapsedTime(timestamp, now)} {t("назад")}
			</span>
		</time>
	) : null;
}

export function CoachingBubble({ note }: { note: ChatwootCoachingNote }) {
	return (
		<div className={`flex ${note.own ? "justify-end" : "justify-start"}`}>
			<article
				data-thread-bubble
				aria-label={t("Личная подсказка")}
				className="chat-coaching-message min-w-0 max-w-[min(88%,42rem)]"
			>
				<div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
					<span className="inline-flex items-center gap-1.5 text-xs font-semibold chat-text-hint">
						<LockKeyhole size={12} aria-hidden="true" />{" "}
						{note.own ? t("Лично агенту") : t("Подсказка от супервайзера")}
					</span>
					<span className="text-[11px] text-muted">
						{note.own ? t("Вы") : note.author}
					</span>
				</div>
				<p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">
					{note.content}
				</p>
				<div className="mt-1 text-right text-[11px] text-muted">
					{dateLabel(Date.parse(note.createdAt) / 1000)}
				</div>
			</article>
		</div>
	);
}

export function MessageBubble({
	message,
	onTicket,
}: {
	message: ChatwootMessage;
	/** Start a ticket with this message attached. */
	onTicket?: () => void;
}) {
	const type = String(message.message_type ?? "").toLowerCase();
	const activity = type === "2" || type === "activity";
	const outgoing = type === "1" || type === "outgoing";
	const translation = message.content_attributes;
	if (activity) {
		return (
			<div className="flex justify-center px-3 py-1">
				<div className="max-w-[min(90%,42rem)] rounded-full border border-border/70 bg-surface-elevated/70 px-3 py-1.5 text-center text-[11px] leading-relaxed text-muted">
					{message.content
						? renderMessageContent(message.content)
						: t("Событие диалога")}
					{message.created_at ? (
						<span className="ml-2 whitespace-nowrap text-[11px] opacity-70">
							{dateLabel(message.created_at)}
						</span>
					) : null}
				</div>
			</div>
		);
	}
	return (
		<div className={`flex ${outgoing ? "justify-end" : "justify-start"}`}>
			<article
				data-thread-bubble
				data-side={
					message.private ? "note" : outgoing ? "outgoing" : "incoming"
				}
				className={`max-w-[min(88%,42rem)] min-w-0 rounded-2xl px-3 py-2.5 shadow-sm sm:px-4 ${message.private ? "border border-amber-500/20 bg-amber-500/5" : outgoing ? "border border-accent/15 bg-accent/15" : "border border-border/80 bg-surface"}`}
			>
				{message.private && (
					<div className="mb-1 text-[11px] font-semibold uppercase tracking-wide chat-text-warning">
						{t("Внутренняя заметка")}
					</div>
				)}
				{(!outgoing ||
					message.sender?.name ||
					message.sender?.available_name) && (
					<div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-muted">
						{outgoing && (
							<span className="grid size-5 shrink-0 place-items-center overflow-hidden rounded-full bg-surface">
								<ChatAvatar
									src={message.sender?.avatar_url || message.sender?.thumbnail}
									name={message.sender?.name}
								/>
							</span>
						)}
						{message.sender?.available_name ||
							message.sender?.name ||
							t("Игрок")}
					</div>
				)}
				{message.content && (
					<div className="chatwoot-message-content break-words text-[13px] leading-relaxed">
						{renderMessageContent(message.content)}
					</div>
				)}
				{message.attachments?.map((file) => (
					<a
						key={`${file.file_name}-${file.data_url}-${file.file_size}`}
						href={
							file.data_url && /^https?:\/\//i.test(file.data_url)
								? file.data_url
								: undefined
						}
						target={
							file.data_url && /^https?:\/\//i.test(file.data_url)
								? "_blank"
								: undefined
						}
						rel="noreferrer"
						className={`mt-2 block text-xs ${file.data_url && /^https?:\/\//i.test(file.data_url) ? "text-accent underline" : "text-muted"}`}
					>
						{file.file_name || t("Открыть вложение")}
					</a>
				))}
				{outgoing && !message.private && translation?.translation_pending && (
					<p className="mt-1 text-xs text-muted">
						{t("Переводим на язык игрока…")}
					</p>
				)}
				{outgoing && !message.private && translation?.translation_failed && (
					<p className="mt-1 text-xs chat-text-warning">
						{t("Перевод не удался. Игроку отправлен исходный текст.")}
					</p>
				)}
				<div className="mt-1 flex items-center justify-end gap-2 text-[11px] text-muted">
					{onTicket && !outgoing && !message.private && message.content && (
						<button
							type="button"
							className="chat-bubble-ticket"
							title={t("Создать тикет с этим сообщением")}
							onClick={onTicket}
						>
							<Ticket size={11} aria-hidden="true" />
							{t("В тикет")}
						</button>
					)}
					<ReplyTime timestamp={message.created_at} />
				</div>
			</article>
		</div>
	);
}

function renderMessageContent(content: string): ReactNode {
	if (typeof DOMParser === "undefined" || !/<[a-z][\s\S]*>/i.test(content)) {
		return <span className="whitespace-pre-wrap">{content}</span>;
	}
	const parsed = new DOMParser().parseFromString(content, "text/html");
	const blocked = new Set([
		"SCRIPT",
		"STYLE",
		"IFRAME",
		"OBJECT",
		"EMBED",
		"SVG",
		"MATH",
	]);
	const supported = new Set([
		"P",
		"BR",
		"STRONG",
		"B",
		"EM",
		"I",
		"U",
		"S",
		"DEL",
		"CODE",
		"PRE",
		"UL",
		"OL",
		"LI",
		"BLOCKQUOTE",
		"DIV",
		"SPAN",
		"H1",
		"H2",
		"H3",
		"H4",
		"H5",
		"H6",
		"A",
		"TABLE",
		"THEAD",
		"TBODY",
		"TFOOT",
		"TR",
		"TD",
		"TH",
	]);
	const renderNode = (node: Node, path: string): ReactNode => {
		if (node.nodeType === Node.TEXT_NODE) return node.textContent;
		if (!(node instanceof HTMLElement) || blocked.has(node.tagName))
			return null;
		const children = Array.from(node.childNodes).map((child, index) =>
			renderNode(child, `${path}.${index}`),
		);
		if (!supported.has(node.tagName)) return children;
		const tag = node.tagName.toLowerCase();
		if (tag === "a") {
			const href = node.getAttribute("href")?.trim();
			if (!href || !/^(https?:|mailto:)/i.test(href)) return children;
			return createElement(
				"a",
				{
					key: path,
					href,
					target: "_blank",
					rel: "noopener noreferrer",
					className: "text-accent underline underline-offset-2",
				},
				children,
			);
		}
		return createElement(tag, { key: path }, children);
	};
	return Array.from(parsed.body.childNodes).map((node, index) =>
		renderNode(node, String(index)),
	);
}

/** Plain text of a chat message, for quoting it in a ticket. */
export function messagePlainText(content: string) {
	if (typeof DOMParser === "undefined" || !/<[a-z][\s\S]*>/i.test(content))
		return content.trim();
	const parsed = new DOMParser().parseFromString(
		content.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "</p>\n"),
		"text/html",
	);
	return (parsed.body.textContent ?? "").trim();
}

/**
 * The chat's last messages that can be attached to a ticket: the player's and
 * ours, without notes and events. Returns the id of each one beside it.
 */
export function ticketCandidates(messages: ChatwootMessage[], limit = 30) {
	return messages
		.filter((message) => {
			const type = String(message.message_type ?? "").toLowerCase();
			return (
				!message.private &&
				message.id > 0 &&
				["0", "1", "incoming", "outgoing"].includes(type) &&
				(messagePlainText(message.content ?? "") ||
					message.attachments?.some((file) => file.data_url))
			);
		})
		.slice(-limit)
		.map((message) => {
			const type = String(message.message_type ?? "").toLowerCase();
			const incoming = type === "0" || type === "incoming";
			const names = (message.attachments ?? [])
				.map((file) => file.file_name || "file")
				.join(", ");
			return {
				id: message.id,
				from:
					message.sender?.available_name ||
					message.sender?.name ||
					(incoming ? "Игрок" : "Поддержка"),
				at: message.created_at
					? new Date(timestampMs(message.created_at)).toISOString()
					: null,
				text: (messagePlainText(message.content ?? "") || `📎 ${names}`).slice(
					0,
					4000,
				),
				incoming,
				files: (message.attachments ?? [])
					.filter(
						(file) => file.data_url && /^https?:\/\//i.test(file.data_url),
					)
					.map((file) => ({
						name: file.file_name || "file",
						url: file.data_url as string,
					})),
			};
		});
}
