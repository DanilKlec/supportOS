import { useMutation } from "@tanstack/react-query";
import {
	ArrowLeft,
	ChevronDown,
	Clock3,
	FileText,
	Languages,
	Mail,
	MessageSquareText,
	Paperclip,
	Plus,
	Send,
	X,
} from "lucide-react";
import {
	type FormEvent,
	useDeferredValue,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import { confirmAction } from "@/components/ui/ConfirmDialog";
import {
	type Mailbox,
	type MailDraft,
	type MailTemplate,
	mailService,
} from "@/services/mail.service";
import { translatorService } from "@/services/translator.service";
import { ErrorToast } from "@/shared/errors/error-toasts";
import { t } from "@/shared/i18n";
import { adjacentTemplateVariable } from "@/shared/lib/chat-bind-variables";
import { mailHtmlLimit, mailTextHtml } from "../../../shared/mail-layout.js";
import { MailBindPicker } from "./MailBindPicker";
import { MailHtmlPreview } from "./MailHtmlPreview";
import { MailTemplates } from "./MailTemplates";
import {
	fillMailTemplate,
	mailRecipientContext,
} from "./mail-template-variables";

export const emptyMailDraft: MailDraft = {
	to: "",
	cc: "",
	bcc: "",
	subject: "",
	text: "",
	attachments: [],
};

async function encodeFile(file: File) {
	const data = await new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
		reader.onerror = () =>
			reject(new Error(t("Не удалось прочитать {name}", { name: file.name })));
		reader.readAsDataURL(file);
	});
	return { name: file.name, data };
}

