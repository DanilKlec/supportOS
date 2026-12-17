import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import {
	ArrowLeft,
	Download,
	Forward,
	Reply,
	ReplyAll,
	UserRound,
} from "lucide-react";
import { useEffect } from "react";
import { LoadingState } from "@/components/ui/LoadingState";
import {
	type MailAttachment,
	type MailDraft,
	type MailMessage,
	type MailRow,
	mailService,
} from "@/services/mail.service";
import { ErrorToast } from "@/shared/errors/error-toasts";
import { localeTag, t } from "@/shared/i18n";
import { TranslatedBlock } from "@/shared/translation/content-translation";
import { emptyMailDraft } from "./MailComposer";
import { MailHtmlPreview, plainFromMailPreview } from "./MailHtmlPreview";
import { MailPlayerCard } from "./MailPlayerCard";
import { MailThreadOwner } from "./MailThreadOwner";
import { useMailImages } from "./useMailImages";

const formatter = new Intl.DateTimeFormat(localeTag(), {
	dateStyle: "medium",
	timeStyle: "short",
});
export const mailDate = (timestamp: number) =>
	Number.isFinite(timestamp) && timestamp > 0
		? formatter.format(timestamp)
		: "";

export function plainMailBody(message: MailMessage) {
	return message.text || plainFromMailPreview(message.html);
}

function MailBody({ message }: { message: MailMessage }) {
	const [showImages, setShowImages] = useMailImages();
	if (message.html)
		return (
			<MailHtmlPreview
				html={message.html}
				title={t("Содержимое письма")}
				reading
				images={{ shown: showImages, onChange: setShowImages }}
			/>
		);
	if (message.text)
		return <div className="mail-message-body">{message.text}</div>;
	return <p className="mail-muted">{t("Письмо без текста")}</p>;
}

const specificAddress = (value: string) =>
	(/<([^<>]+)>$/.exec(value)?.[1] ?? value).trim().toLowerCase();

/** A reply to one letter of the thread, from the mailbox at address. */
export function replyDraft(
	message: MailMessage,
	address: string,
	all = false,
): MailDraft {
	const sender = message.replyTo || message.from;
	const to = specificAddress(sender) === address ? message.to : sender;
	const copy = [message.to, message.cc]
		.filter(Boolean)
		.flatMap((list) => list.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/));
	const cc = all
		? [
				...new Set(
					copy
						.map(specificAddress)
						.filter(
							(email) =>
								email && ![address, specificAddress(to)].includes(email),
						),
				),
			].join(", ")
		: "";
	return {
		...emptyMailDraft,
		to,
		cc,
		subject: /^re:/i.test(message.subject)
			? message.subject
			: `Re: ${message.subject}`,
		threadId: message.threadId,
		replyId: message.messageId ?? undefined,
	};
}

function MessageCard({
	message,
	box,
	address,
	onCompose,
}: {
	message: MailMessage;
	box: string;
	address: string;
	onCompose: (draft: MailDraft) => void;
}) {
	const download = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: async (file: MailAttachment) => {
			const result = await mailService.attachment(box, message.id, file.id);
			const binary = atob(
				result.data.replaceAll("-", "+").replaceAll("_", "/"),
			);
			const bytes = Uint8Array.from(binary, (letter) => letter.charCodeAt(0));
			const url = URL.createObjectURL(
				new Blob([bytes], { type: "application/octet-stream" }),
			);
			const anchor = document.createElement("a");
			anchor.href = url;
			anchor.download = file.name;
			anchor.click();
			window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
		},
	});
	const from = message.from.trim();
	const fromParts = /^(.*?)\s*<([^<>]+)>$/.exec(from);
	const senderName = fromParts?.[1].trim().replace(/^"|"$/g, "");
	const senderAddress = fromParts?.[2] ?? from;
	const initial =
		Array.from(senderName || senderAddress)[0]?.toLocaleUpperCase() ?? "·";
	const reply = (all = false) => onCompose(replyDraft(message, address, all));
	return (
		<article className="mail-message" data-article={message.id}>
			<header className="mail-message-meta">
				<span className="mail-message-avatar" aria-hidden="true">
					{initial}
				</span>
				<div className="mail-message-sender">
					<h3 title={from}>
						{senderName || senderAddress || t("Отправитель не указан")}
					</h3>
					{senderName && (
						<span className="mail-message-address">{senderAddress}</span>
					)}
					<p>
						{t("Кому")} {message.to || "—"}
						{message.cc ? t(" · Копия {cc}", { cc: message.cc }) : ""}
						{message.bcc
							? t(" · Скрытая копия {bcc}", { bcc: message.bcc })
							: ""}
					</p>
					{message.staffSender && (
						<span className="mail-staff-sender">
							<UserRound size={12} aria-hidden="true" />
							<span>
								{t("Отправил:")} {message.staffSender}
							</span>
						</span>
					)}
				</div>
				<time>{mailDate(message.date)}</time>
			</header>
			<TranslatedBlock text={plainMailBody(message)}>
				<MailBody message={message} />
			</TranslatedBlock>
			{message.clipped && (
				<p className="mail-muted">
					{t(
						"Для просмотра полного текста длинного письма откройте его в Gmail.",
					)}
				</p>
			)}
			{message.attachments.length > 0 && (
				<div className="mail-attachments">
					{message.attachments.map((file) => (
						<button
							type="button"
							key={file.id}
							className="mail-button"
							disabled={download.isPending}
							onClick={() => download.mutate(file)}
						>
							<Download size={13} /> <span>{file.name}</span>
							<small>
								{Math.ceil(file.size / 1024)} {t("КБ")}
							</small>
						</button>
					))}
				</div>
			)}
			<ErrorToast
				message={download.error ? download.error.message : undefined}
			/>
			<footer className="mail-message-actions">
				<button
					type="button"
					className="mail-button mail-message-reply"
					data-mail-hotkey="reply"
					title="Alt + R"
					onClick={() => reply()}
				>
					<Reply size={14} /> {t("Ответить")}
				</button>
				{message.cc && (
					<button
						type="button"
						className="mail-button"
						onClick={() => reply(true)}
					>
						<ReplyAll size={14} /> {t("Ответить всем")}
					</button>
				)}
				<button
					type="button"
					className="mail-button"
					onClick={() =>
						onCompose({
							...emptyMailDraft,
							subject: `Fwd: ${message.subject}`,
							text: `\n\nОтправитель: ${message.from}\nДата: ${mailDate(message.date)}\nТема: ${message.subject}\n\n${plainMailBody(message)}`,
						})
					}
				>
					<Forward size={14} /> {t("Переслать")}
				</button>
			</footer>
		</article>
	);
}

