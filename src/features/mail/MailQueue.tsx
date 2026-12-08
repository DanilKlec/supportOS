import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Inbox, RefreshCw, ShieldAlert, UserRound } from "lucide-react";
import { useState } from "react";
import {
	type Mailbox,
	type MailDraft,
	type MailQueueFilter,
	type MailRow,
	type MailStats,
	mailService,
} from "@/services/mail.service";
import { t } from "@/shared/i18n";
import { MailboxMark } from "./MailboxIcon";
import { MailThread, mailDate } from "./MailThread";
import { mailAssigneesShown, mailStatusLabels } from "./MailThreadOwner";
import { mailPeople } from "./mail-people";

const allQueueFilters: { id: MailQueueFilter; title: string }[] = [
	{ id: "attention", title: t("Требуют ответа") },
	{ id: "mine", title: t("Мои") },
	{ id: "unassigned", title: t("Без исполнителя") },
	{ id: "all", title: t("Все") },
];

/** Without assignment there is no "Мои" or "Без исполнителя": a letter needs an answer until it is closed. */
export const queueFilters: { id: MailQueueFilter; title: string }[] =
	mailAssigneesShown
		? allQueueFilters
		: [
				{ id: "open", title: t("Требуют ответа") },
				{ id: "all", title: t("Все") },
			];

/**
 * One list over the inboxes of every mailbox in scope: what the agent used to
 * scan tab by tab in Rambox. Open, mine and free threads come first.
 */