function recipientAddresses(value: string) {
	return value
		.split(/[,;](?=(?:[^"]*"[^"]*")*[^"]*$)/)
		.map((part) => {
			const entry = part.trim();
			return /<([^<>]+)>$/.exec(entry)?.[1] ?? entry;
		})
		.filter(Boolean);
}

function readRecentRecipients(key: string | undefined): string[] {
	try {
		const saved: unknown = key && JSON.parse(localStorage.getItem(key) ?? "[]");
		return Array.isArray(saved)
			? saved.filter((email): email is string => typeof email === "string")
			: [];
	} catch {
		return [];
	}
}

export type MailComposerAction =
	| "send"
	| "send-close"
	| "send-wait"
	| "send-next"
	| "save"
	| "delete";

type MailDispatch = Extract<MailComposerAction, `send${string}`>;

export type MailWorkingCopy = {
	fields: MailDraft;
	files: { id: string; file: File }[];
	dispatch?: MailDispatch;
};

export function MailComposer({
	box,
	userId,
	draft,
	inline,
	workingCopy,
	onWorkingCopy,
	canTakeNext,
	draftBusy,
	beforeSend,
	afterSend,
	onDone,
	onActionDone,
	onClose,
	playerText,
}: {
	box: Mailbox;
	userId?: string;
	draft: MailDraft;
	inline?: boolean;
	workingCopy?: MailWorkingCopy;
	onWorkingCopy?: (copy: MailWorkingCopy) => void;
	canTakeNext?: boolean;
	draftBusy?: boolean;
	beforeSend?: () => boolean;
	afterSend?: () => void;
	onDone?: (message: string) => void;
	onActionDone?: (
		message: string,
		action: MailComposerAction,
	) => void | Promise<void>;
	onClose: () => void;
	/** What the player wrote, to offer translating the reply into their language. */
	playerText?: string;
}) {
	const [fields, setFields] = useState(workingCopy?.fields ?? draft);
	const [dispatch, setDispatch] = useState<MailDispatch>(
		workingCopy?.dispatch ?? "send",
	);
	const dispatchLabel = t(
		dispatch === "send-wait"
			? "Отправить и ждать игрока"
			: dispatch === "send-close"
				? "Отправить и закрыть"
				: dispatch === "send-next" && canTakeNext
					? "Отправить и взять следующий"
					: "Отправить",
	);
	const playerLanguage = playerText?.trim()
		? translatorService.detectLanguage(playerText)
		: undefined;
	const writtenIn = fields.text.trim()
		? translatorService.detectLanguage(fields.text)
		: undefined;
	const translation = useMutation({
		mutationFn: async (target: string) => {
			const { text } = await translatorService.translate(
				{ text: fields.text, fromLanguage: "auto", toLanguage: target },
				{ requireIntact: false },
			);
			return text;
		},
		onSuccess: (text) =>
			setFields((current) => ({ ...current, text, html: undefined })),
		onError: (failure) =>
			setError(t("Не удалось перевести: {error}", { error: failure.message })),
	});
	const [files, setFiles] = useState<MailWorkingCopy["files"]>(
		workingCopy?.files ?? [],
	);
	useEffect(() => {
		onWorkingCopy?.({ fields, files, dispatch });
	}, [fields, files, dispatch, onWorkingCopy]);
	const [copies, setCopies] = useState(Boolean(draft.cc || draft.bcc));
	const [error, setError] = useState("");
	const [confirmClose, setConfirmClose] = useState(false);
	const [showTemplates, setShowTemplates] = useState(false);
	const [showBinds, setShowBinds] = useState(false);
	const [bindError, setBindError] = useState<string>();
	const openBinds = () => {
		templateCursor.current = messageInput.current?.selectionStart;
		setBindError(undefined);
		setShowBinds(true);
	};
	const [bodyView, setBodyView] = useState<"preview" | "html" | "text">(
		"preview",
	);
	const richContent = useDeferredValue(fields.html);
	const messageInput = useRef<HTMLTextAreaElement>(null);
	const templateCursor = useRef<number | undefined>(undefined);
	const recentKey =
		userId && `supportos:mail:recent-recipients:${userId}:${box.id}`;
	const [recentRecipients] = useState(() => readRecentRecipients(recentKey));
	const [showRecent, setShowRecent] = useState(false);
	const recentId = useId();
	const addressesInField = new Set(
		recipientAddresses(fields.to).map((email) => email.toLowerCase()),
	);
	const availableRecipients = recentRecipients.filter(
		(email) => !addressesInField.has(email.toLowerCase()),
	);
	const fileInput = useRef<HTMLInputElement>(null);
	const toInput = useRef<HTMLInputElement>(null);
	const mutation = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: async (action: MailComposerAction) => {
			if (action === "delete" && fields.draftId) {
				await mailService.deleteDraft(box.id, fields.draftId);
				return t("Черновик удалён");
			}
			const payload = {
				...fields,
				attachments: await Promise.all(
					files.map(({ file }) => encodeFile(file)),
				),
			};
			if (action.startsWith("send")) {
				const result = await mailService.send(box.id, payload);
				return result.staffSenderMissing
					? t("Письмо отправлено. Имя сотрудника не сохранилось.")
					: t("Письмо отправлено");
			}
			await mailService.save(box.id, payload);
			return t("Черновик сохранён");
		},
		onSuccess: async (notice, action) => {
			if (action.startsWith("send") && recentKey) {
				const recipients = new Map<string, string>();
				for (const email of [
					...recipientAddresses(fields.to),
					...readRecentRecipients(recentKey),
				]) {
					const normalized = email.toLowerCase();
					if (!recipients.has(normalized)) recipients.set(normalized, email);
				}
				try {
					localStorage.setItem(
						recentKey,
						JSON.stringify([...recipients.values()].slice(0, 12)),
					);
				} catch {
					// A browser storage failure must not affect an already sent message.
				}
			}
			if (onActionDone) await onActionDone(notice, action);
			else onDone?.(notice);
		},
		onError: (issue) => setError(issue.message),
		onSettled: (_value, _error, action) => {
			if (action.startsWith("send")) afterSend?.();
		},
	});
	const change = (
		key: "to" | "cc" | "bcc" | "subject" | "text" | "html",
		value: string,
	) => setFields((current) => ({ ...current, [key]: value }));
	const close = () => {
		if (mutation.isPending) return;
		if (fields !== draft || files.length) setConfirmClose(true);
		else onClose();
	};
	const send = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!mutation.isPending && !draftBusy && (!beforeSend || beforeSend()))
			mutation.mutate(
				dispatch === "send-next" && !canTakeNext ? "send" : dispatch,
			);
	};
	const insertTemplate = (
		source: Pick<MailTemplate, "subject" | "body" | "html">,
	) => {
		// The client's name and address come from the only recipient; the rest stays to type over.
		const filled = fillMailTemplate(source, mailRecipientContext(fields.to));
		const template = { ...source, ...filled };
		const cursor =
			fields.html != null
				? fields.text.length
				: (templateCursor.current ?? fields.text.length);
		const before = fields.text.slice(0, cursor);
		const after = fields.text.slice(cursor);
		const prefix = before && !before.endsWith("\n") ? `${before}\n\n` : before;
		const suffix = after && !after.startsWith("\n") ? `\n\n${after}` : after;
		const text = `${prefix}${template.body}${suffix}`;
		const html =
			fields.html != null
				? `${fields.html}${template.html ?? mailTextHtml(`\n\n${template.body}`)}`
				: template.html
					? `${mailTextHtml(prefix)}${template.html}${mailTextHtml(suffix)}`
					: undefined;
		if (text.length > 200000 || (html?.length ?? 0) > mailHtmlLimit)
			return t("Шаблон увеличит письмо сверх допустимого размера.");
		setFields({
			...fields,
			text,
			html,
			subject: fields.subject.trim() ? fields.subject : template.subject,
		});
		setShowTemplates(false);
		if (html != null) setBodyView("preview");
		requestAnimationFrame(() => {
			messageInput.current?.focus({ preventScroll: true });
			const [start, end] =
				filled.firstUnfilled && html == null
					? [
							prefix.length + filled.firstUnfilled.start,
							prefix.length + filled.firstUnfilled.end,
						]
					: [
							prefix.length + template.body.length,
							prefix.length + template.body.length,
						];
			messageInput.current?.setSelectionRange(start, end);
		});
	};
	const title = draft.threadId
		? t("Ответ на письмо")
		: draft.draftId
			? t("Черновик")
			: /^fwd:/i.test(draft.subject)
				? t("Переслать письмо")
				: t("Новое письмо");
	return (
		<div className={inline ? "ticket-mail-inline" : "mail-overlay"}>
			<section
				aria-label={
					draft.threadId ? t("Ответ на письмо") : t("Редактор письма")
				}
				className="mail-modal mail-composer"
				data-templates={showTemplates}
			>
				<header className="mail-modal-heading">
					<div>
						<h2>{showTemplates ? t("Шаблоны писем") : title}</h2>
						<p>{box.address}</p>
					</div>
					<div className="mail-composer-tools">
						{!showTemplates && (
							<button
								type="button"
								className="mail-button"
								aria-expanded={showBinds}
								title={t("Бинды (Ctrl + /)")}
								disabled={mutation.isPending}
								onClick={() => (showBinds ? setShowBinds(false) : openBinds())}
							>
								<MessageSquareText size={15} aria-hidden="true" />
								<span className="mail-tool-label">{t("Бинды")}</span>
							</button>
						)}
						<button
							type="button"
							className="mail-button"
							aria-expanded={showTemplates}
							disabled={mutation.isPending}
							onClick={() => {
								if (!showTemplates)
									templateCursor.current = messageInput.current?.selectionStart;
								setShowTemplates(!showTemplates);
							}}
						>
							{showTemplates ? (
								<ArrowLeft size={15} aria-hidden="true" />
							) : (
								<FileText size={15} aria-hidden="true" />
							)}
							<span className="mail-tool-label">
								{showTemplates ? t("К письму") : t("Шаблоны")}
							</span>
						</button>
						{!showTemplates &&
							playerLanguage &&
							writtenIn &&
							writtenIn !== playerLanguage && (
								<button
									type="button"
									className="mail-button"
									title={t(
										"Перевести текст письма на язык игрока. Оформление шаблона заменится обычным текстом.",
									)}
									disabled={mutation.isPending || translation.isPending}
									onClick={() => translation.mutate(playerLanguage)}
								>
									<Languages size={15} aria-hidden="true" />
									<span className="mail-tool-label">
										{translation.isPending
											? t("Перевожу…")
											: t("На язык игрока ({language})", {
													language: playerLanguage.toUpperCase(),
												})}
									</span>
								</button>
							)}
						{!showTemplates && (
							<button
								type="button"
								className="mail-icon"
								aria-label={t("Закрыть редактор")}
								disabled={mutation.isPending}
								onClick={close}
							>
								<X size={17} />
							</button>
						)}
					</div>
				</header>
				{showTemplates ? (
					<MailTemplates
						box={box.id}
						userId={userId}
						onInsert={insertTemplate}
					/>
				) : (
					<form
						className="mail-compose-fields"
						onSubmit={send}
						onKeyDown={(event) => {
							if (
								(event.ctrlKey || event.metaKey) &&
								!event.altKey &&
								!event.shiftKey &&
								event.code === "Slash"
							) {
								// Ctrl/⌘+/ opens binds, as in chats.
								event.preventDefault();
								openBinds();
								return;
							}
							if (event.key === "Escape") {
								close();
								return;
							}
							if (
								event.key === "Tab" &&
								event.target === messageInput.current &&
								!event.altKey &&
								!event.ctrlKey &&
								!event.metaKey
							) {
								// Tab / Shift+Tab walk through the template's unfilled {variables}.
								const body = messageInput.current;
								const variable = adjacentTemplateVariable(
									body.value,
									body.selectionStart,
									body.selectionEnd,
									event.shiftKey,
								);
								if (variable) {
									event.preventDefault();
									body.setSelectionRange(variable.start, variable.end);
								}
								return;
							}
							if (event.key !== "Enter" || event.nativeEvent.isComposing)
								return;
							if (event.ctrlKey || event.metaKey) {
								// Ctrl/⌘+Enter sends from any field, including the message body.
								event.preventDefault();
								if (!mutation.isPending) event.currentTarget.requestSubmit();
								return;
							}
							// A plain Enter in a one-line field must not send the whole letter.
							if (
								event.target instanceof HTMLInputElement &&
								event.target.type !== "checkbox" &&
								event.target.type !== "radio" &&
								event.target.type !== "file"
							)
								event.preventDefault();
						}}
					>
						{showBinds && (
							<MailBindPicker
								onClose={() => {
									setShowBinds(false);
									messageInput.current?.focus({ preventScroll: true });
								}}
								onInsert={(content) => {
									const error = insertTemplate({
										subject: "",
										body: content,
										html: null,
									});
									setBindError(error);
									if (!error) setShowBinds(false);
								}}
							/>
						)}
						<ErrorToast message={bindError} />
						<fieldset className="contents" disabled={mutation.isPending}>
							<legend className="sr-only">{t("Письмо")}</legend>
							<div className="mail-recipient-line">
								<label className="mail-field grow">
									{t("Кому")}
									<input
										ref={toInput}
										autoComplete="off"
										value={fields.to}
										onChange={(e) => change("to", e.target.value)}
										placeholder={t("Адреса через запятую")}
									/>
								</label>
								{!copies && (
									<button
										type="button"
										className="mail-button mail-copy-trigger self-end"
										onClick={() => setCopies(true)}
									>
										{t("Копия")}
									</button>
								)}
							</div>
							{availableRecipients.length > 0 && (
								<div className="mail-recent">
									<button
										type="button"
										className="mail-button mail-recents-trigger"
										aria-expanded={showRecent}
										aria-controls={recentId}
										onClick={() => setShowRecent(!showRecent)}
									>
										<Clock3 size={14} aria-hidden="true" />{" "}
										{t("Недавние адресаты")}
										<ChevronDown size={13} aria-hidden="true" />
									</button>
									{showRecent && (
										<ul
											className="mail-recent-options mail-float supportos-scroll"
											id={recentId}
											aria-label={t("Недавние адресаты")}
										>
											{availableRecipients.map((email) => (
												<li key={email}>
													<button
														type="button"
														className="mail-recent-option"
														title={email}
														onClick={() => {
															const current = fields.to.trim();
															change(
																"to",
																current
																	? `${current.replace(/[,;]\s*$/, "")}, ${email}`
																	: email,
															);
															setShowRecent(false);
															toInput.current?.focus();
														}}
													>
														<Mail size={15} aria-hidden="true" />
														<span>{email}</span>
														<Plus size={14} aria-hidden="true" />
													</button>
												</li>
											))}
										</ul>
									)}
								</div>
							)}
							{copies && (
								<div className="mail-copies">
									<label className="mail-field">
										{t("Копия")}
										<input
											value={fields.cc}
											onChange={(e) => change("cc", e.target.value)}
										/>
									</label>
									<label className="mail-field">
										{t("Скрытая копия")}
										<input
											value={fields.bcc}
											onChange={(e) => change("bcc", e.target.value)}
										/>
									</label>
								</div>
							)}
							<label className="mail-field">
								{t("Тема")}
								<input
									maxLength={500}
									value={fields.subject}
									onChange={(e) => change("subject", e.target.value)}
								/>
							</label>
							{fields.html != null && (
								<nav
									className="mail-template-scopes"
									aria-label={t("Представление письма")}
								>
									{(
										[
											["preview", t("Предпросмотр")],
											["html", t("HTML-код")],
											["text", t("Текстовая версия")],
										] as const
									).map(([view, label]) => (
										<button
											key={view}
											type="button"
											className="mail-category"
											aria-pressed={bodyView === view}
											onClick={() => setBodyView(view)}
										>
											{label}
										</button>
									))}
									<button
										type="button"
										className="mail-category"
										onClick={() =>
											setFields((current) => ({ ...current, html: undefined }))
										}
									>
										{t("Убрать вёрстку")}
									</button>
								</nav>
							)}
							{fields.html == null || bodyView === "text" ? (
								<label className="mail-field mail-body-field">
									{fields.html == null
										? t("Сообщение")
										: t("Текст письма без вёрстки")}
									<textarea
										ref={messageInput}
										maxLength={200000}
										value={fields.text}
										onChange={(e) => change("text", e.target.value)}
									/>
								</label>
							) : bodyView === "html" ? (
								<label className="mail-field">
									{t("HTML письма")}
									<textarea
										className="mail-html-source"
										spellCheck={false}
										maxLength={mailHtmlLimit}
										value={fields.html}
										onChange={(e) => change("html", e.target.value)}
									/>
								</label>
							) : richContent ? (
								<MailHtmlPreview html={richContent} fit="desktop" />
							) : (
								<p className="mail-layout-empty">
									{t("Добавьте содержимое на вкладке «HTML-код».")}
								</p>
							)}
							{fields.preservedAttachments && (
								<p className="mail-muted">
									{t("Вложения черновика сохранятся при отправке.")}
								</p>
							)}
							{files.length > 0 && (
								<ul className="mail-files">
									{files.map(({ id, file }) => (
										<li key={id}>
											<span>{file.name}</span>
											<button
												type="button"
												className="mail-icon"
												aria-label={t("Убрать {name}", { name: file.name })}
												onClick={() =>
													setFiles((current) =>
														current.filter((item) => item.id !== id),
													)
												}
											>
												<X size={13} />
											</button>
										</li>
									))}
								</ul>
							)}
							<ErrorToast message={error} />
							{confirmClose ? (
								<div className="mail-notice">
									<p>
										{fields.draftId
											? t("Закрыть редактор без сохранения изменений?")
											: t("Сохранить письмо как черновик?")}
									</p>
									<div className="flex flex-wrap gap-2">
										<button
											type="button"
											className="mail-button"
											onClick={() => mutation.mutate("save")}
										>
											{t("Сохранить")}
										</button>
										<button
											type="button"
											className="mail-button"
											onClick={onClose}
										>
											{t("Закрыть без сохранения")}
										</button>
										<button
											type="button"
											className="mail-button"
											onClick={() => setConfirmClose(false)}
										>
											{t("Продолжить")}
										</button>
									</div>
								</div>
							) : null}
							<footer className="mail-compose-actions">
								{inline && draft.threadId && (
									<select
										className="ui-input ticket-after-send"
										aria-label={t("После ответа")}
										value={
											dispatch === "send-next" && !canTakeNext
												? "send"
												: dispatch
										}
										disabled={draftBusy || mutation.isPending}
										onChange={(event) => {
											const value = event.target.value;
											setDispatch(
												value === "send-next" ||
													value === "send-wait" ||
													value === "send-close"
													? value
													: "send",
											);
										}}
									>
										<option value="send">{t("Остаться в тикете")}</option>
										<option value="send-wait">{t("Ждать игрока")}</option>
										<option value="send-close">{t("Закрыть тикет")}</option>
										{canTakeNext && (
											<option value="send-next">{t("Взять следующий")}</option>
										)}
									</select>
								)}
								<button
									type="submit"
									title={t("Отправить (Ctrl+Enter)")}
									disabled={draftBusy || mutation.isPending}
									className="mail-button"
									data-primary="true"
								>
									<Send size={14} /> {dispatchLabel}
								</button>
								<button
									type="button"
									className="mail-button"
									aria-label={t("Сохранить черновик")}
									onClick={() => mutation.mutate("save")}
								>
									<span className="mail-draft-label">
										{t("Сохранить черновик")}
									</span>
									<span className="mail-draft-short" aria-hidden="true">
										{t("В черновик")}
									</span>
								</button>
								<button
									type="button"
									className="mail-icon"
									title={t("Прикрепить файлы")}
									aria-label={t("Прикрепить файлы")}
									onClick={() => fileInput.current?.click()}
								>
									<Paperclip size={17} />
								</button>
								{fields.draftId && (
									<button
										type="button"
										className="mail-button mail-delete"
										onClick={async () => {
											if (
												await confirmAction({
													title: t("Удалить этот черновик из Gmail?"),
													confirmLabel: t("Удалить черновик"),
													danger: true,
												})
											)
												mutation.mutate("delete");
										}}
									>
										{t("Удалить черновик")}
									</button>
								)}
							</footer>
							<input
								ref={fileInput}
								className="hidden"
								type="file"
								multiple
								onChange={(event) => {
									const next = [
										...files,
										...Array.from(event.target.files ?? [], (file) => ({
											id: crypto.randomUUID(),
											file,
										})),
									];
									event.target.value = "";
									if (
										next.some(({ file }) => file.size === 0) ||
										next.length > 8 ||
										next.reduce((total, { file }) => total + file.size, 0) >
											2_500_000
									) {
										setError(
											t(
												"Можно прикрепить до 8 непустых файлов общим размером до 2,5 МБ.",
											),
										);
										return;
									}
									setError("");
									setFiles(next);
								}}
							/>
						</fieldset>
					</form>
				)}
			</section>
		</div>
	);
}
