import { createActionMutationCache } from "@/shared/errors/mutation-feedback";
import { LoadingState } from "@/components/ui/LoadingState";
import { Pagination } from "@/components/ui/Pagination";
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
	Activity,
	Archive,
	ArrowDownToLine,
	ArrowLeft,
	Ban,
	Bell,
	CheckCheck,
	ChevronDown,
	ContactRound,
	ExternalLink,
	FileText,
	Headphones,
	Inbox,
	Languages,
	ListChecks,
	ListTodo,
	LoaderCircle,
	LockKeyhole,
	Maximize2,
	MessageCircle,
	MessageSquareText,
	MessagesSquare,
	Minimize2,
	PanelLeftClose,
	PanelLeftOpen,
	Paperclip,
	Plus,
	RefreshCw,
	Send,
	Settings2,
	Tag,
	Ticket as TicketIcon,
	UserRound,
	UserRoundPlus,
	UsersRound,
	X,
} from "lucide-react";
import { type CSSProperties, Fragment, lazy, Suspense, type KeyboardEvent, type ReactNode, useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { ScreenSpinner } from "@/components/ui/Spinner";
import type { Bind } from "@/entities/bind";
import { useBonusToolsData } from "@/features/bonuses/useBonusToolsData";
import { AgentProfileDialog } from "@/features/chatwoot/AgentProfileDialog";
import { ChatActivityPage, ChatTeamIndicator } from "@/features/chatwoot/ChatActivityPage";
import { ChatDirectorySettingsDialog } from "@/features/chatwoot/ChatDirectorySettingsDialog";
import { ChatwootWebhookSettingsDialog } from "@/features/chatwoot/ChatwootWebhookSettingsDialog";
import { CustomAttributesDialog } from "@/features/chatwoot/CustomAttributesDialog";
import { WebsiteDomainsDialog } from "@/features/chatwoot/WebsiteDomainsDialog";
import { openNotificationCenterEvent } from "@/features/notifications/notification-feed";
import { CreateTicketDialog, ticketNote } from "@/features/tickets/CreateTicketDialog";
import {
	type ActiveChatFilters,
	type ChatwootAgent,
	type ChatwootCoachingNote,
	type ChatwootConversation,
	type ChatwootCustomAttributeDefinition,
	type ChatwootInbox,
	type ChatwootMessage,
	type ChatwootPriority,
	type ChatwootStatus,
	type ChatwootTeam,
	type ConversationSearch,
	chatwootFileBase64,
	chatwootService,
} from "@/services/chatwoot.service";
import { workService } from "@/services/work.service";
import { preferUsedBinds, searchBinds } from "@/shared/lib/bind-search";
import { adjacentTemplateVariable, fillChatBind } from "@/shared/lib/chat-bind-variables";
import {
	getBindTitle,
	getBindTranslation,
} from "@/shared/modals/knowledge-modal-helpers";
import { can } from "../../../shared/access.js";
import { useAuthStore } from "@/store/auth.store";
import type { LanguageCode } from "@/store/knowledge.store";
import { useKnowledgeStore } from "@/store/knowledge.store";
import { isMapBindMaterial } from "@/widgets/Workspace/map-bind";
import { ActiveChatsTable } from "./ActiveChatsTable";
const WorkQueue = lazy(() =>
	import("@/features/work/WorkQueuePage").then((module) => ({ default: module.WorkQueue })),
);
const WorkCount = lazy(() =>
	import("@/features/work/WorkQueuePage").then((module) => ({ default: module.WorkCount })),
);
const workPanelKey = "supportos-chat-work-panel";
import "@/features/work/work.css";
import { ChatAvatar, initials } from "./ChatAvatar";
import { ChatBulkActions } from "./ChatBulkActions";
import { ChatClockProvider, WaitingTime } from "./ChatClock";
import { CoachingComposer, type CoachingRecipient, CoachingThreadTabs, ObservationHeader } from "./ChatCoaching";
import { ChatContactEditor } from "./ChatContactEditor";
import { ChatContactsWorkspace } from "./ChatContactsWorkspace";
import { CoachingBubble, MessageBubble, ticketCandidates } from "./ChatMessageBubbles";
import { ChatOperationsPage } from "./ChatOperationsPage";
import { ChatSettingsWorkspace } from "./ChatSettingsWorkspace";
import { TeamWorkspace } from "./ChatTeamWorkspace";
import { ChatTransferDialog } from "./ChatTransferDialog";
import { ConversationActions, conversationPriorityLabels, conversationStatusLabels } from "./ConversationActions";
import { type ConversationFilters, ConversationListToolbar, countConversationFilters, emptyConversationFilters } from "./ConversationListToolbar";
import { ConversationWindows, chatWindowsReducer, initialChatWindows, MAX_CHAT_WINDOWS } from "./ConversationWindows";
import { hasRecentChatWebhook } from "./chat-alerts";
import { dateLabel, timestampMs } from "./chat-dates";
import { chatDraftsKey, readChatDrafts, type SavedChatDraft, writeChatDrafts } from "./chat-drafts";
import { convertChatBindMoney, playerCurrencyFrom } from "./chat-player-currency";
import { needsTagReminder } from "./chat-tag-reminder";
import { depositTags, projectTagScope, tagsForProject, totalDepositFrom } from "./chat-tags";
import { canChooseVipProfile, IncomingVipChat, matchesChatTeam } from "./IncomingVipChat";
import { adjacentChatId, dialogOpen, type InboxHotkey, inboxHotkey } from "./inbox-hotkeys";
import { crmWorkspaceUrl } from "./crm-workspace";
import { replyLanguageName, replyLanguages, translateChatReply } from "./reply-translation";
import { useChatPolling } from "./useChatPolling";
import { useChatPopover } from "./useChatPopover";
import { useInboxRealtime } from "./useInboxRealtime";
import { VipIdentityDialog, vipChatIdentityKey, vipProfilesKey } from "./VipIdentityDialog";
import "./inbox-workspace.css";
import { localeTag, t } from "@/shared/i18n";
import { ErrorToast } from "@/shared/errors/error-toasts";
import { BackofficeCard } from "@/features/players/BackofficeCard";

type Scope = "mine" | "queue" | "history" | "active";
type WorkspaceSection = "inbox" | "activity" | "team" | "archive" | "contacts" | "supervisor" | "settings";
const languages: Array<{ id: LanguageCode; label: string }> = [
	{ id: "ru", label: "RU" },
	{ id: "en", label: "EN" },
	{ id: "de", label: "DE" },
	{ id: "pt", label: "PT" },
	{ id: "el", label: "GR" },
];

function rowsFrom(result: unknown): ChatwootConversation[] {
	if (!result || typeof result !== "object") return [];
	if (Array.isArray(result)) return result as ChatwootConversation[];
	const value = result as {
		data?: { payload?: ChatwootConversation[] };
		payload?: ChatwootConversation[];
	};
	return value.data?.payload ?? value.payload ?? [];
}
function withoutConversation(result: unknown, id: number) {
	if (Array.isArray(result)) return result.filter((item) => (item as ChatwootConversation).id !== id);
	if (!result || typeof result !== "object") return result;
	const value = result as {
		data?: { payload?: ChatwootConversation[]; [key: string]: unknown };
		payload?: ChatwootConversation[];
		[key: string]: unknown;
	};
	if (Array.isArray(value.data?.payload))
		return { ...value, data: { ...value.data, payload: value.data.payload.filter((item) => item.id !== id) } };
	if (Array.isArray(value.payload)) return { ...value, payload: value.payload.filter((item) => item.id !== id) };
	return result;
}

function updateConversationStatus(client: QueryClient, id: number, status: ChatwootStatus) {
	const key = ["chatwoot", "conversation", id];
	client.setQueryData<ChatwootConversation>(key, (chat) => chat && { ...chat, status });
	const archived = status === "resolved" || status === "snoozed";
	for (const [key, cached] of client.getQueriesData({ queryKey: ["chatwoot", "conversations"] })) {
		const request = key[2] as ConversationSearch | undefined;
		const remove = request?.scope === "history"
			? request.status !== "all" && request.status !== status
			: archived;
		if (remove) client.setQueryData(key, withoutConversation(cached, id));
	}
	if (archived) {
		for (const [key, overview] of client.getQueriesData<Awaited<ReturnType<typeof chatwootService.activeOverview>>>({ queryKey: ["chatwoot", "active-overview"] })) {
			if (!overview?.rows.some((row) => row.id === id)) continue;
			const watching = (key[2] as ActiveChatFilters | undefined)?.mode === "watching";
			const rows = watching
				? overview.rows.map((row) => row.id === id ? { ...row, status, waitingSince: undefined } : row)
				: overview.rows.filter((row) => row.id !== id);
			const total = watching || overview.total === null ? overview.total : Math.max(0, overview.total - 1);
			client.setQueryData(key, { ...overview, rows, total });
		}
	}
	void client.invalidateQueries({ queryKey: key });
	void client.invalidateQueries({ queryKey: ["chatwoot", "messages", id] });
}
function listFrom<T>(result: unknown): T[] {
	if (!result || typeof result !== "object") return [];
	if (Array.isArray(result)) return result as T[];
	const value = result as { payload?: T[]; data?: { payload?: T[] } };
	return value.payload ?? value.data?.payload ?? [];
}
const chatDay = new Intl.DateTimeFormat(localeTag(), { day: "numeric", month: "long", year: "numeric" });
const archiveListDate = new Intl.DateTimeFormat(localeTag(), { day: "numeric", month: "short", year: "numeric" });

function conversationWaitingSince(conversation: ChatwootConversation, last = conversation.last_non_activity_message) {
	if (conversation.status !== "open" && conversation.status !== "pending") return;
	const since = conversation.waiting_since;
	if (last && !last.private) {
		const type = String(last.message_type);
		if (["1", "outgoing"].includes(type) && last.sender?.type?.toLowerCase() !== "agentbot" &&
			since && last.created_at && timestampMs(last.created_at) >= timestampMs(since)) return;
		if (!since && ["0", "incoming"].includes(type)) return last.created_at;
	}
	return since || undefined;
}

function firstReplyPending(conversation: ChatwootConversation, since?: number) {
	const firstReply = conversation.first_reply_created_at;
	if (firstReply !== undefined) return firstReply === null || firstReply === 0 || firstReply === "0";
	return Boolean(since && since === conversation.created_at);
}

export function AgentInboxPage() {
	const parentClient = useQueryClient();
	const identity = useAuthStore((state) => {
		const session = state.session;
		const access = session?.user.access;
		return session ? `${session.user.id}:${session.sessionId ?? ""}:${access?.version ?? ""}:${access?.roles.map((role) => role.id).join(",") ?? ""}` : "";
	});
	return <InboxSession key={identity} parentClient={parentClient} />;
}

function InboxSession({ parentClient }: { parentClient: QueryClient }) {
	const [client] = useState(() => new QueryClient({ defaultOptions: parentClient.getDefaultOptions(), mutationCache: createActionMutationCache() }));
	useEffect(() => () => client.clear(), [client]);
	return <QueryClientProvider client={client}><ChatClockProvider><AgentInboxWorkspace notificationClient={parentClient} /></ChatClockProvider></QueryClientProvider>;
}

type CoachingDraft = { text: string; coachTo?: CoachingRecipient };
type MessageDraft = { text: string; files: File[] };
type ComposerMode = "reply" | "note";
type OperatorDraft = { mode: ComposerMode; reply: MessageDraft; note: MessageDraft; replyLanguage?: string };
type UpdateOperatorDraft = (id: number, change: (current: OperatorDraft) => OperatorDraft) => void;
const emptyMessageDraft: MessageDraft = { text: "", files: [] };
const emptyOperatorDraft: OperatorDraft = { mode: "reply", reply: emptyMessageDraft, note: emptyMessageDraft };
const minEditorHeight = 40;
const maxEditorHeight = 420;

function AgentInboxWorkspace({ notificationClient }: { notificationClient: QueryClient }) {
	const client = useQueryClient();
	const user = useAuthStore((s) => s.session?.user);
	const editorHeightKey = `supportos:chatwoot:editor-height:${user?.id ?? ""}`;
	const [editorHeight, setEditorHeight] = useState<number | null>(() => {
		try {
			const saved = Number(localStorage.getItem(editorHeightKey));
			return saved >= minEditorHeight && saved <= maxEditorHeight ? saved : null;
		} catch { return null; }
	});
	const resizeEditor = (height: number | null) => {
		const next = height === null ? null : Math.round(height);
		if (next === editorHeight) return;
		setEditorHeight(next);
		try {
			if (next === null) localStorage.removeItem(editorHeightKey);
			else localStorage.setItem(editorHeightKey, String(next));
		} catch { /* use the height for this session */ }
	};
	const [scope, setScope] = useState<Scope>("mine");
	const [activeSection, setActiveSection] = useState<WorkspaceSection>("inbox");
	const [railCollapsed, setRailCollapsed] = useState(false);
	const [listWidth, setListWidth] = useState(() => {
		try { return Number(localStorage.getItem("supportos:chatwoot:list-width")) || 320; } catch { return 320; }
	});
	const [activePage, setActivePage] = useState(1);
	const [bulkSelection, setBulkSelection] = useState<{ key: string; ids: Set<number> } | null>(null);
	const [bulkBusy, setBulkBusy] = useState(false);
	const [chatWindows, dispatchChatWindow] = useReducer(chatWindowsReducer, initialChatWindows);
	const [archiveId, setArchiveId] = useState<number | null>(null);
	const [addingChat, setAddingChat] = useState(false);
	const draftsKey = chatDraftsKey(user?.id);
	const [drafts, setDrafts] = useState(() => {
		const restored = new Map<number, OperatorDraft>();
		for (const [id, saved] of readChatDrafts(draftsKey))
			restored.set(id, {
				mode: saved.mode,
				reply: { text: saved.reply, files: [] },
				note: { text: saved.note, files: [] },
				...(saved.replyLanguage ? { replyLanguage: saved.replyLanguage } : {}),
			});
		return restored;
	});
	const latestDrafts = useRef(drafts);
	const saveDrafts = useCallback(() => {
		const texts = new Map<number, SavedChatDraft>();
		for (const [id, draft] of latestDrafts.current)
			texts.set(id, { mode: draft.mode, reply: draft.reply.text, note: draft.note.text, replyLanguage: draft.replyLanguage });
		writeChatDrafts(draftsKey, texts);
	}, [draftsKey]);
	useEffect(() => {
		latestDrafts.current = drafts;
		const timer = window.setTimeout(saveDrafts, 400);
		return () => window.clearTimeout(timer);
	}, [drafts, saveDrafts]);
	useEffect(() => {
		// Save at once when the tab is reloaded or the inbox is left, before the debounce fires.
		window.addEventListener("pagehide", saveDrafts);
		return () => {
			window.removeEventListener("pagehide", saveDrafts);
			saveDrafts();
		};
	}, [saveDrafts]);
	const updateOperatorDraft: UpdateOperatorDraft = useCallback((id, change) => {
		setDrafts((previous) => {
			const draft = previous.get(id) ?? emptyOperatorDraft;
			const next = change(draft);
			if (next === draft) return previous;
			const updated = new Map(previous);
			if (next.mode === "reply" && !next.replyLanguage && !next.reply.text && !next.note.text && !next.reply.files.length && !next.note.files.length)
				updated.delete(id);
			else updated.set(id, next);
			return updated;
		});
	}, []);
	const rememberTitle = useCallback((id: number, title: string) => {
		dispatchChatWindow({ type: "title", id, title });
	}, []);
	const [supervisionId, setSupervisionId] = useState<number | null>(null);
	const [previewing, setPreviewing] = useState(false);
	const observationTrigger = useRef<HTMLElement | null>(null);
	const supervisionDrafts = useRef(new Map<number, CoachingDraft>());
	const rememberCoachingDraft = useCallback((id: number, draft: CoachingDraft) => {
		if (draft.text) supervisionDrafts.current.set(id, draft);
		else supervisionDrafts.current.delete(id);
	}, []);
	const [queueOpen, setQueueOpen] = useState(true);
	const [listFilters, setListFilters] = useState<Record<Exclude<Scope, "active">, ConversationFilters>>({
		mine: emptyConversationFilters, queue: emptyConversationFilters, history: emptyConversationFilters,
	});
	const [historyStatus, setHistoryStatus] = useState<"resolved" | "snoozed">("resolved");
	const [sitesOpen, setSitesOpen] = useState(false);
	const [webhookSettingsOpen, setWebhookSettingsOpen] = useState(false);
	const [directorySettingsOpen, setDirectorySettingsOpen] = useState(false);
	const [attributesOpen, setAttributesOpen] = useState(false);
	const [profileOpen, setProfileOpen] = useState(false);
	// Letters, tickets, status and shift beside the live chats, so nobody leaves the chats to see them.
	const [workOpen, setWorkOpen] = useState(() => {
		try { return localStorage.getItem(workPanelKey) === "1"; } catch { return false; }
	});
	const toggleWork = () => setWorkOpen((open) => {
		try { localStorage.setItem(workPanelKey, open ? "0" : "1"); } catch { /* private mode */ }
		return !open;
	});
	const [agentProfileOpen, setAgentProfileOpen] = useState(false);
	const editAgentProfile = () => { setProfileOpen(false); setAgentProfileOpen(true); };
	const accessToken = useAuthStore((s) => s.session?.accessToken);
	const canWork = useAuthStore(
		(s) => s.session?.user.access?.permissions.includes("chats.use") === true,
	);
	const canTranslate = can(user?.access, "translator.use");
	const binds = useKnowledgeStore((s) => s.binds);
	const remoteBinds = useKnowledgeStore((s) => s.remoteBinds);
	const composerBinds = useMemo(
		() => Array.from(new Map([...binds, ...remoteBinds].map((bind) => [bind.id, bind])).values()),
		[binds, remoteBinds],
	);
	const language = useKnowledgeStore((s) => s.language);
	const setLanguage = useKnowledgeStore((s) => s.setLanguage);
	const connection = useQuery({
		queryKey: ["chatwoot", "health", user?.email],
		queryFn: chatwootService.health,
		retry: false,
	});
	const capabilities = connection.data?.capabilities;
	const vipProfiles = useQuery({
		queryKey: vipProfilesKey,
		queryFn: ({ signal }) => chatwootService.vipReplyProfiles(signal),
		enabled: canWork && connection.data?.configured === true,
		staleTime: 30_000,
		retry: false,
	});
	const canManageSites = capabilities?.manageProjects === true;
	const canManageChatCapacity = capabilities?.manageRouting === true;
	const canManageWebhookSettings = capabilities?.manageWebhooks === true;
	const canOpenChatSettings = canManageSites || canManageWebhookSettings;
	const canManageAllChats = capabilities?.manageAllChats === true;
	const canSupervise = capabilities?.supervise === true;
	const { realtimeConnected, coachingRealtimeConnected } = useInboxRealtime({
		client, notificationClient, accessToken, userId: user?.id,
		configured: connection.data?.configured, hasWebhook: hasRecentChatWebhook(connection.data?.lastWebhookAt),
		canWork, canSupervise,
	});
	const poll = useChatPolling(realtimeConnected);
	const directory = useQuery({
		queryKey: ["chatwoot", "directory"],
		queryFn: chatwootService.inboxDirectory,
		enabled: connection.data?.configured === true,
		staleTime: 30000,
		refetchInterval: 30000,
	});
	const teamStatus = useQuery({
		queryKey: ["chatwoot", "team-status"],
		queryFn: chatwootService.teamStatus,
		enabled: connection.data?.configured === true,
		refetchInterval: 25_000,
	});
	const presence = useQuery({
		queryKey: ["chatwoot", "presence"],
		queryFn: () => chatwootService.presence(),
		enabled: connection.data?.configured === true,
		refetchInterval: 20_000,
	});
	const archiving = activeSection === "archive";
	const displayedScope: Scope = archiving ? "history" : scope;
	const listScope = displayedScope === "active" ? "mine" : displayedScope;
	const filters = listFilters[listScope];
	const { search, email, inboxId, agentId, label, from, to } = filters;
	const [searchRequest, setSearchRequest] = useState({ scope: listScope, text: search, email });
	const navigate = useNavigate();
	const destination = useRouterState({ select: (state) => state.location.state.workspaceSearch });
	const searchStr = useRouterState({ select: (state) => state.location.searchStr });
	const ticketChatId = Number(new URLSearchParams(searchStr).get("chatId"));
	useEffect(() => {
		if (!destination || !("archiveEmail" in destination)) return;
		const archiveQuery = destination.archiveEmail;
		setActiveSection("archive");
		setScope("history");
		setHistoryStatus("resolved");
		setListFilters((current) => ({ ...current, history: { ...emptyConversationFilters, search: archiveQuery } }));
		setSearchRequest({ scope: "history", text: archiveQuery, email: "" });
		setQueueOpen(true);
		setActivePage(1);
		setAddingChat(false);
		setArchiveId(null);
		void navigate({ to: "/inbox", replace: true, state: (previous) => ({ ...previous, workspaceSearch: undefined }) });
	}, [destination, navigate]);
	useEffect(() => {
		const timer = window.setTimeout(() => setSearchRequest({ scope: listScope, text: search, email }), 220);
		return () => window.clearTimeout(timer);
	}, [listScope, search, email]);
	const queryText = (searchRequest.scope === listScope ? searchRequest.text : search).trim();
	const queryEmail = (searchRequest.scope === listScope ? searchRequest.email : email).trim();
	const updateListFilters = (patch: Partial<ConversationFilters>) => {
		setListFilters((current) => ({ ...current, [listScope]: { ...current[listScope], ...patch } }));
		if (patch.search === "" || patch.email === "") {
			setSearchRequest({ scope: listScope, text: patch.search ?? search, email: patch.email ?? email });
		}
		setActivePage(1);
	};
	const watching = useQuery({
		queryKey: ["chatwoot", "supervision"],
		queryFn: chatwootService.supervision,
		enabled: connection.data?.configured === true && canSupervise && displayedScope === "active",
		refetchInterval: 30000,
		retry: false,
	});
	const changeWatch = useMutation({
		mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) => chatwootService.setSupervision(id, enabled),
		onSuccess: ({ id, watching }) => {
			client.setQueryData<{ ids: number[] }>(["chatwoot", "supervision"], (cached) => {
				const ids = new Set(cached?.ids ?? []);
				if (watching) ids.add(id);
				else ids.delete(id);
				return { ids: [...ids] };
			});
			void client.invalidateQueries({ queryKey: ["chatwoot", "supervision"] });
			void client.invalidateQueries({ queryKey: ["chatwoot", "active-overview"] });
			if (!watching && id === supervisionId) closeObservation();
		},
	});
	const watched = new Set(watching.data?.ids ?? []);
	const request: ConversationSearch = {
		scope: displayedScope,
		status: displayedScope === "history" ? historyStatus : "open",
		page: activePage,
		...(inboxId ? { inboxId: Number(inboxId) } : {}),
		...(displayedScope === "history" && canSupervise && agentId ? { agentId: Number(agentId) } : {}),
		...(label ? { label } : {}),
		...(displayedScope === "history" && from ? { from } : {}),
		...(displayedScope === "history" && to ? { to } : {}),
		...(displayedScope === "history" && queryEmail ? { email: queryEmail } : {}),
		...(queryText ? { query: queryText } : {}),
	};
	const conversations = useQuery({
		queryKey: ["chatwoot", "conversations", request],
		queryFn: ({ signal }) => chatwootService.conversations(request, signal),
		enabled: connection.data?.configured === true && displayedScope !== "active" && (activeSection === "inbox" || activeSection === "archive"),
		staleTime: displayedScope === "queue" ? 2000 : 0,
		refetchInterval: displayedScope === "history" ? 60_000 : poll,
		retry: 1,
	});
	const conversationCounts = useQuery({
		queryKey: ["chatwoot", "conversation-counts", listScope === "queue" ? inboxId : "", user?.email],
		queryFn: () => chatwootService.conversationCounts(listScope === "queue" && inboxId ? Number(inboxId) : undefined),
		enabled: connection.data?.configured === true && ["inbox", "team", "activity"].includes(activeSection),
		staleTime: 5000,
		refetchInterval: poll,
		retry: 1,
	});
	const allLabels = useQuery({
		queryKey: ["chatwoot", "labels"],
		queryFn: chatwootService.labels,
		enabled: connection.data?.configured === true,
		staleTime: 120000,
	});
	const accepting = useMutation({
		mutationFn: async (value: boolean) => {
			const data = await chatwootService.presence(value);
			// The chat switch here and the "Chats" channel in "My work" are one setting.
			await workService.setStatus({ chats: value }).catch(() => undefined);
			return data;
		},
		onSuccess: (data) => {
			client.setQueryData(["chatwoot", "presence"], data);
			void notificationClient.invalidateQueries({ queryKey: ["work"] });
			void client.invalidateQueries({
				queryKey: ["chatwoot", "conversations"],
			});
			void client.invalidateQueries({ queryKey: ["chatwoot", "directory"] });
			void client.invalidateQueries({ queryKey: ["chatwoot", "team-status"] });
		},
	});
	const chatCapacity = useMutation({
		mutationFn: ({ agentId, maxActiveChats }: { agentId: number; maxActiveChats: number }) => chatwootService.setAgentCapacity(agentId, maxActiveChats),
		onSuccess: async ({ agentId, maxActiveChats }) => {
			const key = ["chatwoot", "directory"];
			await client.cancelQueries({ queryKey: key });
			client.setQueryData<Awaited<ReturnType<typeof chatwootService.inboxDirectory>>>(key, (current) =>
				current ? { ...current, agents: current.agents.map((agent) => agent.id === agentId ? { ...agent, max_active_chats: maxActiveChats } : agent) } : current,
			);
			void client.invalidateQueries({ queryKey: ["chatwoot", "conversations"] });
			void client.invalidateQueries({ queryKey: key });
		},
	});
	const takeConversation = useMutation({
		mutationFn: ({ id }: { id: number; add?: boolean; replaceId?: number; open?: boolean }) => chatwootService.take(id),
		onSuccess: (_result, { id, add, replaceId, open }) => { if (open || (activeSection === "inbox" && scope === "queue")) openTakenChat(id, { add, replaceId }); },
		onMutate: async ({ id }) => {
			await client.cancelQueries({ queryKey: ["chatwoot", "conversations"] });
			const queued = client.getQueriesData({ queryKey: ["chatwoot", "conversations"] })
				.filter(([key]) => (key[2] as ConversationSearch | undefined)?.scope === "queue");
			const counts = client.getQueriesData({ queryKey: ["chatwoot", "conversation-counts"] });
			for (const [key, cached] of queued) client.setQueryData(key, withoutConversation(cached, id));
			client.setQueriesData({ queryKey: ["chatwoot", "conversation-counts"] }, (cached) => {
				if (!cached || typeof cached !== "object") return cached;
				const value = cached as { queueCount?: number | null };
				return value.queueCount == null ? cached : { ...value, queueCount: Math.max(0, value.queueCount - 1) };
			});
			return { queued, counts };
		},
		onError: (_error, _id, context) => {
			for (const [key, cached] of context?.queued ?? []) client.setQueryData(key, cached);
			for (const [key, cached] of context?.counts ?? []) client.setQueryData(key, cached);
		},
		onSettled: (_result, _error, { id }) => {
			void client.invalidateQueries({ queryKey: ["chatwoot", "conversation", id] });
			void client.invalidateQueries({ queryKey: ["chatwoot", "conversations"] });
			void client.invalidateQueries({ queryKey: ["chatwoot", "conversation-counts"] });
			void client.invalidateQueries({ queryKey: ["chatwoot", "presence"] });
		},
	});
	const agents: ChatwootAgent[] = directory.data?.agents ?? [];
	const currentAgent = agents.find((agent) => agent.id === presence.data?.current.agentId);
	const currentAgentName = currentAgent?.available_name || currentAgent?.name || undefined;
	const inboxes = directory.data?.inboxes ?? [];
	const labels = listFrom<{ title?: string; name?: string; color?: string }>(
		allLabels.data,
	)
		.map((item) => item.title ?? item.name ?? "")
		.filter(Boolean);
	const rows = useMemo(
		() => rowsFrom(conversations.data),
		[conversations.data],
	);
	const bulkKey = JSON.stringify([activeSection, request, filters.search]);
	const canSelectChats = activeSection === "inbox" && displayedScope === "mine" && canWork;
	const selectedChats = canSelectChats && bulkSelection?.key === bulkKey ? bulkSelection.ids : undefined;
	const updateSelectedChats = (ids: number[]) => setBulkSelection((current) =>
		current?.key === bulkKey ? { key: bulkKey, ids: new Set(ids) } : current,
	);
	const placeConversation = (id: number, options: { title?: string; add?: boolean; replaceId?: number } = {}) => {
		dispatchChatWindow({ type: "open", id, ...options });
		setAddingChat(false);
		if (window.matchMedia("(width < 768px)").matches) setQueueOpen(false);
	};
	const closeConversation = (id: number) => {
		dispatchChatWindow({ type: "close", id });
		if (chatWindows.panes.length === 1) {
			setAddingChat(false);
			if (window.matchMedia("(width < 768px)").matches) setQueueOpen(true);
		}
	};
	const openArchive = (id: number) => {
		setArchiveId(id);
		if (window.matchMedia("(width < 768px)").matches) setQueueOpen(false);
	};
	const closeArchive = () => {
		setArchiveId(null);
		setQueueOpen(true);
	};
	const openPreview = (id: number, rememberTrigger = true) => {
		if (rememberTrigger) observationTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		setPreviewing(true);
		setSupervisionId(id);
	};
	const startObservation = (id: number) => {
		observationTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		setPreviewing(false);
		setSupervisionId(id);
		if (!watched.has(id) && !changeWatch.isPending) changeWatch.mutate({ id, enabled: true });
	};
	const closeObservation = () => {
		setSupervisionId(null);
		const trigger = observationTrigger.current;
		observationTrigger.current = null;
		if (trigger) window.requestAnimationFrame(() => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); });
	};
	const reload = () => {
		void client.invalidateQueries({ queryKey: ["chatwoot", "conversations"] });
		void client.invalidateQueries({ queryKey: ["chatwoot", "active-overview"] });
		void client.invalidateQueries({ queryKey: ["chatwoot", "conversation-counts"] });
		void client.invalidateQueries({ queryKey: ["chatwoot", "presence"] });
	};
	const resolveConversation = useMutation({
		mutationFn: (id: number) => chatwootService.setStatus(id, "resolved"),
		onSuccess: (_, id) => {
			updateConversationStatus(client, id, "resolved");
			reload();
		},
	});
	const openEmptyPane = () => {
		setQueueOpen(true);
	};
	const selectSection = (section: WorkspaceSection) => {
		setActiveSection(section);
		setProfileOpen(false);
		if (section === activeSection) {
			if (section === "archive" || (section === "inbox" && scope !== "active")) setQueueOpen(true);
			return;
		}
		setBulkSelection(null);
		setAddingChat(false);
		if (section === "inbox") setScope("mine");
		if (section === "archive") setScope("history");
		if (section === "inbox" && activeSection === "archive" && chatWindows.panes.length > 0 && window.matchMedia("(width < 768px)").matches) {
			setQueueOpen(false);
		} else if (section === "inbox" || section === "archive") {
			setQueueOpen(true);
		}
		setActivePage(1);
	};
	const selectScope = (next: Scope) => {
		if (next !== "active") setQueueOpen(true);
		if (next === scope) return;
		setBulkSelection(null);
		setScope(next);
		if (next === "active") setAddingChat(false);
		setActivePage(1);
	};
	const resizeList = (width: number) => {
		const next = Math.min(520, Math.max(260, width));
		setListWidth(next);
		try { localStorage.setItem("supportos:chatwoot:list-width", String(next)); } catch { /* preference remains in session */ }
	};
	const openTakenChat = (id: number, placement: { add?: boolean; replaceId?: number }) => {
		setScope("mine");
		setActivePage(1);
		placeConversation(id, placement);
	};
	const openWorkingChat = (id: number, title?: string) => {
		selectSection("inbox");
		placeConversation(id, { title });
	};
	const openAdjacentChat = (step: 1 | -1) => {
		const activeId = archiving ? archiveId : chatWindows.activeId;
		const nextId = adjacentChatId(rows.map(({ id }) => id), activeId, step);
		const next = rows.find(({ id }) => id === nextId);
		if (!next) return false;
		if (archiving) openArchive(next.id);
		else placeConversation(next.id, { title: next.meta?.sender?.name || next.meta?.sender?.email });
		return true;
	};
	const takeOldestQueued = async () => {
		if (!canWork || takeConversation.isPending) return;
		const queueRequest: ConversationSearch = { scope: "queue", status: "open", page: 1, ...(inboxId ? { inboxId: Number(inboxId) } : {}) };
		const queued = rowsFrom(await client.fetchQuery({
			queryKey: ["chatwoot", "conversations", queueRequest],
			queryFn: ({ signal }) => chatwootService.conversations(queueRequest, signal),
			staleTime: 2000,
		}));
		const waited = (chat: ChatwootConversation) => timestampMs(conversationWaitingSince(chat) ?? chat.created_at ?? Number.MAX_SAFE_INTEGER);
		const oldest = queued.reduce<ChatwootConversation | undefined>((best, chat) => !best || waited(chat) < waited(best) ? chat : best, undefined);
		if (oldest) takeConversation.mutate({ id: oldest.id, open: true });
		else selectScope("queue");
	};
	const onInboxHotkey = useEffectEvent((event: globalThis.KeyboardEvent) => {
		if (activeSection !== "inbox" && activeSection !== "archive") return;
		if (dialogOpen()) return;
		const action = inboxHotkey(event);
		if (action === "next-chat" || action === "previous-chat") {
			event.preventDefault();
			openAdjacentChat(action === "next-chat" ? 1 : -1);
		} else if (action === "take-oldest" && activeSection === "inbox") {
			event.preventDefault();
			void takeOldestQueued().catch(() => selectScope("queue"));
		}
	});
	useEffect(() => {
		const listener = (event: globalThis.KeyboardEvent) => onInboxHotkey(event);
		window.addEventListener("keydown", listener);
		return () => window.removeEventListener("keydown", listener);
	}, []);
	const openAlertChat = useEffectEvent((id: number) => {
		selectSection("inbox");
		openTakenChat(id, {});
	});
	useEffect(() => {
		const chatId = destination && "chatId" in destination ? destination.chatId : ticketChatId;
		if (!Number.isSafeInteger(chatId) || chatId <= 0) return;
		// A ready answer (e.g. the result of a solved ticket) goes into an empty reply.
		const draft = destination && "chatId" in destination ? destination.draft : undefined;
		if (draft)
			setDrafts((current) => {
				const existing = current.get(chatId);
				if (existing?.reply.text.trim()) return current;
				const next = new Map(current);
				next.set(chatId, { ...(existing ?? emptyOperatorDraft), mode: "reply", reply: { text: draft, files: [] } });
				return next;
			});
		openAlertChat(chatId);
		void navigate({ to: "/inbox", replace: true, search: {}, state: (previous) => ({ ...previous, workspaceSearch: undefined }) });
	}, [destination, navigate, ticketChatId]);
	const prefetchQueue = () => {
		if (scope === "queue" || activeSection !== "inbox") return;
		const queueFilters = listFilters.queue;
		const project = queueFilters.inboxId;
		const queueRequest: ConversationSearch = {
			scope: "queue",
			status: "open",
			page: 1,
			...(project ? { inboxId: Number(project) } : {}),
			...(queueFilters.label ? { label: queueFilters.label } : {}),
			...(queueFilters.search.trim() ? { query: queueFilters.search.trim() } : {}),
		};
		void client.prefetchQuery({
			queryKey: ["chatwoot", "conversations", queueRequest],
			queryFn: () => chatwootService.conversations(queueRequest),
			staleTime: 8000,
		});
	};
	if (connection.isLoading)
		return (
			<ScreenSpinner label={t("Подключаемся к Chatwoot…")} cover={false} />
		);
	if (!connection.data?.configured || connection.isError)
		return (
			<SetupCard
				error={
					connection.error instanceof Error
						? connection.error.message
						: undefined
				}
				onRetry={() => void connection.refetch()}
			/>
		);
	return (
		<div className="supportos-inbox flex h-full min-h-0 w-full text-foreground">
			<InboxRail
				activeSection={activeSection}
				collapsed={railCollapsed}
				onToggleCollapsed={() => setRailCollapsed((value) => !value)}
				userEmail={user?.email ?? ""}
				accessRole={capabilities?.role}
				accepting={presence.data?.current.accepting === true}
				acceptingPending={accepting.isPending || presence.isLoading || !presence.data}
				handoffPending={presence.data?.current.handoffPending === true}
				profileOpen={profileOpen}
				hasVipProfiles={Boolean(vipProfiles.data?.profiles.length || vipProfiles.data?.teams?.length)}
				profileAgent={agents.find((agent) => agent.id === presence.data?.current.agentId)}
				onEditProfile={editAgentProfile}
				onAccept={() => accepting.mutate(!presence.data?.current.accepting)}
				onSelect={selectSection}
				canSupervise={canSupervise}
				onToggleProfile={() => setProfileOpen(!profileOpen)}
				canOpenChatSettings={canOpenChatSettings}
				canBrowseContacts={canManageAllChats}
				workOpen={workOpen}
				onToggleWork={toggleWork}
				workCount={<QueryClientProvider client={notificationClient}><Suspense fallback={null}><WorkCount /></Suspense></QueryClientProvider>}
			/>
			<div className="flex min-h-0 min-w-0 flex-1 flex-col">
			<ErrorToast message={(presence.isError || accepting.isError) ? presence.error instanceof Error ? presence.error.message : accepting.error instanceof Error ? accepting.error.message : t("Не удалось проверить статус агента") : undefined} />
			<div className="flex min-h-0 flex-1 flex-col">
				{activeSection === "inbox" && <nav className="chat-scope-bar" aria-label={t("Списки диалогов")}>
					<div className="chat-scope-tabs">
						{([{ id: "mine", title: t("Мои"), icon: MessageSquareText, count: conversationCounts.data?.mineCount },
							{ id: "queue", title: t("Очередь"), icon: Inbox, count: conversationCounts.data?.queueCount },
							...(canSupervise ? [{ id: "active" as const, title: t("Активные"), icon: Activity, count: conversationCounts.data?.activeCount }] : [])] as const).map(({ id, title, icon: Icon, count }) => (
							<button key={id} type="button" aria-pressed={scope === id} data-scope={id} onClick={() => selectScope(id)}
								onPointerEnter={id === "queue" ? prefetchQueue : undefined} onFocus={id === "queue" ? prefetchQueue : undefined} className="chat-scope-tab">
								<Icon size={15} className="chat-scope-icon" aria-hidden="true" />
								{title}<span className="chat-scope-count">{conversationCounts.isLoading ? "…" : count ?? "—"}</span>
							</button>
						))}
					</div>
					<ChatTeamIndicator team={teamStatus.data} active={conversationCounts.data?.activeCount} onOpen={() => selectSection("team")} />
					<span className="chat-connection" data-live={realtimeConnected} role="status" title={realtimeConnected ? t("Обновляется онлайн") : t("Автообновление")}>
						<i aria-hidden="true" />
						<span>{realtimeConnected ? t("Обновляется онлайн") : t("Автообновление")}</span>
					</span>
				</nav>}
				{(activeSection === "activity" || activeSection === "team") && <div className="chat-scope-bar">
					<ChatTeamIndicator team={teamStatus.data} active={conversationCounts.data?.activeCount} onOpen={() => selectSection("team")} />
				</div>}
				<div className="flex min-h-0 flex-1">
				{activeSection === "activity" ? (
					<ChatActivityPage team={teamStatus.data} />
				) : activeSection === "supervisor" ? (
					<ChatOperationsPage agents={agents} inboxes={inboxes} canEdit={canManageChatCapacity}
						onOpen={(id) => { selectSection("inbox"); setScope("active"); startObservation(id); }} />
				) : activeSection === "settings" && canOpenChatSettings ? (
					<ChatSettingsWorkspace
						onSources={canManageSites ? () => setSitesOpen(true) : undefined}
						onDirectory={canManageSites ? () => setDirectorySettingsOpen(true) : undefined}
						onFields={canManageSites ? () => setAttributesOpen(true) : undefined}
						onWebhooks={canManageWebhookSettings ? () => setWebhookSettingsOpen(true) : undefined}
					/>
				) : activeSection === "contacts" && canManageAllChats ? (
					<ChatContactsWorkspace inboxes={inboxes} onConversation={(id, title) => { selectSection("inbox"); placeConversation(id, { title }); }} />
				) : activeSection === "team" ? (
					<TeamWorkspace
						agents={agents}
						inboxes={inboxes}
						teams={directory.data?.teams ?? []}
						presence={directory.data?.presence ?? []}
						currentAgentId={presence.data?.current.agentId}
						canManageChatCapacity={canManageChatCapacity}
						canInvite={canManageSites}
						onManageTeams={canManageSites ? () => setDirectorySettingsOpen(true) : undefined}
						onEditProfile={editAgentProfile}
						onSetCapacity={async (agentId, maxActiveChats) => { await chatCapacity.mutateAsync({ agentId, maxActiveChats }); }}
						loading={directory.isLoading}
						error={directory.error?.message}
						onRetry={() => void directory.refetch()}
					/>
				) : <>
				{queueOpen && scope !== "active" && (
					<aside aria-label={displayedScope === "history" ? t("Архив диалогов") : t("Список диалогов")} style={{ "--chat-list-width": `${listWidth}px` } as CSSProperties} className="chat-list flex w-full min-w-0 shrink-0 flex-col border-r border-border md:w-[var(--chat-list-width)] md:min-w-[260px] md:max-w-[min(520px,45%)]">
						{(archiving ? archiveId !== null : chatWindows.panes.length > 0) && <button type="button" className="chat-window-list-back md:hidden" onClick={() => { setAddingChat(false); setQueueOpen(false); }}>
							<PanelLeftClose size={14} /> {archiving ? t("К открытому диалогу") : t("К открытым чатам")}
						</button>}
						<div className="chat-list-heading">
							<div className="chat-list-heading-icon" aria-hidden="true">
								{listScope === "history" ? <Archive size={17} /> : listScope === "queue" ? <Inbox size={17} /> : <MessagesSquare size={17} />}
							</div>
							<h2>{listScope === "mine" ? t("Мои диалоги") : listScope === "queue" ? t("Ожидают назначения") : t("Архив диалогов")}</h2>
							{conversations.isSuccess && <span title={t("На этой странице")} className="chat-scope-count">{rows.length}</span>}
						</div>
						<ConversationListToolbar key={listScope} userId={user?.id} scope={listScope} filters={filters} update={updateListFilters}
							project={inboxId}
							inboxes={inboxes} agents={agents} labels={labels} canFilterByAgent={canSupervise}
							historyStatus={historyStatus} onHistoryStatus={(value) => { setHistoryStatus(value); setActivePage(1); }}
						/>
						{archiving && conversations.data?.searchTruncated && <p role="status" className="border-b border-border px-3 py-2 text-xs text-muted">
							{t("Показана часть совпадений. Уточните текст поиска или укажите полный email либо номер диалога.")}
						</p>}
						{addingChat && <div className="chat-window-choose">
							<p role="status">{t("Выберите чат для нового окна")} <span className="whitespace-nowrap">({chatWindows.panes.length + 1} {t("из")} {MAX_CHAT_WINDOWS})</span></p>
							<button type="button" className="shrink-0 rounded-md px-2 py-1.5 text-xs hover:bg-surface-elevated" onClick={() => setAddingChat(false)}>{t("Отмена")}</button>
						</div>}
						{selectedChats && !addingChat ? <ChatBulkActions key={bulkKey} available={rows.map((row) => row.id)} selected={selectedChats}
							agents={agents} onSelect={updateSelectedChats} onClose={() => setBulkSelection(null)} onChanged={reload} onBusy={setBulkBusy} />
							: canSelectChats && rows.length > 1 && !addingChat && (
								<button type="button" disabled={bulkBusy} onClick={() => setBulkSelection({ key: bulkKey, ids: new Set() })} className="chat-batch-trigger">
									<ListChecks size={14} aria-hidden="true" /> {t("Выбрать несколько")}
								</button>
							)}
						<ErrorToast message={takeConversation.isError ? takeConversation.error instanceof Error ? takeConversation.error.message : t("Не удалось взять чат") : undefined} />
						<div className="chat-list-results supportos-scroll min-h-0 flex-1 overflow-y-auto">
							{conversations.isLoading ? (
								<LoadingState message={t("Загружаем диалоги")} />
							) : conversations.isError && rows.length === 0 ? (
								<div role="alert" className="space-y-3 p-5 text-center text-sm chat-text-danger">
									<p>
									{conversations.error instanceof Error
										? conversations.error.message
										: t("Не удалось загрузить диалоги")}
									</p>
									<button type="button" onClick={() => void conversations.refetch()} className="rounded-lg border border-border px-3 py-1.5 text-xs text-foreground hover:bg-surface-elevated">{t("Повторить")}</button>
								</div>
							) : rows.length === 0 ? (
								<div className="chat-list-empty">
									<Inbox size={22} aria-hidden="true" className="chat-empty-icon" />
									<p className="text-sm font-medium">{search.trim() || countConversationFilters(filters) ? t("Диалогов не найдено") : listScope === "queue" ? t("Очередь пуста") : listScope === "history" ? (historyStatus === "snoozed" ? t("Нет отложенных диалогов") : t("Нет завершённых диалогов")) : t("У вас нет открытых диалогов")}</p>
									{(search.trim() || countConversationFilters(filters) > 0) && <button type="button" onClick={() => updateListFilters(emptyConversationFilters)} className="rounded-md px-2 py-1.5 text-xs text-accent hover:bg-surface-elevated">{t("Очистить поиск и фильтры")}</button>}
									{listScope === "mine" && !search.trim() && countConversationFilters(filters) === 0 && <button type="button" onClick={() => selectScope("queue")} className="rounded-md px-2 py-1.5 text-xs text-accent hover:bg-surface-elevated">{t("Посмотреть очередь")}</button>}
								</div>
							) : (
								rows.map((item) => (
									<ConversationRow
										key={item.id}
										conversation={item}
										project={inboxes.find((project) => project.id === item.inbox_id)}
										active={archiving ? archiveId === item.id : chatWindows.activeId === item.id}
										opened={archiving ? archiveId === item.id : chatWindows.panes.some((pane) => pane.id === item.id)}
										archived={archiving}
										checked={selectedChats?.has(item.id)}
										onCheck={selectedChats && !addingChat ? (checked) => updateSelectedChats(checked ? [...selectedChats, item.id] : [...selectedChats].filter((id) => id !== item.id)) : undefined}
										checkBusy={bulkBusy}
										onClick={() => {
											if (archiving) openArchive(item.id);
											else placeConversation(item.id, { add: addingChat, title: item.meta?.sender?.name || item.meta?.sender?.email });
										}}
										onTake={
											displayedScope === "queue"
												? () => takeConversation.mutate({ id: item.id, add: addingChat, replaceId: chatWindows.activeId ?? undefined })
												: undefined
										}
										taking={takeConversation.isPending && takeConversation.variables?.id === item.id}
										takeDisabled={takeConversation.isPending}
									/>
								))
							)}
						</div>
						{(activePage > 1 || conversations.data?.hasMore === true) && (
							<footer className="shrink-0 border-t border-border px-3 py-2">
								<Pagination
									label={t("Страницы диалогов")}
									page={activePage}
									hasMore={conversations.data?.hasMore === true}
									busy={conversations.isFetching}
									onPageChange={setActivePage}
								/>
							</footer>
						)}
					</aside>
				)}
				{queueOpen && scope !== "active" && <div className="chat-pane-divider hidden md:block"><ResizeHandle label={t("Изменить ширину списка")} value={listWidth} min={260} max={520} onResize={resizeList} /></div>}
				<main className={`relative min-h-0 min-w-0 flex-1 flex-col ${queueOpen && scope !== "active" ? "hidden md:flex" : "flex"}`}>
					{archiving ? (
						<ConversationPane key={archiveId} id={archiveId} readOnly
							listControl={archiveId !== null ? <button type="button" className="chat-window-control md:hidden" title={t("К списку архива")} aria-label={t("К списку архива")} onClick={openEmptyPane}><ArrowLeft size={16} /></button> : undefined}
							canManageAllChats={canManageAllChats}
							realtimeConnected={realtimeConnected} coachingRealtimeConnected={coachingRealtimeConnected}
							agents={agents} teams={directory.data?.teams ?? []} inboxes={inboxes} labels={labels}
							binds={[]} language={language} onLanguage={setLanguage}
							onOpenRelated={openArchive} onOpenWorking={openWorkingChat}
							onClose={closeArchive} onChanged={reload} onChoose={openEmptyPane}
						/>
					) : scope === "active" && canSupervise ? (
						<div className="chat-observation-layout relative flex min-h-0 min-w-0 flex-1" data-observation-open={supervisionId !== null}>
							<ActiveChatsTable userId={user?.id} agents={agents} inboxes={inboxes} teams={directory.data?.teams ?? []}
								labels={labels} realtime={realtimeConnected} selectedId={supervisionId} watched={watched}
								counts={conversationCounts.data}
								onRefreshCounts={() => { void conversationCounts.refetch(); void watching.refetch(); }}
								watchingError={(changeWatch.error ?? watching.error)?.message}
								changingId={changeWatch.isPending ? changeWatch.variables?.id : undefined}
								onOpen={startObservation}
								onPreview={openPreview}
								onStop={(id) => changeWatch.mutate({ id, enabled: false })}
								onResolve={canManageAllChats ? resolveConversation.mutate : undefined}
								resolvingId={resolveConversation.isPending ? resolveConversation.variables : undefined}
								resolveError={resolveConversation.variables !== supervisionId ? resolveConversation.error?.message : undefined}
							/>
							{supervisionId !== null && (
								<aside aria-label={previewing ? t("Просмотр диалога") : t("Наблюдение за диалогом")} className="chat-observation-panel absolute inset-0 z-30 flex min-h-0 min-w-0 flex-col border-l border-border bg-surface shadow-xl xl:static xl:w-[45%] xl:min-w-[460px] xl:shrink-0 xl:shadow-none">
									<ObservationHeader key={`${supervisionId}-${previewing}`} preview={previewing} watching={!previewing && watched.has(supervisionId)} watchPending={changeWatch.isPending}
										onStop={() => changeWatch.mutate({ id: supervisionId, enabled: false })}
										onClose={closeObservation} />
									<ErrorToast message={changeWatch.isError && changeWatch.variables?.id === supervisionId ? changeWatch.error.message : undefined} />
									<ConversationPane key={supervisionId} id={supervisionId}
										supervising={!previewing} readOnly={previewing} docked
										resolveObserved={canManageAllChats ? {
											resolve: () => resolveConversation.mutate(supervisionId),
											pending: resolveConversation.isPending,
											error: resolveConversation.variables === supervisionId ? resolveConversation.error : null,
										} : undefined}
										coachingDraft={supervisionDrafts.current.get(supervisionId)}
										onCoachingDraft={rememberCoachingDraft}
										onOpenRelated={(id) => openPreview(id, false)} realtimeConnected={realtimeConnected}
										coachingRealtimeConnected={coachingRealtimeConnected}
										agents={agents} teams={directory.data?.teams ?? []} inboxes={inboxes} labels={labels}
										binds={[]} language={language} onLanguage={setLanguage}
										onClose={closeObservation} onChanged={reload} onChoose={openEmptyPane}
									/>
								</aside>
							)}
						</div>
					) : (
					<ConversationWindows state={chatWindows} listOpen={queueOpen} choosing={addingChat}
						onToggleList={() => { if (queueOpen) setAddingChat(false); setQueueOpen(!queueOpen); }}
						onAdd={() => { if (!bulkBusy) setBulkSelection(null); setAddingChat(!addingChat); setQueueOpen(true); }}
						onFocus={(id) => dispatchChatWindow({ type: "focus", id })}
						renderPane={(id, { visible, tiled, canExpand, expanded, listControl, addControl }) => <ConversationPane
							id={id}
							listControl={listControl}
							addControl={addControl}
							visible={visible}
							selected={id !== null && id === chatWindows.activeId}
							tiled={tiled}
							expanded={expanded}
							onExpand={canExpand && id !== null ? () => dispatchChatWindow({ type: "expand", id }) : undefined}
							operatorDraft={id == null ? undefined : drafts.get(id)}
							onOperatorDraft={updateOperatorDraft}
							editorHeight={editorHeight}
							onEditorResize={resizeEditor}
							onTitle={rememberTitle}
							onOpenRelated={(relatedId) => placeConversation(relatedId, { replaceId: id ?? undefined })}
							realtimeConnected={realtimeConnected}
							coachingRealtimeConnected={coachingRealtimeConnected}
							canTranslate={canTranslate}
							canManageAllChats={canManageAllChats}
							nativeAutoTranslate={connection.data?.nativeAutoTranslate === true}
							agents={agents}
							teams={directory.data?.teams ?? []}
							inboxes={inboxes}
							labels={labels}
							binds={composerBinds}
							language={language}
							onLanguage={setLanguage}
							onClose={() => { if (id !== null) closeConversation(id); }}
							onTake={displayedScope === "queue" ? (id) => takeConversation.mutate({ id, replaceId: id }) : undefined}
							takeDisabled={takeConversation.isPending}
							onChanged={reload}
							onChoose={openEmptyPane}
							onEditVipProfiles={editAgentProfile}
							pauseVipPrompt={agentProfileOpen}
							agentName={currentAgentName}
							onNextChat={() => { openAdjacentChat(1); }}
						/>}
					/>
					)}
				</main>
				</>}
			</div>
			</div>
			</div>
			{sitesOpen && canManageSites && (
				<WebsiteDomainsDialog onClose={() => setSitesOpen(false)} canDelete={capabilities?.deleteProjects === true} />
			)}
			{webhookSettingsOpen && canManageWebhookSettings && (
				<ChatwootWebhookSettingsDialog onClose={() => setWebhookSettingsOpen(false)} />
			)}
			{attributesOpen && canManageSites && (
				<CustomAttributesDialog onClose={() => setAttributesOpen(false)} />
			)}
			{directorySettingsOpen && canManageSites && <ChatDirectorySettingsDialog agents={agents} nativeProfiles={connection.data?.nativeOperatorProfiles} onClose={() => setDirectorySettingsOpen(false)} />}
			{workOpen && (
				<aside className="chat-work-panel supportos-scroll" aria-label={t("Моя работа")}>
					<QueryClientProvider client={notificationClient}>
						<Suspense fallback={null}>
							<WorkQueue panel onClose={toggleWork} />
						</Suspense>
					</QueryClientProvider>
				</aside>
			)}
			<IncomingVipChat
				notificationClient={notificationClient}
				vip={vipProfiles.data}
				paused={activeSection !== "inbox" || scope === "active" || profileOpen || agentProfileOpen || bulkBusy}
				openChats={chatWindows.panes}
				onOpen={(chat) => openTakenChat(chat.id, { add: chatWindows.panes.length < MAX_CHAT_WINDOWS })}
				onEditProfiles={editAgentProfile}
			/>
			{agentProfileOpen && <AgentProfileDialog onClose={() => setAgentProfileOpen(false)} profileUrl={connection.data?.profileUrl} />}
		</div>
	);
}