export function MailThread({
	box,
	address,
	row,
	onCompose,
	onBack,
	toolbar,
	organizer,
	userId,
	onPlayerLetters,
}: {
	userId?: string;
	onPlayerLetters?: (email: string) => void;
	box: string;
	address: string;
	row: MailRow;
	onCompose: (draft: MailDraft) => void;
	onBack: () => void;
	toolbar: React.ReactNode;
	organizer: React.ReactNode;
}) {
	const counterpart = row.labels.includes("SENT") && row.to ? row.to : row.from;
	return (
		<section className="mail-thread" aria-label={t("Переписка")}>
			<header className="mail-thread-header">
				<button
					type="button"
					className="mail-icon mail-back"
					onClick={onBack}
					aria-label={t("К списку писем")}
				>
					<ArrowLeft size={18} />
				</button>
				<h2 title={row.subject || undefined}>{row.subject || t("Без темы")}</h2>
				{/* Labels, folder, status, ticket and the player sit in the subject line. */}
				<div className="mail-thread-tools">
					{organizer}
					{!row.draftId && (
						<MailThreadOwner
							box={box}
							threadId={row.threadId}
							initial={row.state}
							userId={userId}
							ticket={{
								from: counterpart,
								subject: row.subject,
								address,
							}}
						/>
					)}
					{!row.draftId && (
						<MailPlayerCard
							box={box}
							threadId={row.threadId}
							from={counterpart}
							onLetters={onPlayerLetters}
						/>
					)}
				</div>
				{toolbar}
			</header>
			<MailMessages
				box={box}
				address={address}
				threadId={row.threadId}
				onCompose={onCompose}
			/>
		</section>
	);
}

/** The letters of one thread, oldest first, each with its reply buttons. */
export function MailMessages({
	box,
	address,
	threadId,
	workspace = false,
	onCompose,
	onLoaded,
}: {
	box: string;
	address: string;
	threadId: string;
	workspace?: boolean;
	onCompose: (draft: MailDraft) => void;
	/** The letters as they load, e.g. to answer the last one from elsewhere. */
	onLoaded?: (messages: MailMessage[]) => void;
}) {
	const thread = useInfiniteQuery({
		queryKey: ["mail", "thread", box, threadId],
		queryFn: ({ pageParam, signal }) =>
			mailService.thread(box, threadId, pageParam, signal),
		initialPageParam: "",
		getNextPageParam: (value) => value.before ?? undefined,
		gcTime: workspace ? 5 * 60_000 : 0,
	});
	const messages = [
		...new Map(
			(thread.data?.pages ?? [])
				.slice()
				.reverse()
				.flatMap(({ messages }) =>
					messages.map((message) => [message.id, message] as const),
				),
		).values(),
	];
	const last = messages.at(-1)?.id;
	// biome-ignore lint/correctness/useExhaustiveDependencies: report when the last letter changes
	useEffect(() => {
		onLoaded?.(messages);
	}, [last, messages.length]);
	return (
		<div className="mail-messages supportos-scroll">
			{thread.isPending ? (
				<LoadingState message={t("Загружаем переписку…")} />
			) : thread.error && !messages.length ? (
				<p role="alert" className="mail-empty mail-error">
					{thread.error.message}
				</p>
			) : (
				<>
					{thread.hasNextPage && (
						<button
							type="button"
							className="mail-button self-center"
							disabled={thread.isFetchingNextPage}
							onClick={() => void thread.fetchNextPage()}
						>
							{t("Более ранние письма")}
						</button>
					)}
					<ErrorToast
						message={thread.error ? thread.error.message : undefined}
					/>
					{messages.map((message) => (
						<MessageCard
							key={message.id}
							message={message}
							box={box}
							address={address}
							onCompose={onCompose}
						/>
					))}
				</>
			)}
		</div>
	);
}
