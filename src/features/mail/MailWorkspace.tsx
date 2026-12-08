import {
	useMutation,
	useQueries,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
	ArrowUpDown,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	Inbox,
	Layers,
	Mail,
	Pencil,
	RefreshCw,
	Search,
	ShieldAlert,
	Star,
	UserRound,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoadingState } from "@/components/ui/LoadingState";
import { ScreenSpinner } from "@/components/ui/Spinner";
import {
	type Mailbox,
	type MailDraft,
	type MailLabel,
	type MailLabelColor,
	type MailRow,
	mailService,
} from "@/services/mail.service";
import { useAuthStore } from "@/store/auth.store";
import { MailAccountPicker } from "./MailAccountPicker";
import { emptyMailDraft, MailComposer } from "./MailComposer";
import { MailFolderOrderEditor } from "./MailFolderOrderEditor";
import { MailFolderCount, MailLabelChip } from "./MailFolderTree";
import { MailFolderNavigation, MailLabelControls } from "./MailLabelControls";
import {
	defaultMailProject,
	MailProjectFolders,
	useMailProjects,
} from "./MailProjectFolders";
import { MailQueue } from "./MailQueue";
import { MailThread, mailDate, plainMailBody } from "./MailThread";
import { MailThreadActions } from "./MailThreadActions";
import { mailAssigneesShown, mailStatusLabels } from "./MailThreadOwner";
import { mailHotkey, runMailHotkey } from "./mail-hotkeys";
import { mailPeople } from "./mail-people";
import {
	applyLabelChanges,
	categories,
	folders,
	labelChangesFor,
	labelCountGroups,
	orderFolders,
	type ThreadActionRequest,
	threadClosingActions,
	threadLeavesFolder,
	visibleFolderCount,
} from "./mail-workspace-model";
import { useFolderDrag } from "./useFolderDrag";
import { useMailPushRefresh } from "./useMailPushRefresh";
import "./mail.css";
import "./mail-projects.css";
import { t } from "@/shared/i18n";
import { ErrorToast } from "@/shared/errors/error-toasts";

type OpenComposer = { box: Mailbox; draft: MailDraft };