function ResizeHandle({ label, value, min, max, onResize, fromEnd = false, horizontal = false, controls, onReset }: {
	label: string;
	value: number;
	min: number;
	max: number;
	onResize: (coordinate: number) => void;
	fromEnd?: boolean;
	horizontal?: boolean;
	controls?: string;
	onReset?: () => void;
}) {
	const drag = useRef<{ origin: number; value: number } | null>(null);
	const resizeTo = (next: number) => onResize(Math.min(max, Math.max(min, next)));
	const decreaseKey = horizontal ? "ArrowUp" : "ArrowLeft";
	const increaseKey = horizontal ? "ArrowDown" : "ArrowRight";
	return (
		<hr
			aria-label={label}
			aria-controls={controls}
			aria-orientation={horizontal ? "horizontal" : "vertical"}
			aria-valuemin={min}
			aria-valuemax={max}
			aria-valuenow={Math.round(value)}
			tabIndex={0}
			title={horizontal ? t("Перетащите вверх или вниз. Двойной щелчок возвращает автоматическую высоту.") : undefined}
			onKeyDown={(event) => {
				if (event.key === "Enter" && onReset) {
					event.preventDefault();
					onReset();
					return;
				}
				if (![decreaseKey, increaseKey, "Home", "End"].includes(event.key)) return;
				event.preventDefault();
				if (event.key === "Home" || event.key === "End") {
					resizeTo(event.key === "Home" ? min : max);
					return;
				}
				resizeTo(value + (event.key === decreaseKey ? -16 : 16) * (fromEnd ? -1 : 1));
			}}
			onPointerDown={(event) => {
				if (event.button !== 0) return;
				if (horizontal) event.preventDefault();
				drag.current = { origin: horizontal ? event.clientY : event.clientX, value };
				event.currentTarget.setPointerCapture(event.pointerId);
			}}
			onPointerMove={(event) => {
				if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
				const offset = (horizontal ? event.clientY : event.clientX) - drag.current.origin;
				resizeTo(drag.current.value + offset * (fromEnd ? -1 : 1));
			}}
			onLostPointerCapture={() => { drag.current = null; }}
			onDoubleClick={onReset}
			className={horizontal ? "chat-editor-resize" : "chat-pane-resize"}
		/>
	);
}

