import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { Inbox, Mail, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { EmptyState, Pagination } from "@/components/ui";
import { LoadingState } from "@/components/ui/LoadingState";
import { emptyMailDraft, MailComposer } from "@/features/mail/MailComposer";
import { MailThread } from "@/features/mail/MailThread";
import {
	type Mailbox,
	type MailDraft,
	type MailRow,
	mailService,
} from "@/services/mail.service";
import {
	type MailCase,
	type MailCaseFilter,
	type MailCaseStatus,
	mailCasesService,
} from "@/services/mail-cases.service";
import { useActionToast } from "@/shared/hooks/useActionToast";
import { localeTag, t } from "@/shared/i18n";
import { BaseModal } from "@/shared/modals/BaseModal";
import { useAuthStore } from "@/store/auth.store";
import { MailCaseTags, MailTagManager, TagChip } from "./MailCaseTags";
import "../mail/mail.css";
import "../tickets/tickets.css";
import "./mail-cases.css";

export const caseStatusLabels: Record<MailCaseStatus, string> = {
	new: t("Новое"),
	open: t("Открыто"),
	pending: t("Ждём игрока"),
	closed: t("Закрыто"),
};

const filters: {
	id: MailCaseFilter;
	label: string;
	count?: "new" | "open" | "pending";
}[] = [
	{ id: "new", label: t("Новые"), count: "new" },
	{ id: "open", label: t("В работе"), count: "open" },
	{ id: "pending", label: t("Ждём игрока"), count: "pending" },
	{ id: "mine", label: t("Мои") },
	{ id: "closed", label: t("Закрытые") },
	{ id: "all", label: t("Все") },
];

const time = new Intl.DateTimeFormat(localeTag(), {
	day: "numeric",
	month: "short",
	hour: "2-digit",
	minute: "2-digit",
});
export const caseTime = (iso: string | null) =>
	iso ? time.format(new Date(iso)) : "—";

export function playerLine(item: Pick<MailCase, "player">) {
	const { name, email } = item.player;
	if (name && email) return `${name} <${email}>`;
	return email ?? name ?? t("Отправитель не указан");
}

/** The thread screen of Mail expects a folder row; a case carries what it needs. */
function caseRow(item: MailCase): MailRow {
	const status = item.status === "new" ? "open" : item.status;
	return {
		id: item.threadId,
		threadId: item.threadId,
		boxId: item.boxId,
		labels: ["INBOX"],
		count: item.inbound + item.replies,
		date: Date.parse(item.lastInboundAt ?? item.receivedAt),
		from: playerLine(item),
		to: item.address,
		cc: "",
		bcc: "",
		subject: item.subject,
		snippet: item.snippet,
		replyTo: null,
		messageId: null,
		state: { status, assignee: null },
	};
}

export function MailCasesPage() {
	const userId = useAuthStore((state) => state.session?.user.id);
	const notify = useActionToast();
	const [status, setStatus] = useState<MailCaseFilter>("new");
	const [box, setBox] = useState("");
	const [tag, setTag] = useState("");
	const [search, setSearch] = useState("");
	const [query, setQuery] = useState("");
	const [offset, setOffset] = useState(0);
	const [selected, setSelected] = useState<{
		boxId: string;
		threadId: string;
	}>();
	const [composer, setComposer] = useState<{
		box: Mailbox;
		draft: MailDraft;
	}>();
	const [managing, setManaging] = useState(false);
	const navigate = useNavigate();
	const destination = useRouterState({
		select: (state) => state.location.state.workspaceSearch,
	});
	useEffect(() => {
		if (!destination || !("mailCase" in destination)) return;
		setSelected(destination.mailCase);
		setStatus("all");
		void navigate({
			to: "/tickets",
			replace: true,
			state: (previous) => ({ ...previous, workspaceSearch: undefined }),
		});
	}, [destination, navigate]);
	useEffect(() => {
		const timer = setTimeout(() => {
			setQuery(search.trim());
			setOffset(0);
		}, 300);
		return () => clearTimeout(timer);
	}, [search]);

	const list = useQuery({
		queryKey: ["mail-cases", "list", status, box, tag, query, offset],
		queryFn: ({ signal }) =>
			mailCasesService.list({ status, box, tag, q: query, offset }, signal),
		placeholderData: keepPreviousData,
		refetchInterval: 10_000,
	});
	const tags = useQuery({
		queryKey: ["mail-cases", "tags"],
		queryFn: ({ signal }) => mailCasesService.tags(signal),
		staleTime: 60_000,
	});
	const mailboxes = list.data?.mailboxes ?? [];
	const cases = list.data?.cases ?? [];
	const counts = list.data?.counts;
	const allTags = tags.data?.tags ?? [];
	const tagById = useMemo(
		() => new Map(allTags.map((item) => [item.id, item])),
		[allTags],
	);
	const open =
		selected &&
		cases.find(
			(item) =>
				item.boxId === selected.boxId && item.threadId === selected.threadId,
		);
	// A case opened from a notification may sit on another page of the list: keep showing it.
	const [kept, setKept] = useState<MailCase>();
	useEffect(() => {
		if (open) setKept(open);
	}, [open]);
	const current =
		open ??
		(kept && selected && kept.threadId === selected.threadId
			? kept
			: undefined);
	const fallbackBox =
		selected && !current
			? mailboxes.find(({ id }) => id === selected.boxId)
			: undefined;

	if (list.data?.ready === false)
		return (
			<div className="mail-cases-empty">
				<EmptyState
					icon={<Mail size={22} aria-hidden="true" />}
					title={t("Обращения из писем ещё не включены")}
					description={list.data.error}
				/>
			</div>
		);

	return (
		<div className="mail-cases">
			<div className="tickets-body" data-selected={Boolean(selected)}>
				<section
					className="tickets-list mail-cases-list"
					aria-label={t("Обращения из писем")}
				>
					<div className="mail-cases-filters">
						<div
							className="tickets-tabs mail-cases-tabs"
							role="tablist"
							aria-label={t("Очередь")}
						>
							{filters.map((item) => (
								<button
									key={item.id}
									type="button"
									role="tab"
									aria-selected={status === item.id}
									onClick={() => {
										setStatus(item.id);
										setOffset(0);
									}}
								>
									{item.label}
									{item.count && counts ? (
										<span
											className="mail-cases-count"
											data-alert={item.id === "new" && counts.new > 0}
										>
											{counts[item.count]}
										</span>
									) : null}
								</button>
							))}
						</div>
						<label className="mail-cases-search">
							<Search size={14} aria-hidden="true" />
							<input
								aria-label={t("Поиск обращений")}
								placeholder={t("Номер, тема, почта игрока")}
								value={search}
								onChange={(event) => setSearch(event.target.value)}
							/>
						</label>
						<div className="mail-cases-selects">
							<select
								className="ui-input"
								aria-label={t("Ящик")}
								value={box}
								onChange={(event) => {
									setBox(event.target.value);
									setOffset(0);
								}}
							>
								<option value="">{t("Все ящики")}</option>
								{mailboxes.map((item) => (
									<option key={item.id} value={item.id}>
										{item.address}
									</option>
								))}
							</select>
							<select
								className="ui-input"
								aria-label={t("Тег")}
								value={tag}
								onChange={(event) => {
									setTag(event.target.value);
									setOffset(0);
								}}
							>
								<option value="">{t("Все теги")}</option>
								{allTags.map((item) => (
									<option key={item.id} value={item.id}>
										{item.name}
									</option>
								))}
							</select>
						</div>
					</div>
					{list.isPending ? (
						<LoadingState message={t("Загружаем обращения…")} />
					) : list.error && !cases.length ? (
						<p className="ticket-empty ticket-error" role="alert">
							{list.error.message}
						</p>
					) : cases.length === 0 ? (
						<p className="ticket-empty">
							{mailboxes.length
								? t("Здесь пусто. Новые письма появятся сами.")
								: t("У вас нет доступа ни к одному почтовому ящику.")}
						</p>
					) : (
						<ul>
							{cases.map((item) => (
								<li key={`${item.boxId}:${item.threadId}`}>
									<button
										type="button"
										className="ticket-row mail-case-row"
										aria-pressed={
											selected?.boxId === item.boxId &&
											selected.threadId === item.threadId
										}
										data-status={item.status}
										onClick={() =>
											setSelected({
												boxId: item.boxId,
												threadId: item.threadId,
											})
										}
									>
										<span className="ticket-row-top">
											<span>
												#{item.number} · {item.address}
											</span>
											<time dateTime={item.lastInboundAt ?? item.receivedAt}>
												{caseTime(item.lastInboundAt ?? item.receivedAt)}
											</time>
										</span>
										<span className="ticket-row-title">
											{item.subject || t("Без темы")}
										</span>
										<span className="mail-case-player">{playerLine(item)}</span>
										{item.snippet && (
											<span className="mail-case-snippet">{item.snippet}</span>
										)}
										<span className="ticket-chips">
											<span className="ticket-chip" data-status={item.status}>
												{caseStatusLabels[item.status]}
											</span>
											{item.inbound > 1 && (
												<span className="ticket-muted">
													{t("Писем от игрока: {count}", {
														count: item.inbound,
													})}
												</span>
											)}
											{item.tags
												.map((id) => tagById.get(id))
												.filter((value) => value !== undefined)
												.map((value) => (
													<TagChip key={value.id} tag={value} />
												))}
										</span>
									</button>
								</li>
							))}
						</ul>
					)}
					{(offset > 0 || list.data?.next != null) && (
						<footer className="mail-cases-pages">
							<Pagination
								label={t("Страницы обращений")}
								page={offset / 40 + 1}
								pageSize={40}
								itemCount={cases.length}
								hasMore={list.data?.next != null}
								busy={list.isFetching}
								onPageChange={(target) => setOffset((target - 1) * 40)}
							/>
						</footer>
					)}
				</section>
				<section
					className="tickets-pane mail-cases-pane"
					aria-label={t("Обращение")}
				>
					{current ? (
						<MailThread
							key={`${current.boxId}:${current.threadId}`}
							box={current.boxId}
							address={current.address}
							row={caseRow(current)}
							userId={userId}
							onBack={() => setSelected(undefined)}
							onCompose={(draft) => {
								const mailbox = mailboxes.find(
									({ id }) => id === current.boxId,
								);
								if (mailbox) setComposer({ box: mailbox, draft });
							}}
							organizer={
								<MailCaseTags
									box={current.boxId}
									threadId={current.threadId}
									value={current.tags}
									tags={allTags}
									canManage={Boolean(tags.data?.canManage)}
									onManage={() => setManaging(true)}
								/>
							}
							toolbar={
								<span className="mail-case-number" title={t("Номер обращения")}>
									#{current.number}
								</span>
							}
						/>
					) : fallbackBox && selected ? (
						<MailThread
							key={`${selected.boxId}:${selected.threadId}`}
							box={selected.boxId}
							address={fallbackBox.address}
							row={{
								...caseRow({
									boxId: selected.boxId,
									address: fallbackBox.address,
									threadId: selected.threadId,
									number: 0,
									status: "open",
									subject: "",
									snippet: "",
									player: { email: null, name: null },
									tags: [],
									assigneeId: null,
									receivedAt: new Date().toISOString(),
									lastInboundAt: null,
									firstReplyAt: null,
									lastReplyAt: null,
									closedAt: null,
									inbound: 1,
									replies: 0,
								}),
							}}
							userId={userId}
							onBack={() => setSelected(undefined)}
							onCompose={(draft) => setComposer({ box: fallbackBox, draft })}
							organizer={null}
							toolbar={null}
						/>
					) : (
						<div className="ticket-empty mail-cases-placeholder">
							<Inbox size={24} aria-hidden="true" />
							<p>
								{t(
									"Выберите обращение слева. Каждое новое письмо попадает сюда само.",
								)}
							</p>
						</div>
					)}
				</section>
			</div>
			{composer && (
				<MailComposer
					key={`${userId ?? ""}:${composer.box.id}`}
					box={composer.box}
					userId={userId}
					draft={composer.draft}
					onClose={() => setComposer(undefined)}
					onDone={(message) => {
						notify(message);
						setComposer(undefined);
						void list.refetch();
					}}
				/>
			)}
			{managing && (
				<MailTagManager tags={allTags} onClose={() => setManaging(false)} />
			)}
		</div>
	);
}

/** A letter to a player from any ticket: pick our mailbox, the rest is the usual composer. */
export function WriteToPlayer({
	email,
	subject,
	preferredBox,
	threadId,
	onClose,
}: {
	email?: string | null;
	subject?: string;
	preferredBox?: string;
	/** The letter's thread in preferredBox: the answer joins it. */
	threadId?: string;
	onClose: () => void;
}) {
	const userId = useAuthStore((state) => state.session?.user.id);
	const notify = useActionToast();
	const boxes = useQuery({
		queryKey: ["mail-cases", "mailboxes"],
		queryFn: async ({ signal }) => (await mailService.list(signal)).mailboxes,
		staleTime: 60_000,
	});
	const mailboxes = boxes.data ?? [];
	const [chosen, setChosen] = useState<string>();
	const box =
		mailboxes.find(({ id }) => id === (chosen ?? preferredBox)) ??
		(mailboxes.length === 1 ? mailboxes[0] : undefined);
	if (boxes.isPending) return null;
	if (!box)
		return (
			<BaseModal title={t("Написать игроку")} onClose={onClose} size="sm">
				<div className="mail-write-pick">
					<p>
						{mailboxes.length
							? t("С какого ящика отправить письмо?")
							: t("У вас нет доступа ни к одному почтовому ящику.")}
					</p>
					{mailboxes.length > 0 && (
						<select
							className="ui-input"
							aria-label={t("Ящик")}
							value=""
							onChange={(event) => setChosen(event.target.value)}
						>
							<option value="" disabled>
								{t("Выберите ящик")}
							</option>
							{mailboxes.map((item) => (
								<option key={item.id} value={item.id}>
									{item.address}
								</option>
							))}
						</select>
					)}
				</div>
			</BaseModal>
		);
	return (
		<MailComposer
			key={`${userId ?? ""}:${box.id}`}
			box={box}
			userId={userId}
			draft={{
				...emptyMailDraft,
				to: email ?? "",
				subject: subject ?? "",
				...(threadId && box.id === preferredBox ? { threadId } : {}),
			}}
			onClose={onClose}
			onDone={(message) => {
				notify(message);
				onClose();
			}}
		/>
	);
}
