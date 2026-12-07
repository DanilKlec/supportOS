import {
	ArrowUpRight,
	CheckCircle2,
	Link2,
	Plus,
	RefreshCw,
	Send,
	Unlink,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Field } from "@/components/ui";
import type { Ticket } from "@/services/tickets.service";
import { ErrorToast } from "@/shared/errors/error-toasts";
import { localeTag, t } from "@/shared/i18n";
import { initials } from "@/shared/lib/avatar";
import { BaseModal } from "@/shared/modals/BaseModal";
import { ticketNumber, ticketTypes } from "../../../shared/ticket-types.js";
import {
	addComment,
	createIssue,
	defaultTeamProjects,
	issueUrl,
	linkedIssue,
	linkIssue,
	type PlaneIssue,
	type PlanePriority,
	planeMembers,
	planePriorityNames,
	planeProjects,
	priorityFromTicket,
	projectOf,
	simulatePlaneEvent,
	stateOf,
	subscribePlane,
	unlinkIssue,
} from "./plane-mock";
import "./plane.css";

const relative = new Intl.RelativeTimeFormat(localeTag(), { numeric: "auto" });
export function ago(at: string) {
	const minutes = Math.round((Date.parse(at) - Date.now()) / 60_000);
	if (Math.abs(minutes) < 1) return t("только что");
	if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
	const hours = Math.round(minutes / 60);
	if (Math.abs(hours) < 24) return relative.format(hours, "hour");
	return relative.format(Math.round(hours / 24), "day");
}

type TicketRef = Pick<Ticket, "id" | "number" | "title" | "teamId">;

/** The task linked to a ticket, kept fresh when another panel changes it. */
export function usePlaneIssue(ticket: TicketRef) {
	const [issue, setIssue] = useState(() => linkedIssue(ticket));
	// biome-ignore lint/correctness/useExhaustiveDependencies: the ticket's id and number identify it
	useEffect(() => {
		setIssue(linkedIssue(ticket));
		return subscribePlane(() => setIssue(linkedIssue(ticket)));
	}, [ticket.id, ticket.number]);
	return issue;
}

export function PlaneMark({ size = 14 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 16 16"
			aria-hidden="true"
			className="plane-mark"
		>
			<rect x="1" y="1" width="6" height="6" rx="1.5" />
			<rect x="9" y="1" width="6" height="6" rx="1.5" opacity=".55" />
			<rect x="1" y="9" width="6" height="6" rx="1.5" opacity=".55" />
			<rect x="9" y="9" width="6" height="6" rx="1.5" opacity=".3" />
		</svg>
	);
}

export function PlaneStateChip({ issue }: { issue: PlaneIssue }) {
	const state = stateOf(issue);
	return (
		<span
			className="plane-state"
			style={{ "--plane-state": state.color } as React.CSSProperties}
		>
			<span className="plane-state-dot" aria-hidden="true" />
			{state.name}
		</span>
	);
}

/** Small badge in the queue: which task the ticket waits on. */
export function PlaneRowBadge({ ticket }: { ticket: TicketRef }) {
	const issue = usePlaneIssue(ticket);
	if (!issue) return null;
	const state = stateOf(issue);
	return (
		<span
			className="plane-row-badge"
			title={t("Задача в Plane: {state}", { state: state.name })}
			style={{ "--plane-state": state.color } as React.CSSProperties}
		>
			<span className="plane-state-dot" aria-hidden="true" />
			{issue.key}
		</span>
	);
}