function InboxRail({ activeSection, collapsed, onToggleCollapsed, userEmail, accessRole, accepting, acceptingPending, handoffPending, profileOpen, hasVipProfiles, profileAgent, onEditProfile, onAccept, onSelect, canSupervise, onToggleProfile, canOpenChatSettings, canBrowseContacts, workOpen, onToggleWork, workCount }: {
	activeSection: WorkspaceSection;
	collapsed: boolean;
	onToggleCollapsed: () => void;
	userEmail: string;
	accessRole?: "support" | "shift" | "qc" | "admin" | "creator";
	accepting: boolean;
	acceptingPending: boolean;
	handoffPending: boolean;
	profileOpen: boolean;
	hasVipProfiles: boolean;
	profileAgent?: ChatwootAgent;
	onEditProfile: () => void;
	onAccept: () => void;
	onSelect: (section: WorkspaceSection) => void;
	canSupervise: boolean;
	onToggleProfile: () => void;
	canOpenChatSettings: boolean;
	canBrowseContacts: boolean;
	workOpen: boolean;
	onToggleWork: () => void;
	/** Letters and tickets waiting for an answer. */
	workCount: ReactNode;
}) {
	const profile = useChatPopover<HTMLElement>(profileOpen, onToggleProfile);
	const items: Array<{ id: WorkspaceSection; label: string; icon: typeof MessagesSquare }> = [
		{ id: "inbox", label: t("Диалоги"), icon: MessagesSquare },
		{ id: "activity", label: t("Активность"), icon: Activity },
		{ id: "team", label: t("Команда"), icon: UsersRound },
		{ id: "archive", label: t("Архив"), icon: Archive },
	];
	if (canBrowseContacts) items.push({ id: "contacts", label: t("Контакты"), icon: ContactRound });
	if (canSupervise) items.push({ id: "supervisor", label: t("Руководитель"), icon: Headphones });
	if (canOpenChatSettings) items.push({ id: "settings", label: t("Настройки чатов"), icon: Settings2 });
	return (
		<aside ref={profile} data-compact={collapsed} className="chat-rail relative z-40 flex shrink-0 flex-col items-center border-r border-border py-2 transition-[width] duration-200 md:py-3">
			<nav aria-label={t("Рабочие разделы чатов")} className="flex w-full flex-col gap-1 px-1.5 md:px-2">
				{items.map(({ id, label, icon: Icon }) => (
					<button key={id} type="button" title={label} aria-label={label} aria-current={activeSection === id ? "page" : undefined} onClick={() => { if (profileOpen) onToggleProfile(); onSelect(id); }} className={`flex h-10 w-full items-center gap-2.5 rounded-lg text-left text-xs font-medium text-muted transition hover:bg-surface-elevated hover:text-foreground ${collapsed ? "justify-center" : "px-2.5"}`}>
						<Icon size={16} className="shrink-0" />
						{!collapsed && <span className="chat-rail-caption truncate">{label}</span>}
					</button>
				))}
			</nav>
			<div className="mt-auto w-full">
			<div className="w-full px-1.5 pb-1 md:px-2">
				<button type="button" title={t("Моя работа: письма, тикеты, статус и смена")} aria-label={t("Моя работа")} aria-pressed={workOpen} onClick={onToggleWork} className={`flex h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-xs transition ${workOpen ? "bg-accent/15 text-foreground" : "text-muted hover:bg-surface-elevated hover:text-foreground"} ${collapsed ? "justify-center" : ""}`}>
					<span className="relative shrink-0"><ListTodo size={16} />{collapsed && workCount}</span>
					{!collapsed && <span className="chat-rail-caption min-w-0 flex-1 truncate text-left">{t("Моя работа")}</span>}
					{!collapsed && workCount}
				</button>
			</div>
			<button type="button" aria-label={collapsed ? t("Развернуть меню") : t("Свернуть меню")} title={collapsed ? t("Развернуть меню") : t("Свернуть меню")} onClick={onToggleCollapsed} className="chat-rail-toggle mb-1 ml-auto mr-2 grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-elevated">
				{collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
			</button>
			<div className={`chat-rail-footer flex w-full items-center gap-2 border-t border-border px-2 pt-2 ${collapsed ? "justify-center" : ""}`}>
				<button type="button" title={t("Профиль агента")} aria-label={t("Профиль агента")} aria-expanded={profileOpen} onClick={onToggleProfile} className="relative grid size-9 shrink-0 place-items-center rounded-full border border-border bg-background text-xs font-semibold hover:border-accent/60">
					<ChatAvatar name={profileAgent?.available_name || profileAgent?.name || userEmail} src={profileAgent?.thumbnail} />
					<span className={`absolute bottom-0 right-0 size-2.5 rounded-full border-2 border-surface ${accepting ? "bg-emerald-400" : "bg-muted"}`} />
				</button>
				{!collapsed && <button type="button" onClick={onToggleProfile} className="chat-rail-copy min-w-0 flex-1 text-left"><span className="block truncate text-xs font-medium">{profileAgent?.available_name || profileAgent?.name || userEmail.split("@")[0] || t("Агент")}</span><span className="block truncate text-[11px] text-muted">{handoffPending ? t("Передача чатов…") : acceptingPending ? t("Загружаем статус…") : accepting ? t("Принимаю чаты") : t("Приём выключен")}</span></button>}
			</div>
			</div>
			{profileOpen && (
				<div className="chat-rail-profile supportos-scroll absolute bottom-2 left-[calc(100%+8px)] z-50 w-64 overflow-y-auto rounded-xl border border-border bg-surface p-2 shadow-xl">
					<div className="border-b border-border px-3 py-2.5">
						<div className="text-xs font-semibold">{t("Настройки агента")}</div>
						<div className="mt-1 truncate text-[11px] text-muted">{userEmail || t("Аккаунт SupportOS")}</div>
						{accessRole && <div className="mt-1 text-[11px] font-medium text-accent">{t("Роль SupportOS ·")} {({ support: "Support", shift: "Shift", qc: "QC", admin: "Admin", creator: "Creator" })[accessRole]}</div>}
					</div>
					<button type="button" role="switch" aria-label={t("Приём чатов")} aria-checked={accepting} disabled={acceptingPending || handoffPending} onClick={onAccept} className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-3 text-left hover:bg-surface-elevated disabled:opacity-50">
						<span><span className="block text-xs font-medium">{t("Приём чатов")}</span><span className="mt-0.5 block text-[11px] text-muted">{handoffPending ? t("Передаём активные чаты после обрыва связи") : accepting ? t("Вы в очереди распределения") : t("Новые диалоги не назначаются")}</span></span>
						<span className={`h-5 w-9 rounded-full p-0.5 transition ${accepting ? "bg-emerald-500" : "bg-surface-elevated"}`}><span className={`block size-4 rounded-full bg-white transition ${accepting ? "translate-x-4" : ""}`} /></span>
					</button>
					<button type="button" onClick={() => window.dispatchEvent(new Event(openNotificationCenterEvent))} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-3 text-left text-xs hover:bg-surface-elevated">
						<Bell size={15} aria-hidden="true" /> {t("Уведомления")}
					</button>
					<button type="button" onClick={onEditProfile} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-3 text-left text-xs hover:bg-surface-elevated"><UserRound size={15} /> {hasVipProfiles ? t("VIP-профили") : t("Имя и фото в чате")}</button>
					<Link to="/settings" className="flex items-center gap-2.5 rounded-lg px-3 py-3 text-xs text-muted hover:bg-surface-elevated hover:text-foreground"><Settings2 size={15} /> {t("Личные настройки SupportOS")}</Link>
				</div>
			)}
		</aside>
	);
}

function ConversationRow({
	conversation,
	project,
	active,
	opened,
	archived,
	checked,
	onCheck,
	checkBusy,
	onClick,
	onTake,
	taking = false,
	takeDisabled = false,
}: {
	conversation: ChatwootConversation;
	project?: ChatwootInbox;
	active: boolean;
	opened: boolean;
	archived: boolean;
	checked?: boolean;
	onCheck?: (checked: boolean) => void;
	checkBusy: boolean;
	onClick: () => void;
	onTake?: () => void;
	taking?: boolean;
	takeDisabled?: boolean;
}) {
	const sender = conversation.meta?.sender;
	const last = conversation.last_non_activity_message;
	const name = sender?.name || sender?.email || t("Диалог #{id}", { id: conversation.id });
	const loginValue = sender?.custom_attributes?.player_login ?? sender?.custom_attributes?.login ?? conversation.custom_attributes?.player_login ?? conversation.custom_attributes?.login ?? sender?.identifier;
	const login = (typeof loginValue === "string" || typeof loginValue === "number") && String(loginValue).trim() !== name ? String(loginValue).trim() : "";
	const source = conversation.meta?.inbox?.name ?? project?.name ?? (conversation.inbox_id ? t("Источник #{inbox_id}", { inbox_id: conversation.inbox_id }) : t("Входящие"));
	const tags = tagsForProject(conversation.labels ?? [], projectTagScope(project, source));
	const receivedAt = conversation.created_at ?? last?.created_at;
	const timestamp = archived ? conversation.updated_at || last?.created_at || receivedAt : receivedAt ?? conversation.updated_at;
	const displayTime = timestamp ? timestampMs(timestamp) : 0;
	const waitingSince = archived ? undefined : conversationWaitingSince(conversation);
	return (
		<div data-active={active} data-opened={opened} data-checked={checked} className="chat-list-row">
			{onCheck && <input type="checkbox" checked={checked} disabled={checkBusy} aria-label={t("Выбрать диалог #{id}", { id: conversation.id })}
				className="chat-batch-check" onChange={(event) => onCheck(event.target.checked)} />}
			<button type="button" aria-pressed={active} onClick={onClick} className="chat-list-item">
				<span className="chat-avatar" data-tone={conversation.id % 4} aria-hidden="true">{initials(name)}</span>
				<span className="chat-list-main">
					<span className="chat-list-line">
						<span className="chat-list-project truncate" title={source}>{source}</span>
						{Number.isFinite(displayTime) && displayTime > 0 && <time className="chat-list-time" title={`${archived ? t("Обновлён") : t("Поступил")} ${new Date(displayTime).toLocaleString(localeTag())}`}>{archived ? archiveListDate.format(displayTime) : dateLabel(timestamp)}</time>}
					</span>
					<span className="chat-list-line">
						<span className="chat-list-player truncate" title={name}>{name}</span>
						{waitingSince ? <WaitingTime timestamp={waitingSince} firstReply={firstReplyPending(conversation, waitingSince)} className="chat-list-time chat-text-warning" /> : <span className="chat-list-number">#{conversation.id}</span>}
					</span>
					{login && <span className="chat-list-meta truncate" title={t("Логин игрока {login}", { login })}>{t("Логин ·")} {login}</span>}
					{archived && sender?.email && sender.email !== name && <span className="chat-list-meta truncate" title={sender.email}>{sender.email}</span>}
					{archived && <span className="chat-list-meta truncate">
						{conversationStatusLabels[conversation.status]}
						{conversation.meta?.assignee?.name ? ` · ${conversation.meta.assignee.name}` : ""}
					</span>}
					<span className="chat-list-preview truncate">{last?.content?.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ") || t("Новое обращение")}</span>
					{tags.length > 0 && <span className="chat-list-tags">
						{tags.slice(0, 2).map((tag) => <span className="chat-context-tag truncate" title={tag} key={tag}>{tag}</span>)}
						{tags.length > 2 && <span className="shrink-0 text-muted" title={tags.slice(2).join(", ")}>+{tags.length - 2}</span>}
					</span>}
				</span>
			</button>
			{onTake && <button type="button" onClick={onTake} disabled={takeDisabled} title={t("Взять в работу")}
				aria-label={t("Взять в работу диалог #{id}", { id: conversation.id })} className="chat-list-take">
				<ArrowDownToLine size={13} aria-hidden="true" /> {taking ? t("Берём…") : t("Взять")}
			</button>}
		</div>
	);

}

function ConversationPane({
	id,
	listControl,
	addControl,
	supervising = false,
	readOnly = false,
	resolveObserved,
	docked = false,
	visible = true,
	selected = false,
	tiled = false,
	expanded = false,
	onExpand,
	realtimeConnected,
	coachingRealtimeConnected,
	canTranslate = false,
	canManageAllChats = false,
	nativeAutoTranslate = false,
	agents,
	teams,
	operatorDraft = emptyOperatorDraft,
	onOperatorDraft,
	editorHeight = null,
	onEditorResize,
	coachingDraft,
	onCoachingDraft,
	onTitle,
	onOpenRelated,
	onOpenWorking,
	inboxes,
	labels,
	binds,
	language,
	onLanguage,
	onClose,
	onTake,
	takeDisabled = false,
	onChanged,
	onChoose,
	onEditVipProfiles,
	pauseVipPrompt = false,
	agentName,
	onNextChat,
}: {
	id: number | null;
	listControl?: ReactNode;
	addControl?: ReactNode;
	supervising?: boolean;
	readOnly?: boolean;
	resolveObserved?: { resolve: () => void; pending: boolean; error: Error | null };
	docked?: boolean;
	visible?: boolean;
	selected?: boolean;
	tiled?: boolean;
	expanded?: boolean;
	onExpand?: () => void;
	realtimeConnected: boolean;
	coachingRealtimeConnected: boolean;
	canTranslate?: boolean;
	canManageAllChats?: boolean;
	nativeAutoTranslate?: boolean;
	agents: ChatwootAgent[];
	teams: ChatwootTeam[];
	operatorDraft?: OperatorDraft;
	onOperatorDraft?: UpdateOperatorDraft;
	editorHeight?: number | null;
	onEditorResize?: (height: number | null) => void;
	coachingDraft?: CoachingDraft;
	onCoachingDraft?: (id: number, value: CoachingDraft) => void;
	onTitle?: (id: number, title: string) => void;
	onOpenRelated: (id: number) => void;
	onOpenWorking?: (id: number, title?: string) => void;
	inboxes: ChatwootInbox[];
	labels: string[];
	binds: Bind[];
	language: LanguageCode;
	onLanguage: (language: LanguageCode) => void;
	onClose: () => void;
	onTake?: (id: number) => void;
	takeDisabled?: boolean;
	onChanged: () => void;
	onChoose: () => void;
	onEditVipProfiles?: () => void;
	pauseVipPrompt?: boolean;
	/** The agent's own Chatwoot name, used in binds when the chat has no VIP profile. */
	agentName?: string;
	/** Opens the next chat in the list; used after Alt+R resolves this one. */
	onNextChat?: () => void;
}) {
	const client = useQueryClient();
	const poll = useChatPolling(realtimeConnected);
	const pollCoaching = useChatPolling(coachingRealtimeConnected);
	const [coachingText, setCoachingText] = useState(coachingDraft?.text ?? "");
	const [attachmentError, setAttachmentError] = useState("");
	const fileInput = useRef<HTMLInputElement>(null);
	const [draftCoachTo, setDraftCoachTo] = useState<CoachingRecipient | null>(coachingDraft?.coachTo ?? null);
	useEffect(() => {
		if (id != null) onCoachingDraft?.(id, { text: coachingText, coachTo: draftCoachTo ?? undefined });
	}, [id, coachingText, draftCoachTo, onCoachingDraft]);
	const [bindSearch, setBindSearch] = useState("");
	const [showBinds, setShowBinds] = useState(false);
	const [slash, setSlash] = useState<{ start: number; end: number; search: string } | null>(null);
	const [bindIndex, setBindIndex] = useState(0);
	const bindOptionsId = useId();
	const bindPickerOpen = showBinds || slash !== null;
	const closeBinds = () => { setShowBinds(false); setSlash(null); };
	const bindMenu = useChatPopover<HTMLDivElement>(visible && bindPickerOpen, closeBinds);
	const [contextTab, setContextTab] = useState<"player" | "actions" | null>("player");
	const [transferOpen, setTransferOpen] = useState(false);
	const [ticketOpen, setTicketOpen] = useState(false);
	// The message a ticket is started from; otherwise the player's last one is attached.
	const [ticketMessage, setTicketMessage] = useState<number>();
	const [dismissedIdentityChat, setDismissedIdentityChat] = useState<number>();
	const [tagPickerRequest, setTagPickerRequest] = useState(0);
	const [contextOverlay, setContextOverlay] = useState(true);
	const showCustomer = contextTab === "player";
	const [editorExpanded, setEditorExpanded] = useState(true);
	const editor = useRef<HTMLTextAreaElement>(null);
	const viewTitle = useRef<HTMLHeadingElement>(null);
	const editorId = useId();
	const [autoEditorHeight, setAutoEditorHeight] = useState(minEditorHeight);
	const [threadHeight, setThreadHeight] = useState(0);
	const thread = useRef<HTMLElement>(null);
	const customerClose = useRef<HTMLButtonElement>(null);
	const playerToggle = useRef<HTMLButtonElement>(null);
	const actionsToggle = useRef<HTMLButtonElement>(null);
	const [contextOpener, setContextOpener] = useState<"player" | "actions" | null>(null);
	const [customerWidth, setCustomerWidth] = useState(234);
	const [confirmBlock, setConfirmBlock] = useState(false);
	const [olderMessages, setOlderMessages] = useState<ChatwootMessage[]>([]);
	const [hasOlderMessages, setHasOlderMessages] = useState(true);
	const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
	const [olderMessagesError, setOlderMessagesError] = useState("");
	const [optimisticMessage, setOptimisticMessage] = useState<ChatwootMessage | null>(null);
	const messageViewport = useRef<HTMLDivElement>(null);
	const previousScrollHeight = useRef<number | null>(null);
	const olderMessagesRequest = useRef(false);
	const followMessages = useRef(true);
	const [privateOnly, setPrivateOnly] = useState(false);
	const [showLatest, setShowLatest] = useState(false);
	const currentConversationId = useRef(id);
	useLayoutEffect(() => {
		if (contextTab && contextOpener) {
			customerClose.current?.focus({ preventScroll: true });
			return;
		}
		if (contextOpener) (contextOpener === "player" ? playerToggle : actionsToggle).current?.focus({ preventScroll: true });
	}, [contextTab, contextOpener]);
	const closeCustomer = () => {
		setContextOpener(contextOpener ?? contextTab);
		setContextTab(null);
	};
	const toggleContext = (tab: "player" | "actions") => {
		setContextOpener(tab);
		closeBinds();
		setTagPickerRequest(0);
		setContextTab(contextVisible && contextTab === tab ? null : tab);
	};
	const query = useQuery({
		queryKey: ["chatwoot", "conversation", id],
		queryFn: () => chatwootService.conversation(id as number),
		enabled: visible && id != null,
		refetchInterval: poll,
	});
	const conversation = query.data as ChatwootConversation | undefined;
	const canRead = conversation?.access?.read === true && !query.isError;
	useLayoutEffect(() => {
		if (readOnly && !docked && canRead) viewTitle.current?.focus({ preventScroll: true });
	}, [readOnly, docked, canRead]);
	const conversationTitle = conversation?.access?.read ? conversation.meta?.sender?.name || conversation.meta?.sender?.email : undefined;
	useEffect(() => {
		if (id != null && conversationTitle) onTitle?.(id, conversationTitle);
	}, [id, conversationTitle, onTitle]);
	const inactive = conversation?.status === "resolved" || conversation?.status === "snoozed";
	const canChangeStatus = !docked && !supervising && conversation?.access?.write === true;
	const canWrite = canChangeStatus && !readOnly && !inactive;
	const vipProfiles = useQuery({
		queryKey: vipProfilesKey,
		queryFn: ({ signal }) => chatwootService.vipReplyProfiles(signal),
		enabled: visible && canWrite,
		staleTime: 30_000,
		retry: false,
	});
	const teamProfiles = (vipProfiles.data?.profiles ?? []).filter((profile) => matchesChatTeam(profile, conversation, vipProfiles.data));
	const vipOptions = teamProfiles.filter(({ ready }) => ready !== false);
	const checkIdentity = visible && canWrite && id != null && canChooseVipProfile(vipProfiles.data, conversation);
	const chatIdentity = useQuery({
		queryKey: vipChatIdentityKey(id),
		queryFn: ({ signal }) => chatwootService.vipChatIdentity(id as number, signal),
		enabled: checkIdentity,
		staleTime: 30_000,
		retry: false,
	});
	const selectedVipId = chatIdentity.data?.identity?.profileId ?? undefined;
	const vipIdentity = vipOptions.find(({ id }) => id === selectedVipId);
	const needsVipChoice = chatIdentity.data?.eligible === true && !chatIdentity.data.identity;
	const vipReplyBlocked = (canWrite && vipProfiles.isPending) ||
		(checkIdentity && (chatIdentity.isPending || chatIdentity.isError || needsVipChoice)) ||
		(typeof selectedVipId === "number" && !vipIdentity);
	const canNote = !supervising && !readOnly && !inactive && conversation?.access?.note === true;
	const editorVisible = visible && editorExpanded && !privateOnly && (canWrite || canNote);
	const editorLimit = Math.max(minEditorHeight, Math.min(maxEditorHeight, Math.floor(threadHeight * (tiled ? 0.36 : 0.46))));
	const displayedEditorHeight = Math.min(editorHeight ?? autoEditorHeight, editorLimit);
	useLayoutEffect(() => {
		const field = editor.current;
		if (!editorVisible || !field || editorHeight !== null) return;
		const measure = () => setAutoEditorHeight(Math.round(field.getBoundingClientRect().height));
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(field);
		return () => observer.disconnect();
	}, [editorVisible, editorHeight]);
	useLayoutEffect(() => {
		if (visible && selected && editorExpanded && (canWrite || canNote) && !thread.current?.contains(document.activeElement)) {
			editor.current?.focus({ preventScroll: true });
		}
	}, [visible, selected, editorExpanded, canWrite, canNote]);
	const canTake = !supervising && !readOnly && conversation?.access?.take === true;
	const mode: ComposerMode = canNote && (!canWrite || operatorDraft.mode === "note") ? "note" : "reply";
	const sendAsNote = mode === "note";
	const autoTranslateDisabled = conversation?.additional_attributes?.auto_translate_disabled === true;
	const replyLanguage = operatorDraft.replyLanguage ?? (autoTranslateDisabled ? "off" : "auto");
	const canUseNativeTranslation = nativeAutoTranslate && !autoTranslateDisabled;
	const draft = operatorDraft[mode];
	const { text, files: selectedFiles } = draft;
	const updateDraft = (patch: Partial<MessageDraft>) => {
		if (id != null) onOperatorDraft?.(id, (current) => ({ ...current, [mode]: { ...current[mode], ...patch } }));
	};
	const changeComposer = (next: ComposerMode) => {
		if (id != null) onOperatorDraft?.(id, (current) => current.mode === next ? current : { ...current, mode: next });
		closeBinds();
		setAttachmentError("");
		setEditorExpanded(true);
	};
	const latestMessagesQuery = useQuery({
		queryKey: ["chatwoot", "messages", id, "latest"],
		queryFn: () => chatwootService.conversationMessages(id as number),
		enabled: visible && id != null,
		refetchInterval: inactive ? false : poll,
	});
	const latestMessages = latestMessagesQuery.data
		? latestMessagesQuery.data.payload ??
			latestMessagesQuery.data.data?.payload ??
			latestMessagesQuery.data.messages ??
			[]
		: (conversation?.messages ?? []);
	const messages = useMemo(() => {
		const unique = new Map<number, ChatwootMessage>();
		for (const message of [...olderMessages, ...latestMessages, ...(optimisticMessage ? [optimisticMessage] : [])]) unique.set(message.id, message);
		return [...unique.values()].sort((a, b) =>
			timestampMs(a.created_at ?? 0) - timestampMs(b.created_at ?? 0) || Number(a.id < 0) - Number(b.id < 0) || a.id - b.id,
		);
	}, [olderMessages, latestMessages, optimisticMessage]);
	const latestMessageId = messages.at(-1)?.id;
	const coachingKey = ["chatwoot", "coaching-notes", id] as const;
	const coaching = useQuery({
		queryKey: coachingKey,
		queryFn: ({ signal }) => chatwootService.coachingNotes(id as number, signal),
		enabled: visible && id != null && conversation?.access?.read === true,
		refetchInterval: pollCoaching,
		retry: false,
	});
	const coachingNotes = coaching.data?.notes;
	const latestCoachingId = coachingNotes?.[0]?.id;
	const timeline = useMemo(() => [
		...messages.map((message) => ({
			key: `message-${message.id}`, time: timestampMs(message.created_at ?? 0), message,
		})),
		...(coachingNotes ?? []).map((note) => ({
			key: `coaching-${note.id}`, time: Date.parse(note.createdAt), note,
		})),
	].sort((left, right) => left.time - right.time), [messages, coachingNotes]);
	const visibleTimeline = privateOnly ? timeline.filter((entry) => "note" in entry) : timeline;
	const showCoachingTabs = supervising || privateOnly || Boolean(coachingNotes?.length);
	const coachingRequest = useRef<{ recipientAgentId: number; content: string; noteId: string } | null>(null);
	const coachRecipient = conversation?.coachRecipient;
	const changedRecipient = coachingText.trim() && draftCoachTo && coachRecipient && draftCoachTo.id !== coachRecipient.id ? draftCoachTo : null;
	const sendCoach = useMutation({
		mutationFn: (note: NonNullable<typeof coachingRequest.current>) => chatwootService.sendCoachingNote(id as number, note),
		onSuccess: async (note) => {
			await client.cancelQueries({ queryKey: coachingKey });
			previousScrollHeight.current = null;
			followMessages.current = true;
			setShowLatest(false);
			client.setQueryData<{ notes: ChatwootCoachingNote[] }>(coachingKey, (cached) => ({
				notes: [note, ...(cached?.notes ?? []).filter((item) => item.id !== note.id)].slice(0, 100),
			}));
			coachingRequest.current = null;
			setDraftCoachTo(null);
			setCoachingText("");
			if (id != null) onCoachingDraft?.(id, { text: "" });
			void client.invalidateQueries({ queryKey: coachingKey });
		},
		onError: () => {
			void client.invalidateQueries({ queryKey: ["chatwoot", "conversation", id] });
		},
	});
	const submitCoach = () => {
		const content = coachingText.trim();
		if (!coachRecipient || !content || changedRecipient || sendCoach.isPending) return;
		const previous = coachingRequest.current;
		const request = previous?.recipientAgentId === coachRecipient.id && previous.content === content
			? previous : { recipientAgentId: coachRecipient.id, content, noteId: crypto.randomUUID() };
		coachingRequest.current = request;
		sendCoach.mutate(request);
	};
	const updateCoachingDraft = (value: string) => {
		if (!value.trim()) setDraftCoachTo(null);
		else if (!draftCoachTo && coachRecipient) setDraftCoachTo(coachRecipient);
		if (sendCoach.isSuccess || sendCoach.isError) sendCoach.reset();
		setCoachingText(value);
	};
	const changeThreadView = (onlyNotes: boolean) => {
		if (onlyNotes === privateOnly) return;
		previousScrollHeight.current = null;
		followMessages.current = true;
		setShowLatest(false);
		setPrivateOnly(onlyNotes);
	};
	useEffect(() => {
		currentConversationId.current = id;
		setAttachmentError("");
		setOlderMessages([]);
		setHasOlderMessages(true);
		setOlderMessagesError("");
		setOptimisticMessage(null);
		olderMessagesRequest.current = false;
		previousScrollHeight.current = null;
		followMessages.current = true;
		setShowLatest(false);
		setPrivateOnly(false);
	}, [id]);
	useEffect(() => {
		if (!latestMessagesQuery.data) return;
		const page = latestMessagesQuery.data.payload ?? latestMessagesQuery.data.data?.payload ?? latestMessagesQuery.data.messages ?? [];
		if (page.length < 20) setHasOlderMessages(false);
	}, [latestMessagesQuery.data]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: new messages and the private-notes filter change the scroll height, so the view is re-pinned to the bottom.
	useLayoutEffect(() => {
		const viewport = messageViewport.current;
		if (!visible || !viewport || (latestMessageId == null && !latestCoachingId)) return;
		if (previousScrollHeight.current !== null) {
			viewport.scrollTop += viewport.scrollHeight - previousScrollHeight.current;
			previousScrollHeight.current = null;
			return;
		}
		if (!followMessages.current) return;
		viewport.scrollTop = viewport.scrollHeight;
	}, [latestMessageId, latestCoachingId, messages.length, privateOnly, visible]);
	const conversationVisible = canRead;
	useEffect(() => {
		if (!conversationVisible || !thread.current) return;
		const observer = new ResizeObserver(([entry]) => {
			if (!entry) return;
			setContextOverlay(entry.contentRect.width < 640);
			setThreadHeight(entry.contentRect.height);
		});
		observer.observe(thread.current);
		return () => observer.disconnect();
	}, [conversationVisible]);
	useEffect(() => {
		if (!visible || !conversationVisible || !messageViewport.current) return;
		const viewport = messageViewport.current;
		const observer = new ResizeObserver(() => {
			if (followMessages.current && previousScrollHeight.current === null) viewport.scrollTop = viewport.scrollHeight;
		});
		observer.observe(viewport);
		return () => observer.disconnect();
	}, [conversationVisible, visible]);
	const loadOlderMessages = async () => {
		const firstId = messages.reduce((oldest, message) => message.id > 0 ? Math.min(oldest, message.id) : oldest, Infinity);
		if (!id || !Number.isFinite(firstId) || olderMessagesRequest.current || !hasOlderMessages) return;
		olderMessagesRequest.current = true;
		setLoadingOlderMessages(true);
		setOlderMessagesError("");
		try {
			const result = await chatwootService.conversationMessages(id, firstId);
			const page = result.payload ?? result.data?.payload ?? result.messages ?? [];
			if (currentConversationId.current !== id) return;
			const knownIds = new Set(messages.map((message) => message.id));
			const unseen = page.filter((message) => !knownIds.has(message.id));
			if (unseen.length) {
				previousScrollHeight.current = messageViewport.current?.scrollHeight ?? null;
				setOlderMessages((current) => [...current, ...unseen]);
			}
			setHasOlderMessages(page.length >= 20 && unseen.length > 0);
		} catch (error) {
			setOlderMessagesError(error instanceof Error ? error.message : t("Не удалось загрузить историю"));
		} finally {
			olderMessagesRequest.current = false;
			setLoadingOlderMessages(false);
		}
	};
	const sender = conversation?.meta?.sender;
	const contactId = sender?.id ?? conversation?.contact_id;
	const contact = useQuery({
		queryKey: ["chatwoot", "contact", contactId, id],
		queryFn: () => chatwootService.contact(contactId as number, id as number),
		enabled: visible && showCustomer && conversation?.access?.read === true && contactId != null,
		staleTime: 60000,
	});
	const history = useQuery({
		queryKey: ["chatwoot", "contact-history", contactId, id],
		queryFn: () => chatwootService.contactHistory(contactId as number, id as number),
		enabled: visible && showCustomer && conversation?.access?.read === true && contactId != null,
		staleTime: 60000,
	});
	const send = useMutation({
		mutationFn: async (message: { id: number; mode: ComposerMode; draft: MessageDraft; replyLanguage: string; nativeTranslation: boolean; vipAgentId?: number }) => {
			const isNote = message.mode === "note";
			if (supervising || (isNote ? !canNote : !canWrite))
				throw new Error(t("Отправка в этом режиме недоступна"));
			const original = message.draft.text.trim();
			const [content, attachments] = await Promise.all([
				message.replyLanguage !== "off" && !message.nativeTranslation && original && conversation
					? translateChatReply(original, message.replyLanguage, conversation, messages) : original,
				Promise.all(message.draft.files.map(async (file) => ({
					name: file.name, type: file.type || "application/octet-stream", contentBase64: await chatwootFileBase64(file),
				}))),
			]);
			if (currentConversationId.current === message.id) {
				setOptimisticMessage({ id: -Date.now(), content, private: isNote, message_type: "outgoing", created_at: Math.floor(Date.now() / 1000),
					content_attributes: message.nativeTranslation ? { translation_pending: true } : undefined,
					attachments: message.draft.files.map((file) => ({ file_name: file.name, file_type: file.type })) });
			}
			return chatwootService.sendMessage(message.id, content, isNote, attachments, message.nativeTranslation || undefined, message.vipAgentId);
		},
		onSuccess: (_result, message) => {
			onOperatorDraft?.(message.id, (current) => current[message.mode] === message.draft ? { ...current, [message.mode]: emptyMessageDraft } : current);
			if (currentConversationId.current === message.id) {
				setOptimisticMessage(null);
				setAttachmentError("");
			}
			void client.invalidateQueries({ queryKey: ["chatwoot", "messages", message.id, "latest"] });
			void client.invalidateQueries({
				queryKey: ["chatwoot", "conversation", message.id],
			});
			void client.invalidateQueries({
				queryKey: ["chatwoot", "conversations"],
			});
		},
		onError: (_error, message) => {
			if (currentConversationId.current === message.id) setOptimisticMessage(null);
			if (message.nativeTranslation) void client.invalidateQueries({ queryKey: ["chatwoot", "health"] });
		},
	});
	const addFiles = (files: FileList | null) => {
		if (!files?.length) return;
		const next = [...selectedFiles, ...Array.from(files)];
		const totalSize = next.reduce((sum, file) => sum + file.size, 0);
		if (next.length > 5) {
			setAttachmentError(t("Можно прикрепить не более 5 файлов"));
			return;
		}
		if (totalSize > 2_800_000) {
			setAttachmentError(t("Общий размер вложений не должен превышать 2,8 МБ"));
			return;
		}
		updateDraft({ files: next });
		setAttachmentError("");
	};
	const status = useMutation({
		mutationFn: (value: { status: ChatwootStatus; snoozedUntil?: number }) =>
			chatwootService.setStatus(id as number, value.status, value.snoozedUntil),
		onSuccess: (_result, value) => {
			if (id != null) updateConversationStatus(client, id, value.status);
			onChanged();
			if (id != null && readOnly && value.status === "open") onOpenWorking?.(id, conversationTitle);
		},
	});
	// The chat the reminder was shown for; switching chats hides it.
	const [tagReminderChat, setTagReminderChat] = useState<number | null>(null);
	const tagReminder = tagReminderChat != null && tagReminderChat === id;
	const setTagReminder = (show: boolean) => setTagReminderChat(show && id != null ? id : null);
	const chatLabels = conversation?.labels;
	const canTagChat = conversation?.access?.write === true && !supervising && !readOnly;
	// The chatbot's own tags ("chatbot", "bot", …) do not count as the agent's tagging.
	const showTagReminder = tagReminder && id != null && needsTagReminder(chatLabels ?? []);
	const resolveChat = (force = false, onResolved?: () => void) => {
		if (!force && id != null && canTagChat && needsTagReminder(chatLabels ?? [])) {
			setTagReminder(true);
			return;
		}
		setTagReminder(false);
		status.mutate({ status: "resolved" }, onResolved ? { onSuccess: onResolved } : undefined);
	};
	const assign = useMutation({
		mutationFn: (assigneeId: number | null) =>
			chatwootService.assign(id as number, assigneeId),
		onSuccess: () => {
			void client.invalidateQueries({
				queryKey: ["chatwoot", "conversation", id],
			});
			onChanged();
		},
	});
	const assignTeam = useMutation({
		mutationFn: (teamId: number | null) => chatwootService.assignTeam(id as number, teamId),
		onSuccess: () => { void query.refetch(); onChanged(); },
	});
	const priority = useMutation({
		mutationFn: (value: ChatwootPriority | null) => chatwootService.setPriority(id as number, value),
		onSuccess: () => { void query.refetch(); onChanged(); },
	});
	const take = useMutation({
		mutationFn: () => chatwootService.take(id as number),
		onSettled: () => { void query.refetch(); onChanged(); },
	});
	const tagMutation = useMutation({
		mutationFn: (next: string[]) =>
			chatwootService.setLabels(id as number, next),
		onSuccess: () => {
			void client.invalidateQueries({
				queryKey: ["chatwoot", "conversation", id],
			});
			onChanged();
		},
	});
	const block = useMutation({
		mutationFn: (value: boolean) =>
			chatwootService.blockContact(id as number, contactId as number, value),
		onSuccess: () => {
			setConfirmBlock(false);
			void client.invalidateQueries({
				queryKey: ["chatwoot", "contact", contactId],
			});
			void client.invalidateQueries({
				queryKey: ["chatwoot", "conversation", id],
			});
		},
	});
	const recentBinds = useKnowledgeStore((s) => s.recent);
	const favoriteBinds = useKnowledgeStore((s) => s.favorites);
	const addRecentBind = useKnowledgeStore((s) => s.addRecent);
	const bonusToolsData = useBonusToolsData();
	const allBinds = useMemo(
		() => binds.filter((bind) => !bind.archived),
		[binds],
	);
	const bindQuery = (slash?.search ?? bindSearch).trim();
	const matchedBinds = bindPickerOpen ? searchBinds(allBinds.filter((bind) => getBindTranslation(bind, language)?.content), bindQuery, { language }) : [];
	// An empty "/" shows what this agent uses most: recent binds first, then favourites.
	const filteredBinds = (bindQuery ? matchedBinds : preferUsedBinds(matchedBinds, recentBinds, favoriteBinds)).slice(0, 8);
	const selectedBindIndex = Math.min(bindIndex, Math.max(0, filteredBinds.length - 1));
	const selectedBind = filteredBinds[selectedBindIndex];
	const currentContact = contact.data ?? sender;
	const source = inboxes.find((inbox) => inbox.id === conversation?.inbox_id);
	const project = conversation?.meta?.inbox?.name ?? source?.name;
	const visitor = conversation?.visitor;
	const rawLogin = currentContact?.custom_attributes?.player_login ?? currentContact?.custom_attributes?.login ?? visitor?.login ?? currentContact?.identifier;
	const playerLogin = typeof rawLogin === "string" || typeof rawLogin === "number" ? String(rawLogin) : undefined;
	const totalDeposit = totalDepositFrom(currentContact?.custom_attributes, sender?.custom_attributes, conversation?.custom_attributes, currentContact?.additional_attributes, conversation?.additional_attributes);
	const crmUrl = crmWorkspaceUrl(conversation?.crm);
	const playerCurrency = playerCurrencyFrom([currentContact?.custom_attributes, sender?.custom_attributes, conversation?.custom_attributes, currentContact?.additional_attributes, conversation?.additional_attributes], totalDeposit);
	// The client must see one name: in a VIP chat that is the chosen profile, never the agent's real name.
	const chatProfileName = chatIdentity.data?.identity
		? chatIdentity.data.identity.name ?? vipIdentity?.name ?? (selectedVipId == null ? vipProfiles.data?.primaryProfile?.name ?? agentName : undefined)
		: checkIdentity ? undefined : agentName;
	const insertBind = (bind: Bind) => {
		const translation = getBindTranslation(bind, language);
		if (!translation) return;
		addRecentBind(bind.id);
		// A "Мапа" bind quotes amounts in EUR; the player gets them in their own currency.
		const content = mode === "reply" && isMapBindMaterial(bind, translation)
			? convertChatBindMoney(translation.content, { project, currency: playerCurrency, data: bonusToolsData })
			: translation.content;
		const filled = mode === "reply"
			? fillChatBind(content, {
				agentName: chatProfileName,
				clientName: currentContact?.name || undefined,
				login: playerLogin,
				project,
				chatId: id ?? undefined,
				email: currentContact?.email || undefined,
			})
			: { text: content, firstUnfilled: null };
		const before = slash ? text.slice(0, slash.start) : text && !text.endsWith("\n") ? `${text}\n` : text;
		const after = slash ? text.slice(slash.end) : "";
		// Select the first variable left to fill so the agent can type over it right away.
		const selection = filled.firstUnfilled
			? [before.length + filled.firstUnfilled.start, before.length + filled.firstUnfilled.end]
			: [before.length + filled.text.length, before.length + filled.text.length];
		updateDraft({ text: before + filled.text + after });
		closeBinds();
		setBindSearch("");
		requestAnimationFrame(() => {
			editor.current?.focus();
			editor.current?.setSelectionRange(selection[0], selection[1]);
		});
	};
	const changeMessageText = (value: string, caret: number) => {
		updateDraft({ text: value });
		const match = canWrite && mode === "reply" && !showBinds ? /(?:^|\n)\/([^\n/]{0,48})$/.exec(value.slice(0, caret)) : null;
		setSlash(match ? { start: caret - match[1].length - 1, end: caret, search: match[1] } : null);
		setBindIndex(0);
	};
	const submitMessage = () => {
		if (id == null || slash || (!text.trim() && !selectedFiles.length) || send.isPending) return;
		if (mode === "reply" && vipReplyBlocked) return;
		const nativeTranslation = mode === "reply" && replyLanguage === "auto" && canUseNativeTranslation && /\p{L}/u.test(text);
		const outgoingLanguage = mode === "reply" && (nativeTranslation || canTranslate) ? replyLanguage : "off";
		send.mutate({ id, mode, draft, replyLanguage: outgoingLanguage, nativeTranslation, vipAgentId: mode === "reply" && typeof selectedVipId === "number" ? selectedVipId : undefined });
	};
	const handleMessageKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.nativeEvent.isComposing || event.keyCode === 229) return;
		if (slash && event.key === "Escape") {
			event.preventDefault();
			closeBinds();
			return;
		}
		if (slash && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
			event.preventDefault();
			const count = filteredBinds.length;
			if (count) {
				const next = (selectedBindIndex + count + (event.key === "ArrowDown" ? 1 : -1)) % count;
				setBindIndex(next);
				document.getElementById(`${bindOptionsId}-${next}`)?.scrollIntoView({ block: "nearest" });
			}
			return;
		}
		if (!slash && event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey) {
			// Tab / Shift+Tab walk through the bind's unfilled {variables}; with none left, focus moves on as usual.
			const target = event.currentTarget;
			const variable = adjacentTemplateVariable(target.value, target.selectionStart, target.selectionEnd, event.shiftKey);
			if (variable) {
				event.preventDefault();
				target.setSelectionRange(variable.start, variable.end);
			}
			return;
		}
		if (event.key !== "Enter" || event.shiftKey) return;
		if (slash) {
			event.preventDefault();
			if (selectedBind) insertBind(selectedBind);
		} else if (text.trim() || selectedFiles.length) {
			event.preventDefault();
			submitMessage();
		}
	};
	const paneHotkeys = useRef<((action: InboxHotkey) => boolean) | null>(null);
	useEffect(() => {
		if (!visible || !selected) return;
		const listener = (event: globalThis.KeyboardEvent) => {
			if (dialogOpen()) return;
			const action = inboxHotkey(event);
			if (action && paneHotkeys.current?.(action)) event.preventDefault();
		};
		window.addEventListener("keydown", listener);
		return () => window.removeEventListener("keydown", listener);
	}, [visible, selected]);
	if (!id)
		return (
			<div className="relative flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center p-8 text-center">
				{listControl && <div className="absolute top-2 left-2">{listControl}</div>}
				<div className="chat-empty-icon">
					<MessageSquareText size={23} />
				</div>
				<h2 className="mt-4 text-sm font-semibold">{readOnly ? t("Выберите диалог в архиве") : t("Выберите диалог")}</h2>
				<button
					type="button"
					onClick={onChoose}
					className="mt-4 inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs font-medium hover:bg-surface-elevated"
				>
					<Plus size={14} /> {t("Показать список диалогов")}
				</button>
			</div>
		);
	if (!conversation?.access?.read || query.isError) return (
		<div className="relative grid flex-1 place-items-center p-6 text-center text-sm text-muted">
			{listControl && <div className="absolute top-2 left-2">{listControl}</div>}
			{addControl && <div className="absolute top-2 right-12">{addControl}</div>}
			{!docked && <button type="button" className="chat-window-control absolute top-2 right-2" aria-label={t("Закрыть диалог")} onClick={onClose}><X size={15} /></button>}
			<div><p role={query.isError ? "alert" : "status"}>{query.error?.message ?? (query.isLoading ? t("Загружаем диалог…") : t("Диалог недоступен"))}</p>
				{query.isError && <button type="button" onClick={() => void query.refetch()} className="mt-3 rounded-lg border border-border px-3 py-1.5 text-xs">{t("Повторить")}</button>}
			</div>
		</div>
	);
	const tagScope = projectTagScope(source, project);
	const tags = tagsForProject(conversation.labels ?? [], tagScope);
	const playerDepositTags = depositTags(tagsForProject([...new Set([...tags, ...(contact.data?.label_list ?? [])])], tagScope));
	const canResolve = conversation.status !== "resolved" && (resolveObserved || (canChangeStatus && (!inactive && !readOnly || canManageAllChats)));
	const canTransfer = canWrite && conversation.access?.transfer === true;
	paneHotkeys.current = (action) => {
		if (action === "resolve" && canResolve) {
			if (resolveObserved) resolveObserved.resolve();
			else if (!status.isPending) resolveChat(false, () => onNextChat?.());
			return true;
		}
		if (action === "ticket") {
			closeBinds();
			setTicketOpen(true);
			return true;
		}
		if (action === "transfer" && canTransfer) {
			closeBinds();
			setTransferOpen(true);
			return true;
		}
		if (action === "toggle-note" && canWrite && canNote) {
			changeComposer(mode === "reply" ? "note" : "reply");
			requestAnimationFrame(() => editor.current?.focus());
			return true;
		}
		if (action === "binds" && canWrite && mode === "reply") {
			// Start a "/" search at the end of the reply, so arrows and Enter pick a bind as usual.
			if (!slash) {
				const value = `${text}${text && !text.endsWith("\n") ? "\n" : ""}/`;
				setShowBinds(false);
				updateDraft({ text: value });
				setSlash({ start: value.length - 1, end: value.length, search: "" });
				setBindIndex(0);
				requestAnimationFrame(() => {
					editor.current?.focus();
					editor.current?.setSelectionRange(value.length, value.length);
				});
			}
			return true;
		}
		return false;
	};
	const statusAction = "chat-thread-primary inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-2.5 text-xs font-medium hover:border-accent disabled:opacity-60";
	const statusText = conversationStatusLabels[conversation.status];
	const lastPublicMessage = messages.findLast((message) => !message.private && ["0", "1", "incoming", "outgoing"].includes(String(message.message_type)));
	const waitingSince = conversationWaitingSince(conversation, lastPublicMessage);
	const contextVisible = Boolean(contextTab && (showCustomer || canWrite) && (contextOpener || !contextOverlay && !tiled));
	const editError = resolveObserved?.error || status.error || assign.error || assignTeam.error || priority.error || take.error || tagMutation.error || block.error;
	return (
		<section
			ref={thread}
			className="chat-thread relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
			data-tiled={tiled}
		>
			{checkIdentity && selected && !transferOpen && !pauseVipPrompt && needsVipChoice && dismissedIdentityChat !== id && (
				<VipIdentityDialog key={id} conversationId={id} profiles={vipOptions} primaryProfile={vipProfiles.data?.primaryProfile} previous={chatIdentity.data?.previous} onEditProfiles={onEditVipProfiles} onClose={() => setDismissedIdentityChat(id)} />
			)}
			{visible && ticketOpen && id != null && (() => {
				const candidates = ticketCandidates(messages);
				const from = candidates.findIndex((item) => item.id === ticketMessage);
				return <CreateTicketDialog
				sourceKind="chat"
				source={{ conversationId: id }}
				candidates={candidates}
				picked={from >= 0 ? [from] : undefined}
				player={{ login: playerLogin, email: currentContact?.email || undefined, name: currentContact?.name || undefined, project }}
				onClose={() => { setTicketOpen(false); setTicketMessage(undefined); }}
				onCreated={canWrite ? async (ticket, typeName) => {
					await chatwootService.sendMessage(id, ticketNote(ticket, typeName), true);
					void client.invalidateQueries({ queryKey: ["chatwoot", "conversation", id] });
				} : undefined}
			/>;
			})()}
			{visible && transferOpen && <ChatTransferDialog conversationId={id} onClose={() => setTransferOpen(false)} onTransferred={() => {
				setTransferOpen(false);
				for (const [key, cached] of client.getQueriesData({ queryKey: ["chatwoot", "conversations"] })) {
					if ((key[2] as ConversationSearch | undefined)?.scope === "mine") client.setQueryData(key, withoutConversation(cached, id));
				}
				onClose();
				client.removeQueries({ queryKey: ["chatwoot", "conversation", id] });
				client.removeQueries({ queryKey: ["chatwoot", "messages", id] });
				onChanged();
			}} />}
			<div inert={contextVisible && contextOverlay} className="chat-thread-main flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
				<header className={`chat-thread-header flex min-h-[60px] shrink-0 items-center justify-between gap-3 border-b border-border px-3 py-2.5 ${docked ? "chat-docked-thread-header" : ""}`}>
					<div className="flex min-w-0 items-center gap-2.5">
						{listControl}
						<div className="chat-avatar chat-avatar-small" data-tone={id % 4}>
							{initials(sender?.name)}
						</div>
						<div className="min-w-0">
							<h2 ref={viewTitle} tabIndex={readOnly && !docked ? -1 : undefined} className="truncate text-sm font-semibold" title={sender?.name}>
								{sender?.name || sender?.email || t("Диалог #{id}", { id })}
							</h2>
							<p className="flex min-w-0 flex-wrap items-center gap-x-2 text-[11px] text-muted">
								<span className="min-w-0 truncate">
									{project ? `${project} · #${id}` : `#${id}`}
									{statusText && <span className="chat-thread-status" data-status={conversation.status}>{statusText}</span>}
								</span>
								{waitingSince ? <WaitingTime timestamp={waitingSince} firstReply={firstReplyPending(conversation, waitingSince)} className="shrink-0 whitespace-nowrap chat-text-warning" /> : null}
							</p>
							{(supervising || readOnly || inactive) && <p className="truncate text-[11px] text-muted" title={conversation.meta?.assignee?.name}>
								{conversation.meta?.assignee?.name ? t("Агент · {name}", { name: conversation.meta.assignee.name }) : coachRecipient ? t("Назначенный агент") : t("Агент не назначен")}
							</p>}
						</div>
					</div>
					<div className="chat-thread-actions flex shrink-0 flex-wrap items-center gap-1.5">
						{addControl}
						<button
							ref={playerToggle}
							type="button"
							onClick={() => toggleContext("player")}
							title={t("Карточка игрока")}
							aria-label={t("Карточка игрока")}
							aria-expanded={showCustomer && contextVisible}
							className="grid size-8 place-items-center rounded-lg border border-border text-muted hover:bg-surface-elevated"
						>
							<UserRound size={14} />
						</button>
						{canWrite && <button ref={actionsToggle} type="button" aria-label={t("Действия с диалогом")} title={t("Действия с диалогом")} aria-expanded={contextTab === "actions" && contextVisible}
							onClick={() => toggleContext("actions")} className="grid size-8 place-items-center rounded-lg border border-border text-muted hover:bg-surface-elevated">
							<Settings2 size={15} />
						</button>}
						<button type="button" aria-label={t("Создать тикет")} title={t("Создать тикет для команды (Alt+K)")} aria-haspopup="dialog"
							onClick={() => setTicketOpen(true)} className={statusAction}>
							<TicketIcon size={14} aria-hidden="true" />
							<span>{t("Тикет")}</span>
						</button>
						{canTransfer && <button type="button" aria-label={t("Передать чат")} title={t("Передать чат")} aria-haspopup="dialog"
							onClick={() => setTransferOpen(true)} className={statusAction}>
							<UserRoundPlus size={14} aria-hidden="true" />
							<span>{t("Передать")}</span>
						</button>}
						{canResolve && <button
							type="button"
							title={t("Завершить диалог")}
							aria-label={t("Завершить диалог")}
							disabled={resolveObserved?.pending ?? status.isPending}
							onClick={resolveObserved?.resolve ?? (() => resolveChat())}
							className={statusAction}
						>
							<CheckCheck size={14} aria-hidden="true" />
							<span>{t("Завершить")}</span>
						</button>}
						{canChangeStatus && inactive && <button
							type="button"
							title={t("Открыть снова")}
							aria-label={t("Открыть снова")}
							disabled={status.isPending}
							onClick={() => status.mutate({ status: "open" })}
							className={statusAction}
						>
							<RefreshCw size={14} aria-hidden="true" />
							<span>{t("Открыть снова")}</span>
						</button>}
						{canChangeStatus && !inactive && onOpenWorking && <button type="button" className={statusAction}
							aria-label={t("Перейти к работе с диалогом")} title={t("Перейти к работе с диалогом")}
							onClick={() => onOpenWorking(id, conversationTitle)}>
							<MessageSquareText size={14} aria-hidden="true" /><span>{t("К диалогу")}</span>
						</button>}
						{onExpand && <button type="button" className="chat-window-control"
							aria-label={expanded ? t("Вернуть сетку чатов") : t("Развернуть чат")} title={expanded ? t("Вернуть сетку чатов") : t("Развернуть чат")} onClick={onExpand}>
							{expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
						</button>}
						{!docked && <button
							type="button"
							title={t("Закрыть окно чата")}
							aria-label={t("Закрыть диалог")}
							onClick={onClose}
							className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-elevated"
						>
							<X size={15} />
						</button>}
					</div>
				</header>
				{(conversation.priority || tags.length > 0 || canWrite) && <section className="chat-thread-meta flex min-h-8 shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-3 py-1.5" aria-label={t("Метки диалога")}>
					{conversation.priority && <span className="rounded-md border border-border px-2 py-1 text-[11px] text-muted">{t("Приоритет ·")} {conversationPriorityLabels[conversation.priority]}</span>}
					{tags.map((tag) => <span key={tag} className="chat-context-tag break-all">{tag}</span>)}
					{canWrite && <button type="button" onClick={() => {
						setContextOpener("actions");
						closeBinds();
						setTagPickerRequest((request) => request + 1);
						setContextTab("actions");
					}} className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-[11px] hover:bg-surface-elevated"><Tag size={12} /> {t("Теги диалога")}</button>}
				</section>}
				{showTagReminder && !resolveObserved && conversation.status !== "resolved" && (
					<div role="alert" className="flex flex-wrap items-center gap-2 border-b border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs">
						<Tag size={13} aria-hidden="true" className="chat-text-warning" />
						<span className="min-w-0 flex-1">
							{(conversation.labels ?? []).length
								? t("Проставьте теги перед закрытием: сейчас на чате только теги бота.")
								: t("Проставьте теги перед закрытием: у чата нет тегов.")}
						</span>
						<button type="button" onClick={() => {
							setTagReminder(false);
							setContextOpener("actions");
							closeBinds();
							setTagPickerRequest((request) => request + 1);
							setContextTab("actions");
						}} className="rounded-md border border-border px-2 py-1 font-medium hover:bg-surface-elevated">{t("Поставить теги")}</button>
						<button type="button" disabled={status.isPending} onClick={() => resolveChat(true)} className="rounded-md px-2 py-1 text-muted hover:bg-surface-elevated">{t("Завершить без тегов")}</button>
					</div>
				)}
				<ErrorToast message={editError && contextTab !== "actions" ? editError.message : undefined} />
				{showCoachingTabs && <CoachingThreadTabs count={coachingNotes?.length ?? 0} privateOnly={privateOnly} onChange={changeThreadView} />}
				{latestMessagesQuery.isError && messages.length > 0 && !privateOnly && (
					<p role="status" className="flex flex-wrap items-center justify-between gap-1 border-b border-border px-3 py-1.5 text-xs text-muted">
						{t("Не удалось обновить сообщения")}
						<button type="button" className="font-medium text-accent" onClick={() => void latestMessagesQuery.refetch()}>{t("Повторить")}</button>
					</p>
				)}
				<div className="relative min-h-0 flex-1">
				<div
					ref={messageViewport}
					role="log"
					aria-label={privateOnly ? t("Подсказки в диалоге") : t("Переписка")}
					aria-relevant="additions"
					onScroll={(event) => {
						const viewport = event.currentTarget;
						followMessages.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 100;
						setShowLatest(!followMessages.current);
						if (!privateOnly && viewport.scrollTop < 48) void loadOlderMessages();
					}}
					className="chat-thread-transcript supportos-scroll flex h-full flex-col overflow-y-auto px-3 py-4 sm:px-5"
				>
					{!privateOnly && hasOlderMessages && messages.length > 0 && (
						<div className="sticky top-0 z-10 mb-4 flex shrink-0 justify-center">
							<button
								type="button"
								disabled={loadingOlderMessages}
								onClick={() => void loadOlderMessages()}
								className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-[11px] font-medium text-muted shadow-sm hover:text-foreground disabled:opacity-60"
							>
								{loadingOlderMessages ? <LoaderCircle size={12} className="animate-spin" /> : null}
								{loadingOlderMessages ? t("Загружаем историю…") : t("Загрузить более ранние сообщения")}
							</button>
						</div>
					)}
					<ErrorToast message={!privateOnly && olderMessagesError ? olderMessagesError : undefined} />
					{(privateOnly ? coaching.isLoading : latestMessagesQuery.isLoading && !visibleTimeline.length) ? (
						<LoadingState className="h-full" message={privateOnly ? t("Загружаем подсказки…") : t("Загружаем переписку…")} />
					) : (privateOnly ? coaching.isError : latestMessagesQuery.isError) && !visibleTimeline.length ? (
						<div role="alert" className="m-auto space-y-2 rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-center text-sm chat-text-danger">
							<p>{privateOnly ? t("Не удалось загрузить подсказки") : t("Не удалось загрузить переписку")}</p>
							<button type="button" onClick={() => void (privateOnly ? coaching.refetch() : latestMessagesQuery.refetch())}
								className="rounded-md border border-border px-2.5 py-1.5 text-xs text-foreground hover:bg-surface-elevated">{t("Повторить")}</button>
						</div>
					) : visibleTimeline.length === 0 ? (
						<div className="m-auto flex flex-col items-center gap-2 px-3 text-center text-sm text-muted">
							{privateOnly ? <LockKeyhole size={19} className="chat-text-hint" /> : <MessageSquareText size={19} />}
							{privateOnly ? t("Подсказок пока нет") : t("Сообщений пока нет")}
						</div>
					) : (
						<div className="mt-auto flex w-full shrink-0 flex-col gap-3 px-1 sm:px-3">
							{visibleTimeline.map((entry, index) => {
								const day = entry.time > 0 ? chatDay.format(entry.time) : "";
								const previous = visibleTimeline[index - 1];
								const previousDay = previous?.time > 0 ? chatDay.format(previous.time) : "";
								return <Fragment key={entry.key}>
									{day && day !== previousDay && <div className="chat-day-divider"><span>{day}</span></div>}
									{"note" in entry ? <CoachingBubble note={entry.note} /> : <MessageBubble message={entry.message} onTicket={() => { setTicketMessage(entry.message.id); setTicketOpen(true); }} />}
								</Fragment>;
							})}
						</div>
					)}
				</div>
				{showLatest && <button type="button" onClick={() => {
					const viewport = messageViewport.current;
					if (viewport) viewport.scrollTop = viewport.scrollHeight;
					followMessages.current = true;
					setShowLatest(false);
				}} className="absolute right-3 bottom-3 z-20 inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-2 text-xs text-foreground shadow-sm hover:bg-surface-elevated">
					<ChevronDown size={14} /> {t("К последним сообщениям")}
				</button>}
				</div>
				{supervising ? (
					<CoachingComposer recipient={coachRecipient} previousRecipient={changedRecipient} text={coachingText}
						pending={sendCoach.isPending} sent={sendCoach.isSuccess} error={sendCoach.error?.message}
						inactive={!["open", "pending"].includes(conversation.status)} onChange={updateCoachingDraft}
						onRetarget={() => { if (coachRecipient) setDraftCoachTo(coachRecipient); sendCoach.reset(); }}
						onSend={submitCoach} />
				) : privateOnly ? (
					<footer className="chat-thread-composer shrink-0 border-t border-border p-2.5">
						<button type="button" className="chat-observation-action" onClick={() => changeThreadView(false)}>
							<MessageSquareText size={14} /> {t("Вернуться к переписке")}
						</button>
					</footer>
				) : (canWrite || canNote) ? <footer data-note={sendAsNote} data-collapsed={!editorExpanded} className="chat-thread-composer relative shrink-0 border-t border-border px-2.5 py-2">
					{editorExpanded && onEditorResize && <ResizeHandle label={t("Изменить высоту поля сообщения")} controls={editorId}
						value={displayedEditorHeight} min={minEditorHeight} max={editorLimit} horizontal fromEnd
						onResize={onEditorResize} onReset={() => onEditorResize(null)} />}
					<div className="mb-2 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-1.5">
							<fieldset className="chat-operator-composer flex w-fit max-w-full min-w-0 flex-wrap items-center gap-0.5 rounded-lg border border-border p-0.5">
								<legend className="sr-only">{t("Кому отправить сообщение")}</legend>
								{canWrite && <button type="button" disabled={send.isPending} aria-pressed={!sendAsNote} onClick={() => changeComposer("reply")}
									className="rounded-md px-2 py-1 text-[11px] font-medium text-muted hover:text-foreground">{t("Ответ игроку")}</button>}
								{canNote && <button type="button" disabled={send.isPending} aria-label={t("Заметка команде")} aria-pressed={sendAsNote} data-private={sendAsNote} onClick={() => changeComposer("note")}
									className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted hover:text-foreground">
									<LockKeyhole size={11} /> <span>{t("Заметка")}<span className="chat-note-caption"> {t("команде")}</span></span>
								</button>}
							</fieldset>
						<button type="button" aria-label={editorExpanded ? t("Свернуть редактор") : t("Развернуть редактор")} aria-expanded={editorExpanded} title={editorExpanded ? t("Свернуть редактор") : t("Развернуть редактор")} onClick={() => { closeBinds(); setEditorExpanded(!editorExpanded); }} className="grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-elevated">
							<ChevronDown size={16} className={editorExpanded ? "" : "rotate-180"} />
						</button>
					</div>
					{editorExpanded && <>
					<input ref={fileInput} type="file" multiple className="hidden" onChange={(event) => { addFiles(event.target.files); event.currentTarget.value = ""; }} />
					{selectedFiles.length > 0 && (
						<div className="mb-2 flex flex-wrap gap-2">
							{selectedFiles.map((file, index) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: two picked files can share name and timestamp; position tells them apart.
								<div key={`${file.name}-${file.lastModified}-${index}`} className="flex max-w-full items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs">
									<FileText size={13} className="shrink-0 text-accent" />
									<span className="max-w-56 truncate">{file.name}</span>
									<span className="shrink-0 text-muted">{(file.size / 1024).toFixed(0)} {t("КБ")}</span>
									<button type="button" aria-label={t("Удалить файл {name}", { name: file.name })} onClick={() => { updateDraft({ files: selectedFiles.filter((_, fileIndex) => fileIndex !== index) }); setAttachmentError(""); }} className="text-muted hover:text-foreground"><X size={13} /></button>
								</div>
							))}
						</div>
					)}
					<textarea
						ref={editor}
						id={editorId}
						aria-label={sendAsNote ? t("Заметка команде") : t("Ответ игроку")}
						aria-controls={slash ? bindOptionsId : undefined}
						aria-activedescendant={slash && selectedBind ? `${bindOptionsId}-${selectedBindIndex}` : undefined}
						value={text}
						onChange={(event) => changeMessageText(event.target.value, event.target.selectionStart)}
						onKeyDown={handleMessageKey}
						onPointerDown={() => { if (slash) setSlash(null); }}
						placeholder={
							sendAsNote
								? t("Заметка видна только команде…")
								: t("Напишите ответ игроку или введите /")
						}
						rows={1}
						style={{ minHeight: minEditorHeight, height: editorHeight === null ? undefined : displayedEditorHeight, maxHeight: editorHeight === null ? Math.min(editorLimit, tiled ? 68 : 144) : editorLimit }}
						data-manual-height={editorHeight !== null}
						className="supportos-scroll chat-message-editor block w-full resize-none rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none placeholder:text-muted focus:border-accent/60"
					/>
					<div className="mt-2 flex flex-wrap items-center justify-between gap-2">
						<div className="flex flex-wrap items-center gap-1.5">
							<button type="button" title={t("Прикрепить файл")} aria-label={t("Прикрепить файл")} onClick={() => fileInput.current?.click()} disabled={send.isPending || selectedFiles.length >= 5} className="grid size-8 place-items-center rounded-lg border border-border text-muted hover:bg-surface-elevated hover:text-foreground disabled:opacity-50"><Paperclip size={14} /></button>
							{!sendAsNote && needsVipChoice && <button type="button" aria-haspopup="dialog"
								onClick={() => setDismissedIdentityChat(undefined)}
								className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2 text-xs hover:bg-surface-elevated">
								<UserRound size={14} aria-hidden="true" /> {t("Выбрать профиль")}
							</button>}
							{!sendAsNote && chatIdentity.data?.identity && <span className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-lg border border-border px-2 text-xs text-muted">
								<UserRound size={14} aria-hidden="true" />
								<span className="max-w-44 truncate">{chatIdentity.data.identity.name ?? vipIdentity?.name ?? (selectedVipId == null ? t("Основной профиль") : t("VIP-профиль недоступен"))}</span>
							</span>}
							{!sendAsNote && checkIdentity && chatIdentity.isError && <button type="button" onClick={() => void chatIdentity.refetch()} className="text-xs text-danger">{t("Повторить загрузку профиля")}</button>}
							{!sendAsNote && (canTranslate || canUseNativeTranslation) && <label className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-lg border border-border px-2 text-xs text-muted">
								<Languages size={14} className="shrink-0" aria-hidden="true" />
								<select aria-label={t("Язык ответа")} value={replyLanguage} disabled={send.isPending}
									onChange={(event) => {
										const selected = event.target.value;
										if (id != null) onOperatorDraft?.(id, (current) => ({ ...current, replyLanguage: selected }));
										if (send.isError) send.reset();
									}}
									className="min-w-0 max-w-40 bg-surface text-foreground">
									<option value="auto">{t("Авто · язык игрока")}</option>
									<option value="off">{t("Без перевода")}</option>
									{canTranslate && <optgroup label={t("Выбрать язык")}>
											{replyLanguages.map((code) => <option key={code} value={code}>{replyLanguageName(code)}</option>)}
									</optgroup>}
								</select>
							</label>}
							{canWrite && <div ref={bindMenu}>
								<button
									type="button"
									onClick={() => { setSlash(null); setBindSearch(""); setShowBinds(!showBinds); }}
									aria-label={t("Быстрый бинд")}
									title={t("Быстрый бинд")}
									aria-expanded={bindPickerOpen}
									className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1.5 text-[11px] font-medium text-muted hover:text-foreground"
								>
									<MessageSquareText size={12} /> <span className="chat-binds-caption">{t("Быстрый бинд")}</span>
								</button>
								{bindPickerOpen && (
									<div className="chat-popover absolute bottom-full left-2.5 z-30 mb-1 w-[360px] rounded-xl border border-border bg-surface p-2 shadow-xl">
										{showBinds ? <input
											value={bindSearch}
											onChange={(event) => setBindSearch(event.target.value)}
											placeholder={t("Найти бинд…")}
											className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs outline-none focus:border-accent"
										/> : <p className="px-2 py-1 text-xs font-medium">{t("Быстрые бинды")}</p>}
										<div className="my-2 flex gap-1">
											{languages.map((item) => (
												<button
													key={item.id}
													type="button"
													onClick={() => onLanguage(item.id)}
													className={`rounded px-2 py-1 text-[11px] ${language === item.id ? "bg-accent/15 text-accent" : "text-muted hover:bg-surface-elevated"}`}
												>
													{item.label}
												</button>
											))}
										</div>
										{/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: the label is only set together with role="listbox" in slash mode. */}
										<div id={bindOptionsId} role={slash ? "listbox" : undefined} aria-label={slash ? t("Быстрые бинды") : undefined} className="max-h-52 overflow-y-auto">
											{filteredBinds.length ? (
												filteredBinds.map((bind, index) => (
													// biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-selected is only set together with role="option" in slash mode.
													<button
														key={bind.id}
														id={`${bindOptionsId}-${index}`}
														type="button"
														role={slash ? "option" : undefined}
														aria-selected={slash ? selectedBindIndex === index : undefined}
														onClick={() => insertBind(bind)}
														className="block w-full rounded-lg px-2.5 py-2 text-left aria-selected:bg-surface-elevated hover:bg-surface-elevated"
													>
														<span className="block truncate text-xs font-medium">
															{getBindTitle(bind, language)}
														</span>
														<span className="mt-0.5 block truncate text-[11px] text-muted">
															{getBindTranslation(bind, language)?.content}
														</span>
													</button>
												))
											) : (
												<p className="p-3 text-xs text-muted">
													{t("Бинды не найдены")}
												</p>
											)}
										</div>
									</div>
								)}
							</div>}
						</div>
						<div className="ml-auto flex items-center gap-2">
							<span className="chat-send-hint hidden text-[11px] text-muted sm:block">
								{t("Enter · Shift+Enter — перенос")}
							</span>
							<button
								type="button"
								aria-label={sendAsNote ? t("Отправить заметку команде") : t("Отправить игроку")}
								title={sendAsNote ? t("Отправить заметку команде") : t("Отправить игроку")}
								disabled={Boolean(slash) || (!text.trim() && !selectedFiles.length) || send.isPending || (!sendAsNote && vipReplyBlocked)}
								onClick={submitMessage}
								className="inline-flex h-8 items-center gap-2 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-foreground disabled:opacity-50"
							>
								<Send size={13} />
								<span className="chat-send-caption">{send.isPending ? (send.variables.replyLanguage !== "off" && send.variables.draft.text.trim() ? t("Переводим и отправляем…") : t("Отправляем…")) : sendAsNote ? t("Отправить команде") : t("Отправить игроку")}</span>
							</button>
						</div>
					</div>
					</>}
					<ErrorToast message={attachmentError} />
					<ErrorToast message={send.isError ? send.error instanceof Error ? send.error.message : t("Не удалось отправить") : undefined} />
				</footer> : readOnly || inactive ? null : <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border px-4 py-3 text-xs text-muted">
					<span>{canTake ? t("Возьмите диалог, чтобы ответить игроку.") : t("Диалог доступен для просмотра.")}</span>
					{canTake && <button type="button" disabled={takeDisabled || take.isPending} onClick={() => { if (onTake) onTake(id); else take.mutate(); }} className="rounded-md bg-accent px-3 py-2 font-medium text-accent-foreground disabled:opacity-50">{t("Взять в работу")}</button>}
				</footer>}
			</div>
			{visible && contextVisible && (
				<>
				<div className="chat-pane-divider chat-thread-customer-resize"><ResizeHandle label={t("Изменить ширину карточки клиента")} value={customerWidth} min={200} max={420} fromEnd onResize={setCustomerWidth} /></div>
				<aside aria-label={showCustomer ? t("Карточка игрока") : t("Действия с диалогом")} onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) closeCustomer(); }} style={{ "--chat-context-width": `${customerWidth}px` } as CSSProperties} className="chat-thread-customer supportos-scroll absolute inset-y-0 right-0 z-30 max-w-full shrink-0 overflow-y-auto border-l border-border bg-surface p-3 shadow-xl">
					<div className="sticky top-0 z-10 -mx-3 -mt-3 mb-3 space-y-1.5 border-b border-border bg-surface px-3 py-2">
					<div className="flex items-center justify-between gap-2">
						<h3 className="text-sm font-semibold">{showCustomer ? t("Карточка игрока") : t("Действия с диалогом")}</h3>
						<button
							ref={customerClose}
							type="button"
							aria-label={showCustomer ? t("Закрыть карточку игрока") : t("Закрыть действия с диалогом")}
							onClick={closeCustomer}
							className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-elevated hover:text-foreground"
						>
							<X size={13} />
						</button>
					</div>
					{canWrite && <fieldset className="chat-menu-tabs grid min-w-0 grid-cols-2">
						<legend className="sr-only">{t("Контекст диалога")}</legend>
						<button type="button" aria-pressed={showCustomer} onClick={() => setContextTab("player")}>{t("Игрок")}</button>
						<button type="button" aria-pressed={!showCustomer} onClick={() => setContextTab("actions")}>{t("Диалог")}</button>
					</fieldset>}
					</div>
					{!showCustomer && canWrite ? <>
						<ErrorToast message={editError ? editError.message : undefined} />
						<ConversationActions key={tagPickerRequest} openTagPicker={tagPickerRequest > 0} conversation={conversation} agents={agents} teams={teams} labels={tagsForProject(labels, tagScope)} visibleTags={tags}
							pending={{ agent: assign.isPending, team: assignTeam.isPending, priority: priority.isPending, status: status.isPending, tags: tagMutation.isPending }}
							onAgent={assign.mutate} onTeam={assignTeam.mutate} onPriority={priority.mutate} onStatus={(value) => value.status === "resolved" && !value.snoozedUntil ? resolveChat() : status.mutate(value)} onTags={tagMutation.mutate} />
					</> : <>
					<div className="mb-3 flex flex-col items-center rounded-xl border border-border bg-surface p-3 text-center">
						<div className="grid size-12 place-items-center rounded-full border border-border bg-surface-elevated text-sm font-semibold">
							{initials(currentContact?.name ?? undefined)}
						</div>
						<div className="mt-2 w-full truncate text-sm font-semibold">
							{currentContact?.name || t("Без имени")}
						</div>
						<div className="w-full truncate text-[11px] text-muted">
							{currentContact?.email || t("Email не указан")}
						</div>
					</div>
					<div className="space-y-3 text-xs">
						{canWrite && id != null && contact.data && <ChatContactEditor key={contact.data.id} contact={contact.data} conversationId={id} />}
						<BackofficeCard email={currentContact?.email} login={playerLogin} project={project} />
						<Info label={t("Логин игрока")} value={playerLogin} />
						<Info label={t("Общая сумма депозитов")} value={totalDeposit} />
						<Info label={t("Теги депозитов")} value={playerDepositTags.join(" · ")} />
						{currentContact?.identifier !== playerLogin && <Info label={t("Идентификатор игрока")} value={currentContact?.identifier} />}
						<Info label={t("Телефон")} value={currentContact?.phone_number} />
						<Info label={t("ID контакта")} value={String(contactId ?? "")} />
						<section className="space-y-2 rounded-lg border border-border p-2.5">
							<h4 className="font-semibold">{t("Источник обращения")}</h4>
							<Info label={t("Проект")} value={project ?? (conversation?.inbox_id ? t("Источник #{inbox_id}", { inbox_id: conversation.inbox_id }) : t("Не определён"))} />
							<Info label={visitor?.page ? t("Страница входа") : t("Сайт проекта")} value={visitor?.page ?? source?.website_url} />
							<Info label="IP" value={visitor?.ip ?? t("Не передан")} />
							<Info label={t("Локация")} value={[visitor?.city, visitor?.country].filter(Boolean).join(", ")} />
							<Info label={t("Устройство")} value={[visitor?.device, visitor?.platform, visitor?.browser].filter(Boolean).join(" · ")} />
						</section>
						{crmUrl && <a href={crmUrl} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2 rounded-lg border border-border px-2 py-2 font-medium hover:bg-surface-elevated"><ExternalLink size={13} /> {t("Открыть CRM проекта")}</a>}
						<section className="space-y-1.5 rounded-lg border border-border p-2.5">
							<h4 className="font-semibold">{t("Предыдущие диалоги")}</h4>
							{history.isPending && contactId && <LoadingState message={t("Загрузка…")} />}
							{history.isError && <p className="text-muted">{t("История недоступна")}</p>}
							{history.data?.payload.length === 0 && <p className="text-muted">{t("Нет доступных диалогов")}</p>}
							{history.data?.payload.map((chat) => (
								<button key={chat.id} type="button" onClick={() => onOpenRelated(chat.id)} className="flex w-full justify-between gap-2 rounded px-1.5 py-1 text-left hover:bg-surface-elevated">
									<span className="min-w-0 truncate">#{chat.id} · {inboxes.find((box) => box.id === chat.inbox_id)?.name ?? t("Проект")}</span>
									<span className="shrink-0 text-muted">{chat.status === "resolved" ? t("Завершён") : chat.status === "snoozed" ? t("Отложен") : chat.status === "pending" ? t("Ожидает") : t("Открыт")}</span>
								</button>
							))}
						</section>
						<Info
							label={t("Ответственный")}
							value={conversation?.meta?.assignee?.name}
						/>
						<CustomFieldsEditor
							conversationId={id}
							contactId={contactId}
							conversationValues={conversation?.custom_attributes ?? {}}
							contactValues={currentContact?.custom_attributes ?? {}}
							canEdit={canWrite}
						/>
					</div>
					{canWrite && <div className="mt-4 border-t border-border pt-3">
						<button
							type="button"
							disabled={!contactId || block.isPending}
							onClick={() => setConfirmBlock(true)}
							className={`inline-flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[11px] ${currentContact?.blocked ? "border-amber-500/30 chat-text-warning" : "border-red-500/20 chat-text-danger hover:bg-red-500/5"}`}
						>
							<Ban size={13} />
							{currentContact?.blocked
								? t("Разблокировать игрока")
								: t("Заблокировать игрока")}
						</button>
						{confirmBlock && (
							<div className="mt-2 rounded-lg border border-border bg-background p-2">
								<p className="text-[11px] text-muted">
									{currentContact?.blocked
										? t("Снять блокировку с игрока?")
										: t("Заблокировать игрока в Chatwoot?")}
								</p>
								<div className="mt-2 flex gap-1">
									<button
										type="button"
										onClick={() => setConfirmBlock(false)}
										className="flex-1 rounded border border-border px-2 py-1 text-[11px]"
									>
										{t("Отмена")}
									</button>
									<button
										type="button"
										onClick={() => block.mutate(!currentContact?.blocked)}
										className="flex-1 rounded bg-red-500/15 px-2 py-1 text-[11px] chat-text-danger"
									>
										{t("Подтвердить")}
									</button>
								</div>
							</div>
						)}
					</div>}
					</>}
				</aside>
				</>
			)}
		</section>
	);
}

function CustomFieldsEditor({ conversationId, contactId, conversationValues, contactValues, canEdit }: {
	conversationId: number;
	contactId?: number;
	conversationValues: Record<string, unknown>;
	contactValues: Record<string, unknown>;
	canEdit: boolean;
}) {
	const conversationFields = useQuery({
		queryKey: ["chatwoot", "custom-attributes", 0],
		queryFn: () => chatwootService.customAttributes(0),
	});
	const contactFields = useQuery({
		queryKey: ["chatwoot", "custom-attributes", 1],
		queryFn: () => chatwootService.customAttributes(1),
	});
	const chats = conversationFields.data?.payload ?? [];
	const contacts = contactFields.data?.payload ?? [];
	if (!conversationFields.isLoading && !contactFields.isLoading && chats.length === 0 && contacts.length === 0) return null;
	return (
		<div className="space-y-3 border-t border-border pt-3">
			<h4 className="text-[11px] font-semibold">{t("Пользовательские поля")}</h4>
			{conversationFields.isError || contactFields.isError ? <p className="text-[11px] chat-text-danger">{t("Не удалось загрузить поля Chatwoot")}</p> : null}
			{conversationFields.isLoading || contactFields.isLoading ? <p className="text-[11px] text-muted">{t("Загружаем поля…")}</p> : null}
			{chats.length > 0 && <div className="space-y-2"><p className="text-[11px] uppercase tracking-wide text-muted">{t("Диалог")}</p>{chats.map((field) => <CustomFieldValue key={field.id} definition={field} value={conversationValues[field.attribute_key]} subjectId={conversationId} conversationId={conversationId} canEdit={canEdit} />)}</div>}
			{contacts.length > 0 && <div className="space-y-2"><p className="text-[11px] uppercase tracking-wide text-muted">{t("Игрок")}</p>{contacts.map((field) => <CustomFieldValue key={field.id} definition={field} value={contactValues[field.attribute_key]} subjectId={contactId} conversationId={conversationId} contactId={contactId} canEdit={canEdit} />)}</div>}
		</div>
	);
}

function CustomFieldValue({ definition, value, subjectId, conversationId, contactId, canEdit }: {
	definition: ChatwootCustomAttributeDefinition;
	value: unknown;
	subjectId?: number;
	conversationId?: number;
	contactId?: number;
	canEdit: boolean;
}) {
	const client = useQueryClient();
	const [draft, setDraft] = useState(value == null ? "" : String(value));
	useEffect(() => setDraft(value == null ? "" : String(value)), [value]);
	const save = useMutation({
		mutationFn: () => {
			if (!subjectId) throw new Error(t("Не найден контакт или диалог"));
			let normalized: string | number | boolean | null = draft.trim() || null;
			if (definition.attribute_display_type === 7) normalized = draft === "true";
			else if ([1, 2, 3].includes(definition.attribute_display_type) && normalized != null) {
				const number = Number(normalized);
				if (!Number.isFinite(number)) throw new Error(t("Введите корректное число"));
				normalized = number;
			}
			return chatwootService.setCustomAttributeValues({
				conversationId, contactId,
				attributes: { [definition.attribute_key]: normalized },
			});
		},
		onSuccess: async () => {
			await Promise.all([
				client.invalidateQueries({ queryKey: ["chatwoot", "conversation", conversationId] }),
				client.invalidateQueries({ queryKey: ["chatwoot", "contact", contactId] }),
			]);
		},
	});
	const fieldId = useId();
	const className = "h-8 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 text-[11px] outline-none focus:border-accent/60 disabled:opacity-60";
	const type = definition.attribute_display_type;
	return (
		<div className="min-w-0">
			<label htmlFor={fieldId} className="mb-1 block truncate text-[11px] text-muted" title={definition.attribute_description ?? undefined}>{definition.attribute_display_name}</label>
			<div className="flex min-w-0 items-center gap-1.5">
				{type === 7 ? <select id={fieldId} disabled={!canEdit} value={draft || "false"} onChange={(event) => setDraft(event.target.value)} className={className}><option value="false">{t("Нет")}</option><option value="true">{t("Да")}</option></select> : type === 6 ? <select id={fieldId} disabled={!canEdit} value={draft} onChange={(event) => setDraft(event.target.value)} className={className}><option value="">{t("Не выбрано")}</option>{(definition.attribute_values ?? []).map((option) => <option key={option} value={option}>{option}</option>)}</select> : <input id={fieldId} disabled={!canEdit} type={type === 5 ? "date" : [1, 2, 3].includes(type) ? "number" : type === 4 ? "url" : "text"} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={t("Не заполнено")} className={className} />}
				{canEdit && draft !== (value == null ? (type === 7 ? "false" : "") : String(value)) && <button type="button" disabled={save.isPending} onClick={() => save.mutate()} className="shrink-0 rounded-md border border-border px-2 py-1.5 text-[11px] hover:bg-surface-elevated disabled:opacity-50">{save.isPending ? "…" : t("Сохранить")}</button>}
			</div>
			<ErrorToast message={save.isError ? save.error instanceof Error ? save.error.message : t("Не удалось сохранить") : undefined} />
		</div>
	);
}

function Info({ label, value }: { label: string; value?: string | null }) {
	if (!value) return null;
	return (
		<div>
			<div className="text-[11px] text-muted">{label}</div>
			<div className="mt-0.5 break-all text-[11px]">{value}</div>
		</div>
	);
}
function SetupCard({
	error,
	onRetry,
}: {
	error?: string;
	onRetry: () => void;
}) {
	return (
		<div className="flex h-full min-h-[420px] items-center justify-center bg-background p-6 text-foreground">
			<div className="w-full max-w-lg rounded-2xl border border-border bg-surface p-6 shadow-xl">
				<div className="grid size-11 place-items-center rounded-xl border border-border bg-background text-accent">
					<MessageCircle size={20} />
				</div>
				<h1 className="mt-4 text-lg font-semibold">{t("Подключение Chatwoot")}</h1>
				<p className="mt-1 text-sm leading-relaxed text-muted">
					{t("Добавьте серверные переменные окружения в локальный `.env` и в Vercel.")}
				</p>
				<div className="my-4 space-y-2 rounded-xl border border-border bg-background p-3 font-mono text-xs">
					<div>CHATWOOT_BASE_URL=https://…</div>
					<div>CHATWOOT_ACCOUNT_ID=…</div>
					<div>CHATWOOT_ACCESS_TOKEN=…</div>
				</div>
				<p className="text-xs leading-relaxed text-muted">
					{t("Токен используется только сервером SupportOS. Для личного назначения почта агента Chatwoot должна совпадать с почтой SupportOS.")}
				</p>
				<ErrorToast message={error} />
				<button
					type="button"
					onClick={onRetry}
					className="mt-5 inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-background px-3 text-sm font-medium hover:bg-surface-elevated"
				>
					<RefreshCw size={14} /> {t("Проверить подключение")}
				</button>
			</div>
		</div>
	);
}