export function MailQueue({
	mailboxes,
	userId,
	stats,
	onCompose,
	onOpenChange,
	onOpenSpam,
}: {
	mailboxes: Mailbox[];
	userId?: string;
	/** Counters of every mailbox: the queue warns about unread letters in spam. */
	stats?: MailStats[];
	/** Opens the spam folder of a mailbox. */
	onOpenSpam?: (boxId: string) => void;
	/** Tells the workspace a thread is open, for the one-pane mobile layout. */
	onOpenChange?: (open: boolean) => void;
	onCompose: (box: Mailbox, draft: MailDraft) => void;
}) {
	const client = useQueryClient();
	const [filter, setFilter] = useState<MailQueueFilter>(queueFilters[0].id);
	const [open, setOpenRow] = useState<MailRow>();
	const setOpen = (row?: MailRow) => {
		setOpenRow(row);
		onOpenChange?.(Boolean(row));
	};
	const ids = mailboxes.map(({ id }) => id).sort();
	const queue = useQuery({
		queryKey: ["mail", "queue", ids.join(","), filter],
		queryFn: ({ signal }) => mailService.queue(ids, filter, signal),
		enabled: ids.length > 0,
		// Близко к открытому Gmail: сервер сам проверяет ящики раз в 10 с и
		// перечитывает только изменившиеся ветки.
		refetchInterval: 15_000,
		refetchIntervalInBackground: true,
		staleTime: 10_000,
	});
	const byId = new Map(mailboxes.map((box) => [box.id, box]));
	const rows = queue.data?.rows ?? [];
	const selected = open
		? (rows.find(
				(row) => row.boxId === open.boxId && row.threadId === open.threadId,
			) ?? open)
		: undefined;
	const selectedBox = selected?.boxId ? byId.get(selected.boxId) : undefined;
	const failed = queue.data?.failed.length ?? 0;
	// The queue reads «Входящие» only: a customer letter Gmail filed as spam would be missed.
	const spam = (stats ?? [])
		.filter((status) => (status.spam ?? 0) > 0 && byId.has(status.id))
		.map((status) => ({
			box: byId.get(status.id) as Mailbox,
			count: status.spam ?? 0,
		}));
	return (
		<>
			<section className="mail-list" aria-label={t("Общая очередь писем")}>
				<header className="mail-list-header">
					<div>
						<h2>{t("Общий входящий")}</h2>
						<p className="mail-muted mail-queue-scope">
							{mailboxes.length} {t("ящ. · новые письма из «Входящих»")}
						</p>
					</div>
					<button
						type="button"
						className="mail-icon mail-refresh"
						title={t("Обновить письма")}
						aria-label={t("Обновить письма")}
						data-busy={queue.isFetching}
						onClick={() => void queue.refetch()}
					>
						<RefreshCw size={16} aria-hidden="true" />
					</button>
				</header>
				{spam.length > 0 && onOpenSpam && (
					<section
						className="mail-queue-spam"
						aria-label={t("Непрочитанные письма в спаме")}
					>
						<p>
							<ShieldAlert size={14} aria-hidden="true" />
							{t(
								"В спаме есть непрочитанные письма. Проверьте, нет ли там клиентов:",
							)}
						</p>
						<ul>
							{spam.map(({ box, count }) => (
								<li key={box.id}>
									<button
										type="button"
										className="mail-tag"
										data-status="spam"
										title={t("Открыть спам ящика {address}", {
											address: box.address,
										})}
										onClick={() => onOpenSpam(box.id)}
									>
										<MailboxMark address={box.address} icon={box.icon} />
										{box.address} · {count}
									</button>
								</li>
							))}
						</ul>
					</section>
				)}
				<nav className="mail-categories" aria-label={t("Фильтр очереди")}>
					{queueFilters.map(({ id, title }) => (
						<button
							key={id}
							type="button"
							className="mail-category"
							aria-pressed={id === filter}
							onClick={() => {
								setFilter(id);
								setOpen(undefined);
							}}
						>
							{title}
						</button>
					))}
				</nav>
				<div className="mail-list-scroll supportos-scroll">
					{queue.isPending ? (
						<p className="mail-empty">{t("Собираем письма из всех ящиков…")}</p>
					) : queue.error ? (
						<div className="mail-empty">
							<p role="alert" className="mail-error">
								{queue.error.message}
							</p>
							<button
								type="button"
								className="mail-button"
								onClick={() => void queue.refetch()}
							>
								{t("Повторить")}
							</button>
						</div>
					) : rows.length === 0 ? (
						<p className="mail-empty">
							{filter === "mine"
								? t("У вас нет писем в работе")
								: t("Все письма разобраны")}
						</p>
					) : (
						<ul>
							{rows.map((row) => {
								const box = row.boxId ? byId.get(row.boxId) : undefined;
								return (
									<li key={`${row.boxId}:${row.threadId}`}>
										<button
											type="button"
											className="mail-row mail-queue-row"
											data-unread={row.labels.includes("UNREAD")}
											aria-pressed={
												selected?.threadId === row.threadId &&
												selected.boxId === row.boxId
											}
											onClick={() => {
												setOpen(row);
												if (row.boxId && row.labels.includes("UNREAD"))
													void mailService
														.change(row.boxId, row.threadId, "read")
														.then(() =>
															client.invalidateQueries({
																queryKey: ["mail", "queue"],
															}),
														)
														.catch(() => undefined);
											}}
										>
											<span className="mail-row-top">
												<span className="mail-queue-from">
													{box && (
														<MailboxMark
															address={box.address}
															icon={box.icon}
														/>
													)}
													<span title={row.from || undefined}>
														{mailPeople(row.from) || t("Без отправителя")}
													</span>
												</span>
												<time>{mailDate(row.date)}</time>
											</span>
											<span className="mail-row-details">
												<span className="mail-row-subject">
													{row.subject || t("Без темы")}
													{row.count > 1 && <small>{row.count}</small>}
												</span>
												{row.labels.includes("UNREAD") && (
													<span className="mail-row-unread">
														{t("Непрочитано")}
													</span>
												)}
											</span>
											<span className="mail-row-preview">{row.snippet}</span>
											<span className="mail-row-state">
												{box && (
													<span className="mail-queue-box">{box.address}</span>
												)}
												{mailAssigneesShown && row.state?.assignee && (
													<span
														className="mail-staff-sender"
														data-mine={row.state.assignee.id === userId}
													>
														<UserRound size={12} aria-hidden="true" />
														<span>
															{row.state.assignee.id === userId
																? t("Моё")
																: row.state.assignee.name}
														</span>
													</span>
												)}
												{row.state?.reopened && (
													<span className="mail-tag" data-status="reopened">
														{t("Клиент ответил")}
													</span>
												)}
												{row.state && row.state.status !== "open" && (
													<span
														className="mail-tag"
														data-status={row.state.status}
													>
														{mailStatusLabels[row.state.status]}
													</span>
												)}
											</span>
										</button>
									</li>
								);
							})}
						</ul>
					)}
				</div>
				{failed > 0 && (
					<footer className="mail-pagination">
						<span className="mail-error">
							{t("Не удалось прочитать ящиков:")} {failed}
						</span>
					</footer>
				)}
			</section>
			{selected && selectedBox ? (
				<MailThread
					key={`${selectedBox.id}-${selected.threadId}`}
					box={selectedBox.id}
					address={selectedBox.address}
					row={selected}
					userId={userId}
					onBack={() => setOpen(undefined)}
					onCompose={(draft) => onCompose(selectedBox, draft)}
					organizer={null}
					toolbar={
						<span className="mail-queue-box" title={t("Ящик письма")}>
							{selectedBox.address}
						</span>
					}
				/>
			) : (
				<div className="mail-empty mail-thread-placeholder">
					<span className="mail-empty-icon">
						<Inbox size={23} aria-hidden="true" />
					</span>
					<h2>{t("Выберите письмо")}</h2>
				</div>
			)}
		</>
	);
}