export function PlaneTicketPanel({
	ticket,
	canWork,
	userName,
}: {
	ticket: Ticket;
	canWork: boolean;
	userName: string;
}) {
	const issue = usePlaneIssue(ticket);
	const [creating, setCreating] = useState(false);
	const [linking, setLinking] = useState(false);
	const [key, setKey] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string>();
	const [reply, setReply] = useState("");

	const link = async () => {
		setBusy(true);
		setError(undefined);
		try {
			await linkIssue(ticket.id, key);
			setLinking(false);
			setKey("");
		} catch (failure) {
			setError(t((failure as Error).message));
		} finally {
			setBusy(false);
		}
	};

	return (
		<section className="plane-panel" aria-label={t("Задача в Plane")}>
			<header className="plane-panel-head">
				<h3>
					<PlaneMark /> {t("Задача в Plane")}
				</h3>
				<span
					className="plane-preview-tag"
					title={t("Plane не подключён: задачи и ответы придуманы для показа")}
				>
					{t("Превью")}
				</span>
			</header>
			{!issue ? (
				<div className="plane-empty">
					<p className="ticket-muted">
						{t(
							"Нужна помощь разработчиков? Создайте задачу в Plane — её статус и ответы команды будут видны прямо здесь.",
						)}
					</p>
					{canWork &&
						(linking ? (
							<form
								className="plane-link-form"
								onSubmit={(event) => {
									event.preventDefault();
									if (key.trim()) void link();
								}}
							>
								<input
									className="ui-input"
									aria-label={t("Ключ задачи в Plane")}
									placeholder="TECH-87"
									value={key}
									onChange={(event) => setKey(event.target.value)}
								/>
								<Button
									type="submit"
									size="small"
									variant="primary"
									loading={busy}
									disabled={!key.trim()}
								>
									{t("Привязать")}
								</Button>
								<Button
									size="small"
									variant="ghost"
									onClick={() => setLinking(false)}
								>
									{t("Отмена")}
								</Button>
							</form>
						) : (
							<div className="plane-actions">
								<Button
									size="small"
									variant="primary"
									onClick={() => setCreating(true)}
								>
									<Plus size={14} aria-hidden="true" /> {t("Создать задачу")}
								</Button>
								<Button
									size="small"
									variant="secondary"
									onClick={() => setLinking(true)}
								>
									<Link2 size={14} aria-hidden="true" />{" "}
									{t("Привязать существующую")}
								</Button>
							</div>
						))}
				</div>
			) : (
				<LinkedIssue
					ticket={ticket}
					issue={issue}
					canWork={canWork}
					reply={reply}
					setReply={setReply}
					userName={userName}
				/>
			)}
			<ErrorToast message={error} />
			{creating && (
				<CreatePlaneIssue ticket={ticket} onClose={() => setCreating(false)} />
			)}
		</section>
	);
}

