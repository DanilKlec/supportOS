import { useMutation } from "@tanstack/react-query";
import {
	ArrowLeft,
	ChevronDown,
	Clock3,
	FileText,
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
	useId,
	useRef,
	useState,
} from "react";
import {
	type Mailbox,
	type MailDraft,
	type MailTemplate,
	mailService,
} from "@/services/mail.service";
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
			reject(new Error(`Не удалось прочитать ${file.name}`));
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

export function MailComposer({
	box,
	userId,
	draft,
	onDone,
	onClose,
}: {
	box: Mailbox;
	userId?: string;
	draft: MailDraft;
	onDone: (message: string) => void;
	onClose: () => void;
}) {
	const [fields, setFields] = useState(draft);
	const [files, setFiles] = useState<{ id: string; file: File }[]>([]);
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
		mutationFn: async (action: "send" | "save" | "delete") => {
			if (action === "delete" && fields.draftId) {
				await mailService.deleteDraft(box.id, fields.draftId);
				return "Черновик удалён";
			}
			const payload = {
				...fields,
				attachments: await Promise.all(
					files.map(({ file }) => encodeFile(file)),
				),
			};
			if (action === "send") {
				const result = await mailService.send(box.id, payload);
				return result.staffSenderMissing
					? "Письмо отправлено. Имя сотрудника не сохранилось."
					: "Письмо отправлено";
			}
			await mailService.save(box.id, payload);
			return "Черновик сохранён";
		},
		onSuccess: (notice, action) => {
			if (action === "send" && recentKey) {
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
			onDone(notice);
		},
		onError: (issue) => setError(issue.message),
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
		if (!mutation.isPending) mutation.mutate("send");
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
			return "Шаблон увеличит письмо сверх допустимого размера.";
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
		? "Ответ на письмо"
		: draft.draftId
			? "Черновик"
			: /^fwd:/i.test(draft.subject)
				? "Переслать письмо"
				: "Новое письмо";
	return (
		<div className="mail-overlay">
			<section
				aria-label={draft.threadId ? "Ответ на письмо" : "Редактор письма"}
				className="mail-modal mail-composer"
				data-templates={showTemplates}
			>
				<header className="mail-modal-heading">
					<div>
						<h2>{showTemplates ? "Шаблоны писем" : title}</h2>
						<p>{box.address}</p>
					</div>
					<div className="mail-composer-tools">
						{!showTemplates && (
							<button
								type="button"
								className="mail-button"
								aria-expanded={showBinds}
								title="Бинды (Ctrl + /)"
								disabled={mutation.isPending}
								onClick={() => (showBinds ? setShowBinds(false) : openBinds())}
							>
								<MessageSquareText size={15} aria-hidden="true" />
								<span className="mail-tool-label">Бинды</span>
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
								{showTemplates ? "К письму" : "Шаблоны"}
							</span>
						</button>
						{!showTemplates && (
							<button
								type="button"
								className="mail-icon"
								aria-label="Закрыть редактор"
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
									const error = insertTemplate({ subject: "", body: content, html: null });
									setBindError(error);
									if (!error) setShowBinds(false);
								}}
							/>
						)}
						{bindError && <p className="mail-error" role="alert">{bindError}</p>}
						<fieldset className="contents" disabled={mutation.isPending}>
							<legend className="sr-only">Письмо</legend>
							<div className="mail-recipient-line">
								<label className="mail-field grow">
									Кому
									<input
										ref={toInput}
										autoComplete="off"
										value={fields.to}
										onChange={(e) => change("to", e.target.value)}
										placeholder="Адреса через запятую"
									/>
								</label>
								{!copies && (
									<button
										type="button"
										className="mail-button mail-copy-trigger self-end"
										onClick={() => setCopies(true)}
									>
										Копия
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
										<Clock3 size={14} aria-hidden="true" /> Недавние адресаты
										<ChevronDown size={13} aria-hidden="true" />
									</button>
									{showRecent && (
										<ul
											className="mail-recent-options mail-float supportos-scroll"
											id={recentId}
											aria-label="Недавние адресаты"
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
										Копия
										<input
											value={fields.cc}
											onChange={(e) => change("cc", e.target.value)}
										/>
									</label>
									<label className="mail-field">
										Скрытая копия
										<input
											value={fields.bcc}
											onChange={(e) => change("bcc", e.target.value)}
										/>
									</label>
								</div>
							)}
							<label className="mail-field">
								Тема
								<input
									maxLength={500}
									value={fields.subject}
									onChange={(e) => change("subject", e.target.value)}
								/>
							</label>
							{fields.html != null && (
								<nav
									className="mail-template-scopes"
									aria-label="Представление письма"
								>
									{(
										[
											["preview", "Предпросмотр"],
											["html", "HTML-код"],
											["text", "Текстовая версия"],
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
										Убрать вёрстку
									</button>
								</nav>
							)}
							{fields.html == null || bodyView === "text" ? (
								<label className="mail-field mail-body-field">
									{fields.html == null
										? "Сообщение"
										: "Текст письма без вёрстки"}
									<textarea
										ref={messageInput}
										maxLength={200000}
										value={fields.text}
										onChange={(e) => change("text", e.target.value)}
									/>
								</label>
							) : bodyView === "html" ? (
								<label className="mail-field">
									HTML письма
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
									Добавьте содержимое на вкладке «HTML-код».
								</p>
							)}
							{fields.preservedAttachments && (
								<p className="mail-muted">
									Вложения черновика сохранятся при отправке.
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
												aria-label={`Убрать ${file.name}`}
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
							{error && (
								<p role="alert" className="mail-error">
									{error}
								</p>
							)}
							{confirmClose ? (
								<div className="mail-notice">
									<p>
										{fields.draftId
											? "Закрыть редактор без сохранения изменений?"
											: "Сохранить письмо как черновик?"}
									</p>
									<div className="flex flex-wrap gap-2">
										<button
											type="button"
											className="mail-button"
											onClick={() => mutation.mutate("save")}
										>
											Сохранить
										</button>
										<button
											type="button"
											className="mail-button"
											onClick={onClose}
										>
											Закрыть без сохранения
										</button>
										<button
											type="button"
											className="mail-button"
											onClick={() => setConfirmClose(false)}
										>
											Продолжить
										</button>
									</div>
								</div>
							) : null}
							<footer className="mail-compose-actions">
								<button
									type="submit"
									title="Отправить (Ctrl+Enter)"
									className="mail-button"
									data-primary="true"
								>
									<Send size={14} /> Отправить
								</button>
								<button
									type="button"
									className="mail-button"
									aria-label="Сохранить черновик"
									onClick={() => mutation.mutate("save")}
								>
									<span className="mail-draft-label">Сохранить черновик</span>
									<span className="mail-draft-short" aria-hidden="true">
										В черновик
									</span>
								</button>
								<button
									type="button"
									className="mail-icon"
									title="Прикрепить файлы"
									aria-label="Прикрепить файлы"
									onClick={() => fileInput.current?.click()}
								>
									<Paperclip size={17} />
								</button>
								{fields.draftId && (
									<button
										type="button"
										className="mail-button mail-delete"
										onClick={() => {
											if (window.confirm("Удалить этот черновик из Gmail?"))
												mutation.mutate("delete");
										}}
									>
										Удалить черновик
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
											"Можно прикрепить до 8 непустых файлов общим размером до 2,5 МБ.",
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