export function MailWorkspace() {
	const client = useQueryClient();
	const userId = useAuthStore((state) => state.session?.user.id);
	const navigate = useNavigate();
	const workspaceDestination = useRouterState({
		select: (state) => state.location.state.workspaceSearch,
	});
	const searchStr = useRouterState({ select: (state) => state.location.searchStr });
	const destination = useMemo(() => {
		if (workspaceDestination) return workspaceDestination;
		const query = new URLSearchParams(searchStr);
		const mailboxId = query.get("mailboxId") ?? "";
		const threadId = query.get("threadId") ?? "";
		if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(mailboxId) &&
			/^[a-z0-9_-]{1,1600}$/i.test(threadId)) {
			return { mailboxId, threadId, subject: undefined };
		}
	}, [workspaceDestination, searchStr]);
	const [selectedBox, setSelectedBox] = useState(() => {
		return destination && "mailboxId" in destination
			? destination.mailboxId
			: "";
	});
	const [showMoreFolders, setShowMoreFolders] = useState(false);
	const [orderingFolders, setOrderingFolders] = useState(false);
	const [projectId, setProjectId] = useState<string | null>(null);
	const [label, setLabel] = useState("INBOX");
	const [search, setSearch] = useState("");
	const [query, setQuery] = useState("");
	const [pages, setPages] = useState<string[]>([""]);
	const [openRow, setOpenRow] = useState<{ boxId: string; row: MailRow }>();
	// A letter opened from a notification or a ticket is read, as if clicked in the list.
	const [readOnArrival, setReadOnArrival] = useState<{
		box: string;
		id: string;
	}>();
	const [queueMode, setQueueMode] = useState(false);
	const [queueThread, setQueueThread] = useState(false);
	const [composer, setComposer] = useState<OpenComposer>();
	const [notice, setNotice] = useState("");
	const lastDates = useRef(new Map<string, number>());
	const list = useQuery({
		queryKey: ["mail", "list", userId],
		queryFn: ({ signal }) => mailService.list(signal),
		staleTime: 15_000,
		refetchInterval: 30_000,
		refetchOnWindowFocus: true,
	});
	const mailboxes = list.data?.mailboxes ?? [];
	useMailPushRefresh(userId, mailboxes.length > 0);
	const projects = useMailProjects(
		mailboxes,
		list.data?.departments,
		list.data?.canManageFolders === true,
	);
	const project = projects.folders.find(({ id }) => id === projectId);
	const projectScope =
		project?.id ??
		(projectId === "" && projects.folders.length && projects.groups.has("")
			? ""
			: defaultMailProject(projects, selectedBox));
	const scopedMailboxes =
		projectScope === null
			? mailboxes
			: (projects.groups.get(projectScope) ?? []);
	const box =
		scopedMailboxes.find((item) => item.id === selectedBox) ??
		scopedMailboxes[0];
	const boxId = box?.id ?? "";
	const admin = list.data?.admin === true;
	const canManageFolders = list.data?.canManageFolders === true;
	const folderOrder = list.data?.folderOrder;
	const systemFolders = useMemo(
		() => orderFolders(folders, folderOrder),
		[folderOrder],
	);
	const saveFolderOrder = useMutation({
		mutationFn: (order: string[]) => mailService.saveFolderOrder(order),
		onMutate: (order) => {
			// Show the new order at once; put the old one back if saving fails.
			const previous = list.data?.folderOrder;
			client.setQueryData<typeof list.data>(["mail", "list", userId], (data) =>
				data ? { ...data, folderOrder: order } : data,
			);
			return { previous };
		},
		onError: (error, _order, context) => {
			client.setQueryData<typeof list.data>(["mail", "list", userId], (data) =>
				data ? { ...data, folderOrder: context?.previous } : data,
			);
			setNotice(
				error instanceof Error ? error.message : t("Не удалось сохранить"),
			);
		},
	});
	const folderDrag = useFolderDrag(
		systemFolders.map(({ id }) => id),
		(order) => saveFolderOrder.mutate(order),
		canManageFolders,
	);
	const labels = useQuery({
		queryKey: ["mail", "labels", boxId],
		queryFn: ({ signal }) => mailService.labels(boxId, signal),
		enabled: Boolean(boxId),
		staleTime: 60_000,
	});
	const pageToken = pages.at(-1) ?? "";
	const folder = useQuery({
		queryKey: ["mail", "folder", boxId, label, query, pageToken],
		queryFn: ({ signal }) =>
			mailService.folder(boxId, label, query, pageToken, signal),
		enabled: Boolean(boxId),
		staleTime: 10_000,
		gcTime: 45_000,
		// Первая страница папки обновляется сама, как в открытом Gmail.
		refetchInterval: !query && !pageToken ? 20_000 : false,
	});
	const stats = useQuery({
		queryKey: ["mail", "stats", userId],
		queryFn: ({ signal }) => mailService.stats(signal),
		enabled: Boolean(boxId && folder.isFetched),
		refetchInterval: 45_000,
		staleTime: 30_000,
		retry: false,
	});
	const resultRows = folder.data?.rows ?? [];
	const statusByMailbox = new Map(
		stats.data?.stats.map((status) => [status.id, status]),
	);
	const customLabels = useMemo(
		() =>
			(labels.data?.labels ?? [])
				.filter((item) => item.type === "user")
				.sort((a, b) => a.name.localeCompare(b.name, "ru", { numeric: true })),
		[labels.data],
	);
	const countGroups = useMemo(() => {
		return labelCountGroups(customLabels.map(({ id }) => id));
	}, [customLabels]);
	const folderCounts = useQueries({
		queries: boxId
			? countGroups.map((ids) => ({
					queryKey: ["mail", "folder-counts", boxId, ids],
					queryFn: ({ signal }: { signal: AbortSignal }) =>
						mailService.folderCounts(boxId, ids, signal),
					enabled: folder.isFetched,
					staleTime: 15_000,
					refetchInterval: 30_000,
				}))
			: [],
		combine: (responses) => {
			const counts: Record<string, number | null> = {};
			for (const response of responses)
				Object.assign(counts, response.data?.counts);
			return counts;
		},
	});
	const selected =
		openRow?.boxId === boxId
			? (resultRows.find((item) => item.threadId === openRow.row.threadId) ??
				openRow.row)
			: undefined;
	const customIds = new Set(customLabels.map(({ id }) => id));
	const colorIds = [
		...new Set([
			label,
			...(selected?.labels ?? []),
			...resultRows.flatMap((row) =>
				row.labels
					.filter((id) => id !== label && customIds.has(id))
					.slice(0, 2),
			),
			...customLabels.map(({ id }) => id),
		]),
	]
		.filter((id) => customIds.has(id))
		.slice(0, 32)
		.sort()
		.join(",");
	const colors = useQuery({
		queryKey: ["mail", "label-colors", boxId, colorIds],
		queryFn: ({ signal }) => mailService.labelColors(boxId, colorIds, signal),
		enabled: Boolean(boxId && folder.isFetched && colorIds),
		staleTime: 4 * 60_000,
		retry: false,
	});
	const userLabels = useMemo(
		() =>
			customLabels.map((label) => ({
				...label,
				color: colors.data?.colors[label.id] ?? label.color,
			})),
		[customLabels, colors.data],
	);
	const currentTitle =
		folders.find((item) => item.id === label)?.title ??
		categories.find(([id]) => id === label)?.[1] ??
		userLabels.find((item) => item.id === label)?.name ??
		t("Письма");
	const isInbox = label === "INBOX" || label.startsWith("CATEGORY_");
	const activeExtraFolder = systemFolders
		.slice(visibleFolderCount)
		.some(({ id }) => id === label);
	const reset = useCallback(() => {
		setPages([""]);
		setOpenRow(undefined);
	}, []);
	const changeFolder = (value: string) => {
		setQueueMode(false);
		setLabel(value);
		reset();
	};
	const openSpam = (value: string) => {
		setQueueMode(false);
		setSelectedBox(value);
		setLabel("SPAM");
		setQuery("");
		setSearch("");
		reset();
	};
	const chooseBox = useCallback(
		(value: string) => {
			setQueueMode(false);
			setSelectedBox(value);
			setLabel("INBOX");
			setQuery("");
			setSearch("");
			reset();
		},
		[reset],
	);
	useEffect(() => {
		if (!destination || !("mailboxId" in destination)) return;
		setProjectId(null);
		chooseBox(destination.mailboxId);
		// A ticket opens its letter directly; the thread view loads the rest by id.
		if (destination.threadId)
			setReadOnArrival({
				box: destination.mailboxId,
				id: destination.threadId,
			});
		if (destination.threadId)
			setOpenRow({
				boxId: destination.mailboxId,
				row: {
					id: destination.threadId,
					threadId: destination.threadId,
					labels: [],
					count: 1,
					date: 0,
					from: "",
					to: "",
					cc: "",
					bcc: "",
					subject: destination.subject ?? "",
					snippet: "",
					replyTo: null,
					messageId: null,
				},
			});
		void navigate({
			to: "/mail",
			replace: true,
			search: {},
			state: (previous) => ({ ...previous, workspaceSearch: undefined }),
		});
	}, [destination, chooseBox, navigate]);
	const chooseProject = (id: string | null) => {
		setProjectId(id);
		chooseBox(boxId);
	};
	const refreshFolder = (mailbox: string) => {
		void client.invalidateQueries({ queryKey: ["mail", "folder", mailbox] });
		void client.invalidateQueries({ queryKey: ["mail", "thread", mailbox] });
		void client.invalidateQueries({ queryKey: ["mail", "stats", userId] });
		void client.invalidateQueries({
			queryKey: ["mail", "folder-counts", mailbox],
		});
	};
	const updateLabelCache = (box: string, changed: MailLabel) => {
		const queryKey = ["mail", "labels", box];
		const colorKey = ["mail", "label-colors", box];
		client.setQueryData<{ labels: MailLabel[] }>(queryKey, (current) => ({
			labels: [
				...(current?.labels ?? []).filter(({ id }) => id !== changed.id),
				changed,
			],
		}));
		if (changed.color) {
			client.setQueriesData<
				Awaited<ReturnType<typeof mailService.labelColors>>
			>(
				{ queryKey: colorKey },
				(current) =>
					current && {
						colors: { ...current.colors, [changed.id]: changed.color ?? null },
					},
			);
		}
		void client.invalidateQueries({ queryKey: colorKey });
	};
	const createLabel = useMutation({
		mutationFn: ({
			box,
			name,
			color,
		}: {
			box: string;
			name: string;
			color?: MailLabelColor;
		}) => mailService.createLabel(box, name, color),
		onSuccess: (created, { box }) => updateLabelCache(box, created),
	});
	const updateColor = useMutation({
		mutationFn: ({
			box,
			id,
			color,
		}: {
			box: string;
			id: string;
			color: MailLabelColor;
		}) => mailService.setLabelColor(box, id, color),
		onSuccess: (edited, { box }) => updateLabelCache(box, edited),
	});
	const threadAction = useMutation({
		mutationFn: (request: ThreadActionRequest) =>
			mailService.change(
				request.box,
				request.id,
				request.action,
				request.label,
				request.source,
				request.labels,
			),
		onSuccess: (_, request) => {
			const { add, remove } = labelChangesFor(request);
			if (add.length || remove.size) {
				const updateLabels = (row: MailRow) =>
					applyLabelChanges(row, request.id, add, remove);
				const folders = client.getQueriesData<
					Awaited<ReturnType<typeof mailService.folder>>
				>({ queryKey: ["mail", "folder", request.box] });
				for (const [queryKey, folder] of folders) {
					if (!folder) continue;
					const folderLabel = String(queryKey[3]);
					const leavesFolder = threadLeavesFolder(folderLabel, remove);
					client.setQueryData(queryKey, {
						...folder,
						rows: leavesFolder
							? folder.rows.filter((row) => row.threadId !== request.id)
							: folder.rows.map(updateLabels),
					});
				}
				setOpenRow((current) =>
					current?.boxId === request.box
						? { ...current, row: updateLabels(current.row) }
						: current,
				);
			}
			refreshFolder(request.box);
			if (request.action === "move-label") setNotice(t("Письмо перемещено"));
			if (threadClosingActions.has(request.action))
				setOpenRow((row) =>
					row?.row.threadId === request.id && request.box === row.boxId
						? undefined
						: row,
				);
		},
	});
	useEffect(() => {
		if (!readOnArrival) return;
		setReadOnArrival(undefined);
		threadAction.mutate({ ...readOnArrival, action: "read" });
	}, [readOnArrival, threadAction.mutate]);
	const openDraft = useMutation({
		mutationFn: ({ mailbox, id }: { mailbox: Mailbox; id: string }) =>
			mailService.draft(mailbox.id, id),
		onSuccess: ({ message, id }, { mailbox }) =>
			setComposer({
				box: mailbox,
				draft: {
					...emptyMailDraft,
					draftId: id,
					to: message.to,
					cc: message.cc,
					bcc: message.bcc,
					subject: message.subject,
					text: plainMailBody(message),
					html: message.html || undefined,
					threadId: message.inReplyTo ? message.threadId : undefined,
					replyId: message.inReplyTo ?? undefined,
					preservedAttachments: message.attachments.length > 0,
				},
			}),
	});
	const workspaceRef = useRef<HTMLElement>(null);
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			const action = mailHotkey(event);
			const root = workspaceRef.current;
			if (action && root && runMailHotkey(root, action)) event.preventDefault();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);
	useEffect(() => {
		if (!stats.data) return;
		const arrivals: string[] = [];
		for (const status of stats.data.stats) {
			if (status.unread == null) continue;
			const previous = lastDates.current.get(status.id);
			const date = status.recentDate ?? 0;
			if (previous !== undefined && date > previous && status.unread > 0)
				arrivals.push(status.id);
			lastDates.current.set(status.id, Math.max(previous ?? 0, date));
		}
		if (!arrivals.length) return;
		for (const mailbox of arrivals)
			void client.invalidateQueries({ queryKey: ["mail", "folder", mailbox] });
	}, [stats.data, client]);
	useEffect(() => {
		if (
			!selectedBox ||
			!list.data ||
			list.data.mailboxes.some(({ id }) => id === selectedBox)
		)
			return;
		setSelectedBox("");
		setOpenRow(undefined);
		setComposer(undefined);
		setPages([""]);
		setLabel("INBOX");
	}, [list.data, selectedBox]);
	const permissionsChanged = list.data ? box : undefined;
	const active = queueMode
		? queueThread
		: Boolean(permissionsChanged && selected);
	const moveSource = userLabels.some((item) => item.id === label)
		? label
		: selected?.labels.includes("INBOX")
			? "INBOX"
			: undefined;
	const onThread = (action: string) => {
		if (!selected || !box || threadAction.isPending) return;
		threadAction.mutate({
			id: selected.threadId,
			box: box.id,
			action,
		});
	};
	const pickerAction = threadAction.variables?.action;
	const operationError =
		(pickerAction === "set-labels" || pickerAction === "move-label"
			? undefined
			: threadAction.error) ?? openDraft.error;
	return (
		<section
			ref={workspaceRef}
			className="mail-workspace"
			aria-label={t("Почтовые ящики")}
			data-thread={active}
		>
			<h1 className="sr-only">{t("Почта")}</h1>
			{notice && (
				<output className="mail-banner">
					<span>{notice}</span>
					<button
						type="button"
						className="mail-button"
						onClick={() => setNotice("")}
					>
						{t("Закрыть")}
					</button>
				</output>
			)}
			<ErrorToast message={operationError ? operationError.message : undefined} />
			{list.isPending ? (
				<ScreenSpinner label={t("Загружаем доступные ящики…")} cover={false} />
			) : list.error ? (
				<div className="mail-empty">
					<p role="alert" className="mail-error">
						{list.error.message}
					</p>
					<button
						type="button"
						className="mail-button"
						onClick={() => void list.refetch()}
					>
						{t("Повторить")}
					</button>
				</div>
			) : !list.data?.configured ? (
				<div className="mail-empty">
					<Mail size={30} />
					<h2>{t("Подключение Gmail ожидает настройки")}</h2>
					<p>
						{admin
							? t(
									"Настройки подключения находятся в разделе «Администрирование».",
								)
							: t("Администратор сможет выдать доступ после настройки почты.")}
					</p>
					{admin && (
						<Link to="/admin" hash="mailboxes" className="mail-button">
							{t("Управление ящиками")}
						</Link>
					)}
				</div>
			) : !mailboxes.length ? (
				<div className="mail-empty">
					<Inbox size={30} />
					<h2>
						{admin
							? t("Подключите первый рабочий ящик")
							: t("Почтовые ящики пока недоступны")}
					</h2>
					<p>
						{admin
							? t("Подключите Gmail в разделе «Администрирование».")
							: t("Доступ появится после назначения администратором.")}
					</p>
					{admin && (
						<Link
							to="/admin"
							hash="mailboxes"
							className="mail-button"
							data-primary="true"
						>
							{t("Управление ящиками")}
						</Link>
					)}
				</div>
			) : (
				<div className="mail-grid">
					<MailProjectFolders
						canManage={canManageFolders}
						key={userId}
						projects={projects}
						selected={projectScope}
						mailboxes={mailboxes}
						statusByMailbox={statusByMailbox}
						onSelect={chooseProject}
					/>
					<div className="mail-navigation">
						<MailAccountPicker
							key={projectScope === null ? "all" : `project:${projectScope}`}
							active={box}
							mailboxes={scopedMailboxes}
							statusByMailbox={statusByMailbox}
							onChange={chooseBox}
						/>
						{box && (
							<aside
								className="mail-sidebar supportos-scroll"
								aria-label={t("Папки и действия ящика")}
							>
								<button
									type="button"
									className="mail-button mail-compose-trigger"
									data-primary="true"
									data-mail-hotkey="compose"
									title="Alt + N"
									onClick={() => setComposer({ box, draft: emptyMailDraft })}
								>
									<Pencil size={15} /> {t("Написать")}
								</button>
								{admin && statusByMailbox.get(boxId)?.reconnect && (
									<Link to="/admin" hash="mailboxes" className="mail-button">
										{t("Переподключение ящика")}
									</Link>
								)}
								{scopedMailboxes.length > 1 && (
									<button
										type="button"
										className="mail-nav mail-queue-nav"
										aria-pressed={queueMode}
										title={t("Новые письма из всех ящиков в одном списке")}
										onClick={() => {
											setQueueMode(true);
											setQueueThread(false);
											setOpenRow(undefined);
										}}
									>
										<Layers size={15} aria-hidden="true" />
										<span>{t("Общий входящий")}</span>
									</button>
								)}
								{orderingFolders && canManageFolders ? (
									<MailFolderOrderEditor
										current={systemFolders}
										defaults={folders}
										onSave={(order) => saveFolderOrder.mutateAsync(order)}
										onClose={() => setOrderingFolders(false)}
									/>
								) : (
									<nav
										aria-label={t("Папки Gmail")}
										className="mail-folders"
										data-show-extra={
											showMoreFolders ||
											activeExtraFolder ||
											folderDrag.dragging
										}
									>
										{systemFolders.map(({ id, title, icon: Icon }, index) => (
											<button
												type="button"
												key={id}
												className="mail-nav"
												data-extra={index >= visibleFolderCount}
												{...folderDrag.rowProps(id)}
												title={
													canManageFolders
														? t("Перетащите, чтобы изменить порядок")
														: undefined
												}
												aria-pressed={
													!queueMode &&
													(id === "INBOX" ? isInbox : id === label)
												}
												onClick={() => changeFolder(id)}
											>
												<Icon size={15} aria-hidden="true" />
												<span>{title}</span>
												<MailFolderCount
													count={
														folderCounts[id] ??
														(id === "INBOX"
															? statusByMailbox.get(boxId)?.unread
															: undefined)
													}
													drafts={id === "DRAFT"}
												/>
											</button>
										))}
										<div className="mail-system-more-row">
											<button
												type="button"
												className="mail-nav mail-system-more"
												aria-expanded={showMoreFolders || activeExtraFolder}
												onClick={() => setShowMoreFolders((shown) => !shown)}
												hidden={activeExtraFolder}
											>
												<ChevronDown size={14} aria-hidden="true" />
												<span>
													{showMoreFolders
														? t("Свернуть")
														: t("Ещё папки Gmail")}
												</span>
											</button>
											{canManageFolders && (
												<button
													type="button"
													className="mail-icon mail-folder-order-trigger"
													title={t("Порядок папок")}
													aria-label={t("Порядок папок")}
													onClick={() => setOrderingFolders(true)}
												>
													<ArrowUpDown size={14} aria-hidden="true" />
												</button>
											)}
										</div>
									</nav>
								)}
								<MailFolderNavigation
									canManage={canManageFolders}
									key={box.id}
									labels={userLabels}
									active={label}
									loading={labels.isPending}
									error={labels.isError}
									counts={folderCounts}
									onSelect={changeFolder}
									onCreate={(name, color) =>
										createLabel.mutateAsync({ box: box.id, name, color })
									}
									onEdit={async (id, name, color) => {
										const edited = await mailService.editLabel(
											box.id,
											id,
											name,
											color,
										);
										updateLabelCache(box.id, edited);
										void client.invalidateQueries({
											queryKey: ["mail", "labels", box.id],
										});
									}}
									onDelete={async (id) => {
										await mailService.deleteLabel(box.id, id);
										if (label === id) changeFolder("INBOX");
										const queryKey = ["mail", "labels", box.id];
										client.setQueryData<{ labels: MailLabel[] }>(
											queryKey,
											(current) =>
												current && {
													labels: current.labels.filter(
														(item) => item.id !== id,
													),
												},
										);
										void client.invalidateQueries({ queryKey });
										refreshFolder(box.id);
									}}
								/>
							</aside>
						)}
					</div>
					{queueMode && (
						<MailQueue
							mailboxes={scopedMailboxes}
							userId={userId}
							stats={stats.data?.stats}
							onOpenSpam={openSpam}
							onOpenChange={setQueueThread}
							onCompose={(target, draft) => setComposer({ box: target, draft })}
						/>
					)}
					{box && !queueMode && (
						<section className="mail-list" aria-label={t("Список писем")}>
							<header className="mail-list-header">
								<div>
									<h2>{currentTitle}</h2>
								</div>
								<form
									className="mail-search"
									onSubmit={(event) => {
										event.preventDefault();
										setQuery(search.trim());
										reset();
									}}
								>
									<Search size={15} />
									<input
										aria-label={t("Поиск в выбранной папке")}
										placeholder={t("Поиск")}
										maxLength={300}
										value={search}
										onChange={(event) => {
											setSearch(event.target.value);
											if (!event.target.value && query) {
												setQuery("");
												reset();
											}
										}}
									/>
									<button
										type="submit"
										className="mail-icon"
										aria-label={t("Найти")}
									>
										<ChevronRight size={16} />
									</button>
								</form>
								<button
									type="button"
									className="mail-icon mail-refresh"
									title={t("Обновить письма")}
									aria-label={t("Обновить письма")}
									data-busy={folder.isFetching}
									onClick={() => {
										void folder.refetch();
										void stats.refetch();
										void client.invalidateQueries({
											queryKey: ["mail", "folder-counts", boxId],
										});
									}}
								>
									<RefreshCw size={16} aria-hidden="true" />
								</button>
							</header>
							{isInbox && (
								<nav
									className="mail-categories supportos-scroll"
									aria-label={t("Категории входящих")}
								>
									{categories.map(([id, title]) => (
										<button
											key={id}
											type="button"
											className="mail-category"
											aria-pressed={id === label}
											onClick={() => changeFolder(id)}
										>
											{title}
										</button>
									))}
								</nav>
							)}
							<div className="mail-list-scroll supportos-scroll">
								{folder.isPending ? (
									<LoadingState message={t("Загружаем письма…")} />
								) : folder.error && !folder.data ? (
									<div className="mail-empty">
										<p role="alert" className="mail-error">
											{folder.error.message}
										</p>
										<button
											type="button"
											className="mail-button"
											onClick={() => void folder.refetch()}
										>
											{t("Повторить")}
										</button>
										{admin && (
											<Link
												to="/admin"
												hash="mailboxes"
												className="mail-button"
											>
												{t("Управление ящиками")}
											</Link>
										)}
									</div>
								) : resultRows.length === 0 ? (
									<p className="mail-empty">
										{query
											? t("Письма по запросу не найдены")
											: t("Здесь пока нет писем")}
									</p>
								) : (
									<ul>
										{resultRows.map((row) => {
											const applied = userLabels.filter(
												({ id }) => id !== label && row.labels.includes(id),
											);
											return (
												<li key={row.draftId ?? row.id}>
													<button
														type="button"
														className="mail-row"
														data-unread={row.labels.includes("UNREAD")}
														aria-pressed={row.threadId === selected?.threadId}
														onClick={() => {
															if (row.draftId) {
																if (!openDraft.isPending)
																	openDraft.mutate({
																		mailbox: box,
																		id: row.draftId,
																	});
																return;
															}
															setOpenRow({ boxId: box.id, row });
															if (
																row.labels.includes("UNREAD") &&
																!threadAction.isPending
															)
																threadAction.mutate({
																	box: box.id,
																	id: row.threadId,
																	action: "read",
																});
														}}
													>
														<span className="mail-row-top">
															{(() => {
																const people =
																	label === "SENT" || label === "DRAFT"
																		? row.to
																		: row.from;
																return (
																	<span title={people || undefined}>
																		{mailPeople(people) ||
																			(label === "SENT" || label === "DRAFT"
																				? t("Без адресата")
																				: t("Без отправителя"))}
																	</span>
																);
															})()}
															<time>{mailDate(row.date)}</time>
														</span>
														<span className="mail-row-details">
															<span className="mail-row-subject">
																{row.labels.includes("STARRED") && (
																	<Star
																		size={12}
																		fill="currentColor"
																		aria-label={t("Помечено")}
																	/>
																)}
																{row.subject || t("Без темы")}
																{row.count > 1 && <small>{row.count}</small>}
															</span>
															{row.labels.includes("UNREAD") && (
																<span className="mail-row-unread">
																	{t("Непрочитано")}
																</span>
															)}
														</span>
														<span className="mail-row-preview">
															{row.snippet}
														</span>
														{row.staffSender && (
															<span
																className="mail-staff-sender"
																title={t("Отправил: {staffSender}", {
																	staffSender: row.staffSender,
																})}
															>
																<UserRound size={12} aria-hidden="true" />
																<span>
																	{t("Отправил:")} {row.staffSender}
																</span>
															</span>
														)}
														{row.state &&
															((mailAssigneesShown && row.state.assignee) ||
																row.state.status !== "open") && (
																<span className="mail-row-state">
																	{mailAssigneesShown && row.state.assignee && (
																		<span
																			className="mail-staff-sender"
																			data-mine={
																				row.state.assignee.id === userId
																			}
																			title={t("Ведёт: {name}", {
																				name: row.state.assignee.name,
																			})}
																		>
																			<UserRound size={12} aria-hidden="true" />
																			<span>
																				{row.state.assignee.id === userId
																					? t("Моё")
																					: row.state.assignee.name}
																			</span>
																		</span>
																	)}
																	{row.state.status !== "open" && (
																		<span
																			className="mail-tag"
																			data-status={row.state.status}
																		>
																			{mailStatusLabels[row.state.status]}
																		</span>
																	)}
																</span>
															)}
														{label !== "SPAM" &&
															row.labels.includes("SPAM") && (
																<span className="mail-row-tags">
																	<span
																		className="mail-tag"
																		data-status="spam"
																		title={t("Письмо лежит в папке «Спам»")}
																	>
																		<ShieldAlert size={11} aria-hidden="true" />
																		{t("Из спама")}
																	</span>
																</span>
															)}
														{applied.length > 0 && (
															<span className="mail-row-tags">
																{applied.slice(0, 2).map((label) => (
																	<MailLabelChip key={label.id} label={label} />
																))}
																{applied.length > 2 && (
																	<span className="mail-tag">
																		+{applied.length - 2}
																	</span>
																)}
															</span>
														)}
													</button>
												</li>
											);
										})}
									</ul>
								)}
							</div>
							{(folder.data?.next || pages.length > 1) && (
								<footer className="mail-pagination">
									<span>
										{t("Страница")} {pages.length}
									</span>
									<button
										type="button"
										className="mail-icon"
										aria-label={t("Предыдущая страница")}
										disabled={pages.length === 1}
										onClick={() => {
											setPages(pages.slice(0, -1));
											setOpenRow(undefined);
										}}
									>
										<ChevronLeft size={17} />
									</button>
									<button
										type="button"
										className="mail-icon"
										aria-label={t("Следующая страница")}
										disabled={!folder.data?.next}
										onClick={() => {
											if (folder.data?.next)
												setPages([...pages, folder.data.next]);
											setOpenRow(undefined);
										}}
									>
										<ChevronRight size={17} />
									</button>
								</footer>
							)}
						</section>
					)}
					{box &&
						!queueMode &&
						(selected ? (
							<MailThread
								key={`${boxId}-${selected.threadId}`}
								box={boxId}
								address={box.address}
								row={selected}
								userId={userId}
								onBack={() => setOpenRow(undefined)}
								onCompose={(draft) => setComposer({ box, draft })}
								onPlayerLetters={(email) => {
									const text = `from:${email} OR to:${email}`;
									// Every letter with this player: their own and the team's answers.
									setQueueMode(false);
									setLabel("ALL");
									setSearch(text);
									setQuery(text);
									reset();
								}}
								organizer={
									<MailLabelControls
										canManage={canManageFolders}
										labels={userLabels}
										applied={selected.labels}
										source={moveSource}
										disabled={threadAction.isPending}
										canMove={
											!selected.labels.some(
												(id) => id === "TRASH" || id === "SPAM",
											) &&
											label !== "TRASH" &&
											label !== "SPAM"
										}
										onApply={(labels) =>
											threadAction.mutateAsync({
												box: boxId,
												id: selected.threadId,
												action: "set-labels",
												labels,
											})
										}
										onMove={(label) =>
											threadAction.mutateAsync({
												box: boxId,
												id: selected.threadId,
												action: "move-label",
												label,
												source: moveSource,
											})
										}
										onCreate={(name, color) =>
											createLabel.mutateAsync({ box: box.id, name, color })
										}
										onColor={(id, color) =>
											updateColor.mutateAsync({ box: boxId, id, color })
										}
									/>
								}
								toolbar={
									<MailThreadActions
										labels={selected.labels}
										folder={label}
										busy={threadAction.isPending}
										onAction={onThread}
									/>
								}
							/>
						) : (
							<div className="mail-thread mail-empty mail-thread-placeholder">
								<span className="mail-empty-icon">
									<Mail size={23} aria-hidden="true" />
								</span>
								<h2>{t("Выберите письмо")}</h2>
							</div>
						))}
					{!box && (
						<div className="mail-empty mail-empty-project">
							<Inbox size={26} aria-hidden="true" />
							<h2>{t("В отделе нет доступных ящиков")}</h2>
							<button
								type="button"
								className="mail-button"
								onClick={() => chooseProject(null)}
							>
								{t("Открыть отдел с ящиками")}
							</button>
						</div>
					)}
				</div>
			)}
			{composer && mailboxes.some(({ id }) => composer.box.id === id) && (
				<MailComposer
					key={`${userId ?? ""}:${composer.box.id}`}
					box={composer.box}
					userId={userId}
					draft={composer.draft}
					onClose={() => setComposer(undefined)}
					onDone={(message) => {
						setNotice(message);
						refreshFolder(composer.box.id);
						setComposer(undefined);
					}}
				/>
			)}
		</section>
	);
}