function LinkedIssue({
	ticket,
	issue,
	canWork,
	reply,
	setReply,
	userName,
}: {
	ticket: Ticket;
	issue: PlaneIssue;
	canWork: boolean;
	reply: string;
	setReply: (value: string) => void;
	userName: string;
}) {
	const project = projectOf(issue.projectId);
	const state = stateOf(issue);
	const issueLabels = project.labels.filter(({ id }) =>
		issue.labelIds.includes(id),
	);
	const done = state.group === "completed";
	const recent = issue.comments.slice(-3);
	return (
		<div className="plane-issue">
			<a
				className="plane-issue-title"
				href={issueUrl(issue)}
				target="_blank"
				rel="noreferrer"
			>
				<span className="plane-key">{issue.key}</span>
				<span>{issue.title}</span>
				<ArrowUpRight size={14} aria-hidden="true" />
			</a>
			<div className="plane-meta">
				<PlaneStateChip issue={issue} />
				<span className="plane-chip" data-priority={issue.priority}>
					{planePriorityNames[issue.priority]}
				</span>
				{issue.assignee ? (
					<span className="plane-person">
						<span className="plane-avatar" aria-hidden="true">
							{initials(issue.assignee.name)}
						</span>
						{issue.assignee.name}
					</span>
				) : (
					<span className="ticket-muted">{t("Без исполнителя")}</span>
				)}
				{issueLabels.map((label) => (
					<span
						key={label.id}
						className="plane-label"
						style={{ "--plane-state": label.color } as React.CSSProperties}
					>
						{label.name}
					</span>
				))}
			</div>
			<p className="ticket-muted plane-sync">
				{project.name} · {t("обновлена {when}", { when: ago(issue.updatedAt) })}{" "}
				· {t("синхронизировано {when}", { when: ago(issue.syncedAt) })}
			</p>
			{done && issue.options.resolveOnDone && (
				<p className="plane-done" role="status">
					<CheckCircle2 size={15} aria-hidden="true" />
					{ticket.status === "resolved" || ticket.status === "closed"
						? t("Задача закрыта, тикет уже решён.")
						: t(
								"Разработчики закрыли задачу. Сообщите игроку итог и отметьте тикет решённым.",
							)}
				</p>
			)}
			{issue.options.syncComments && (
				<div className="plane-thread">
					<h4>
						{t("Переписка с разработчиками")}{" "}
						<span className="ticket-muted">· {issue.comments.length}</span>
					</h4>
					{recent.length === 0 ? (
						<p className="ticket-muted">{t("Комментариев пока нет.")}</p>
					) : (
						<ol>
							{recent.map((comment) => (
								<li key={comment.id} data-from={comment.from}>
									<span className="ticket-muted">
										<span className="plane-from">
											{comment.from === "plane" ? "Plane" : "SupportOS"}
										</span>{" "}
										{comment.author} · {ago(comment.at)}
									</span>
									<span className="plane-comment-body">{comment.body}</span>
								</li>
							))}
						</ol>
					)}
					{canWork && (
						<form
							className="plane-reply"
							onSubmit={(event) => {
								event.preventDefault();
								if (!reply.trim()) return;
								addComment(ticket.id, issue, userName, reply.trim());
								setReply("");
							}}
						>
							<input
								className="ui-input"
								aria-label={t("Комментарий в задачу Plane")}
								placeholder={t("Написать разработчикам…")}
								value={reply}
								onChange={(event) => setReply(event.target.value)}
							/>
							<Button
								type="submit"
								size="small"
								variant="secondary"
								disabled={!reply.trim()}
								aria-label={t("Отправить в Plane")}
							>
								<Send size={14} aria-hidden="true" />
							</Button>
						</form>
					)}
				</div>
			)}
			{canWork && (
				<div className="plane-actions">
					<Button
						size="small"
						variant="ghost"
						onClick={() => simulatePlaneEvent(ticket.id, issue)}
						title={t(
							"В превью: так будет выглядеть изменение, пришедшее из Plane по вебхуку",
						)}
					>
						<RefreshCw size={14} aria-hidden="true" />{" "}
						{t("Имитировать ответ из Plane")}
					</Button>
					<Button
						size="small"
						variant="danger-quiet"
						onClick={() => unlinkIssue(ticket.id)}
					>
						<Unlink size={14} aria-hidden="true" /> {t("Отвязать")}
					</Button>
				</div>
			)}
		</div>
	);
}

function describe(ticket: Ticket, withEmail: boolean) {
	const type = ticketTypes.find(({ id }) => id === ticket.type)?.name;
	return [
		`Тикет ${ticketNumber(ticket.number)}${type ? ` · ${type}` : ""}`,
		ticket.player.project && `Проект: ${ticket.player.project}`,
		ticket.player.login && `Логин игрока: ${ticket.player.login}`,
		withEmail && ticket.player.email && `Email: ${ticket.player.email}`,
		"",
		ticket.details,
		"",
		`SupportOS: ${location.origin}/tickets → поиск «${ticketNumber(ticket.number)}»`,
	]
		.filter((line) => line !== false && line !== undefined)
		.join("\n");
}

function CreatePlaneIssue({
	ticket,
	onClose,
}: {
	ticket: Ticket;
	onClose: () => void;
}) {
	const [projectId, setProjectId] = useState(
		defaultTeamProjects[ticket.teamId] ?? "tech",
	);
	const [title, setTitle] = useState(
		`[${ticketNumber(ticket.number)}] ${ticket.title}`,
	);
	const [withEmail, setWithEmail] = useState(false);
	const [description, setDescription] = useState(() => describe(ticket, false));
	const [priority, setPriority] = useState<PlanePriority>(
		priorityFromTicket[ticket.priority] ?? "medium",
	);
	const [assignee, setAssignee] = useState("");
	const [labelIds, setLabelIds] = useState(["support"]);
	const [syncComments, setSyncComments] = useState(true);
	const [resolveOnDone, setResolveOnDone] = useState(true);
	const [busy, setBusy] = useState(false);
	const project = projectOf(projectId);

	const submit = async () => {
		setBusy(true);
		await createIssue(ticket.id, {
			projectId,
			title: title.trim(),
			description,
			stateId: "todo",
			priority,
			assignee: planeMembers.find(({ id }) => id === assignee) ?? null,
			labelIds,
			options: { syncComments, resolveOnDone },
		});
		setBusy(false);
		onClose();
	};

	return (
		<BaseModal
			title={t("Новая задача в Plane")}
			size="lg"
			onClose={onClose}
			closeDisabled={busy}
		>
			<form
				className="ui-form ticket-form"
				onSubmit={(event) => {
					event.preventDefault();
					if (!busy && title.trim()) void submit();
				}}
			>
				<div className="ticket-form-row">
					<Field label={t("Проект Plane")}>
						<select
							className="ui-input w-full"
							value={projectId}
							onChange={(event) => setProjectId(event.target.value)}
						>
							{planeProjects.map((option) => (
								<option key={option.id} value={option.id}>
									{option.identifier} · {option.name}
									{option.id === defaultTeamProjects[ticket.teamId]
										? ` · ${t("по команде тикета")}`
										: ""}
								</option>
							))}
						</select>
					</Field>
					<Field label={t("Приоритет")}>
						<select
							className="ui-input w-full"
							value={priority}
							onChange={(event) =>
								setPriority(event.target.value as PlanePriority)
							}
						>
							{Object.entries(planePriorityNames).map(([id, name]) => (
								<option key={id} value={id}>
									{name}
								</option>
							))}
						</select>
					</Field>
				</div>
				<Field label={t("Название")}>
					<input
						className="ui-input w-full"
						value={title}
						maxLength={255}
						onChange={(event) => setTitle(event.target.value)}
					/>
				</Field>
				<Field label={t("Описание")}>
					<textarea
						className="ui-input ticket-textarea w-full"
						rows={7}
						value={description}
						onChange={(event) => setDescription(event.target.value)}
					/>
				</Field>
				<div className="ticket-form-row">
					<Field label={t("Исполнитель в Plane")}>
						<select
							className="ui-input w-full"
							value={assignee}
							onChange={(event) => setAssignee(event.target.value)}
						>
							<option value="">{t("Не назначать — разберёт тимлид")}</option>
							{planeMembers.map((member) => (
								<option key={member.id} value={member.id}>
									{member.name}
								</option>
							))}
						</select>
					</Field>
					<fieldset className="plane-labels">
						<legend>{t("Метки")}</legend>
						{project.labels.map((label) => (
							<label
								key={label.id}
								className="plane-label"
								data-on={labelIds.includes(label.id)}
								style={{ "--plane-state": label.color } as React.CSSProperties}
							>
								<input
									type="checkbox"
									checked={labelIds.includes(label.id)}
									onChange={(event) =>
										setLabelIds((ids) =>
											event.target.checked
												? [...ids, label.id]
												: ids.filter((id) => id !== label.id),
										)
									}
								/>
								{label.name}
							</label>
						))}
					</fieldset>
				</div>
				<div className="plane-options">
					<label>
						<input
							type="checkbox"
							checked={syncComments}
							onChange={(event) => setSyncComments(event.target.checked)}
						/>
						{t(
							"Показывать переписку в тикете и отправлять комментарии в Plane",
						)}
					</label>
					<label>
						<input
							type="checkbox"
							checked={resolveOnDone}
							onChange={(event) => setResolveOnDone(event.target.checked)}
						/>
						{t("Когда задача станет Done — напомнить отметить тикет решённым")}
					</label>
					<label>
						<input
							type="checkbox"
							checked={withEmail}
							onChange={(event) => {
								setWithEmail(event.target.checked);
								setDescription(describe(ticket, event.target.checked));
							}}
						/>
						{t("Передать email игрока разработчикам")}
					</label>
				</div>
				<p className="ticket-muted">
					{t(
						"Файлы тикета, пароли и документы игрока в Plane не уходят. Задача получит ссылку на тикет и метку «из поддержки».",
					)}
				</p>
				<div className="plane-actions plane-actions-end">
					<Button variant="ghost" onClick={onClose} disabled={busy}>
						{t("Отмена")}
					</Button>
					<Button
						type="submit"
						variant="primary"
						loading={busy}
						disabled={!title.trim()}
					>
						{t("Создать задачу")}
					</Button>
				</div>
			</form>
		</BaseModal>
	);
}
