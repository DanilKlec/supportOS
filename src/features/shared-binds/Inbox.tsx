import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
	Bell,
	BellRing,
	BookOpen,
	CheckCheck,
	Mail,
	Megaphone,
	MessagesSquare,
	Play,
	Settings2,
	Ticket,
	Trash2,
	Upload,
	UserPlus,
	Volume2,
} from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { Button, IconButton, Input, Select, Textarea } from "@/components/ui";
import { LoadingState } from "@/components/ui/LoadingState";
import { useMailNotificationPreference } from "@/features/mail/useMailNotificationPreference";
import {
	type ActivityNotice,
	markNotificationsRead,
	openNotificationCenterEvent,
	useNotificationProfile,
} from "@/features/notifications/notification-feed";
import {
	type CustomSoundError,
	defaultSoundChoices,
	enableAudio,
	playNotificationSound,
	removeCustomSound,
	type SoundPreset,
	saveCustomSound,
	soundPresetLabel,
	soundPresets,
	soundSources,
	useCustomSound,
	useNotificationSound,
	useSoundChoices,
} from "@/features/notifications/notification-sound";
import {
	publishTeamNotice,
	type TeamNotice,
	type TeamNoticeDraft,
	teamNoticesKey,
	useTeamNotices,
} from "@/features/notifications/team-notices";
import { sharedBindsService } from "@/services/shared-binds.service";
import { BaseModal } from "@/shared/modals/BaseModal";
import { useKnowledgeStore } from "@/store";
import { can } from "../../../shared/access.js";
import { canPublishTeamNotice } from "../../../shared/notification-access.js";
import { type InboxItem, inboxItems } from "./inbox-items";
import { useWorkspaceSharedBinds } from "./useWorkspaceSharedBinds";
import "./notification-center.css";
import { localeTag, t } from "@/shared/i18n";

type MaterialProfile = { baseline: Record<string, string>; read: string[] };
// Retain existing material baselines and read marks when upgrading the inbox.
const useMaterialInbox = create<{
	profiles: Record<string, MaterialProfile>;
	init: (id: string, baseline: Record<string, string>) => void;
}>()(
	persist(
		(set) => ({
			profiles: {},
			init: (id, baseline) =>
				set((state) =>
					state.profiles[id]
						? state
						: {
								profiles: { ...state.profiles, [id]: { baseline, read: [] } },
							},
				),
		}),
		{ name: "supportos:inbox:v1" },
	),
);

type TeamItem = {
	source: "team";
	key: string;
	title: string;
	stamp: string;
	notice: TeamNotice;
};
type MaterialItem = InboxItem & { source: "material" };
type CenterItem = TeamItem | MaterialItem | ActivityNotice;
const sources = {
	chat: { label: t("Чаты"), icon: MessagesSquare },
	mail: { label: t("Почта"), icon: Mail },
	ticket: { label: t("Тикеты"), icon: Ticket },
	team: { label: t("Команда"), icon: Megaphone },
	material: { label: t("Материалы"), icon: BookOpen },
} as const;
const soundRows = {
	chat: { label: t("Сообщение в чате"), icon: MessagesSquare },
	assign: { label: t("Назначен чат"), icon: UserPlus },
	mail: sources.mail,
	ticket: sources.ticket,
	team: sources.team,
} as const;
const filters = ["all", "chat", "mail", "ticket", "team", "material"] as const;
const timeFormat = new Intl.DateTimeFormat(localeTag(), {
	dateStyle: "short",
	timeStyle: "short",
});

export function Inbox({ onLibraryDemand }: { onLibraryDemand?: () => void }) {
	const [open, setOpen] = useState(false);
	const { user, common, branches } = useWorkspaceSharedBinds({ enabled: open });
	const canReadMaterials = can(user?.access, "binds.read");
	const userId = can(user?.access, "work") ? user?.id : undefined;
	const navigate = useNavigate();
	const client = useQueryClient();
	const profile = useNotificationProfile(userId);
	const team = useTeamNotices(userId);
	const [sound, setSound] = useNotificationSound();
	const [soundChoice, setSoundChoice] = useSoundChoices();
	const custom = useCustomSound();
	const customInput = useRef<HTMLInputElement>(null);
	const [customError, setCustomError] = useState<CustomSoundError | null>(null);
	const [mailEnabled, setMailEnabled] = useMailNotificationPreference(userId);
	const [permission, setPermission] = useState(() =>
		typeof Notification === "undefined" ? null : Notification.permission,
	);
	const materialProfile = useMaterialInbox((state) =>
		userId ? state.profiles[userId] : undefined,
	);
	const results = useQuery({
		queryKey: ["proposal-results", userId],
		queryFn: () => sharedBindsService.proposalResults(),
		enabled: Boolean(userId) && canReadMaterials,
		staleTime: 30000,
		refetchInterval: 30000,
	});
	const [filter, setFilter] = useState<(typeof filters)[number]>("all");
	const [unreadOnly, setUnreadOnly] = useState(false);
	const [settings, setSettings] = useState(false);
	const [composing, setComposing] = useState(false);
	const [title, setTitle] = useState("");
	const [message, setMessage] = useState("");
	const formId = useId();
	const draft = useRef<TeamNoticeDraft | undefined>(undefined);
	const [busy, setBusy] = useState("");
	const [error, setError] = useState("");
	const publish = useMutation({
		mutationFn: publishTeamNotice,
		onSuccess: ({ notice }) => {
			client.setQueryData<{ notices: TeamNotice[] }>(
				teamNoticesKey(userId),
				(previous) => ({
					notices: [
						notice,
						...(previous?.notices ?? []).filter(({ id }) => id !== notice.id),
					].slice(0, 100),
				}),
			);
			setTitle("");
			setMessage("");
			draft.current = undefined;
			setComposing(false);
			setFilter("team");
			setUnreadOnly(false);
		},
	});

	useEffect(() => {
		if (userId && canReadMaterials && common.data && !materialProfile)
			useMaterialInbox
				.getState()
				.init(
					userId,
					Object.fromEntries(
						common.data.map((bind) => [bind.id, bind.updatedAt]),
					),
				);
	}, [userId, canReadMaterials, common.data, materialProfile]);
	useEffect(() => {
		if (!userId) return;
		const show = (event: Event) => {
			if (canReadMaterials) onLibraryDemand?.();
			if (event instanceof CustomEvent && event.detail?.settings === true)
				setSettings(true);
			setOpen(true);
		};
		window.addEventListener(openNotificationCenterEvent, show);
		return () => window.removeEventListener(openNotificationCenterEvent, show);
	}, [userId, canReadMaterials, onLibraryDemand]);
	if (!userId) return null;

	const teamItems: TeamItem[] = (team.data?.notices ?? []).map((notice) => ({
		key: `team:${notice.id}`,
		title: notice.title,
		source: "team",
		stamp: notice.created_at,
		notice,
	}));
	const updates =
		canReadMaterials && materialProfile
			? inboxItems(
					common.data ?? [],
					branches.data?.incoming ?? [],
					materialProfile.baseline,
				)
			: [];
	const materials: MaterialItem[] = [
		...updates,
		...(canReadMaterials ? (results.data ?? []) : []).map((result) => ({
			key: `proposal:${result.id}:${result.status}`,
			sourceId: result.sourceId,
			branch: result.status === "accepted" ? "main" : "mine",
			title: result.title,
			description:
				result.status === "accepted"
					? t("Ваше предложение принято и опубликовано")
					: t("Ваше предложение отклонено"),
			stamp: result.resolvedAt,
		})),
	].map((item) => ({ ...item, source: "material" }));
	const read = new Set([...profile.read, ...(materialProfile?.read ?? [])]);
	const isUnread = (item: CenterItem) =>
		!read.has(item.key) && !(item.source === "team" && item.notice.own);
	const items: CenterItem[] = [
		...profile.items,
		...teamItems,
		...materials,
	].sort((a, b) => b.stamp.localeCompare(a.stamp));
	const unread = items.filter(isUnread);
	const visible = (unreadOnly ? unread : items).filter(
		(item) => filter === "all" || filter === item.source,
	);
	const materialError =
		canReadMaterials && (common.error || branches.error || results.error);
	const loading =
		team.isLoading ||
		(canReadMaterials && (common.isLoading || branches.isLoading));

	const show = async (item: CenterItem) => {
		setError("");
		setBusy(item.key);
		try {
			if (item.source === "material") {
				await sharedBindsService.branchAction("choose", {
					sourceId: item.sourceId,
					branch: item.branch,
				});
				await client.invalidateQueries({ queryKey: ["bind-branches", userId] });
				const state = useKnowledgeStore.getState();
				const target = state.remoteBinds.find(
					(bind) =>
						bind.sourceBindId === item.sourceId || bind.id === item.sourceId,
				);
				if (!target)
					throw new Error(t("Бинд больше недоступен. Обновите уведомления."));
				state.openBind(target.id);
				await navigate({ to: "/binds" });
			} else if (item.source === "chat") {
				await navigate({
					to: "/inbox",
					state: { workspaceSearch: { chatId: item.conversationId } },
				});
			} else if (item.source === "ticket") {
				await navigate({
					to: "/tickets",
					state: { workspaceSearch: { ticketId: item.ticketId } },
				});
			} else if (item.source === "mail") {
				await navigate({
					to: "/mail",
					state: { workspaceSearch: { mailboxId: item.mailboxId } },
				});
			}
			markNotificationsRead(userId, [item.key]);
			setOpen(false);
		} catch (cause) {
			setError(
				cause instanceof Error
					? cause.message
					: t("Не удалось открыть уведомление."),
			);
		} finally {
			setBusy("");
		}
	};
	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const subject = title.trim();
		const body = message.trim();
		if (
			!subject ||
			!body ||
			publish.isPending ||
			!canPublishTeamNotice(user?.access)
		)
			return;
		if (draft.current?.title !== subject || draft.current.message !== body) {
			draft.current = {
				id: crypto.randomUUID(),
				title: subject,
				message: body,
			};
		}
		publish.mutate(draft.current);
	};

	return (
		<>
			<IconButton
				label={t("Уведомления: {length} непрочитанных", {
					length: unread.length,
				})}
				title={t("Уведомления")}
				aria-haspopup="dialog"
				aria-expanded={open}
				onClick={() => {
					if (canReadMaterials) onLibraryDemand?.();
					setOpen(true);
				}}
				variant="ghost"
				className="relative"
			>
				<Bell size={18} strokeWidth={1.6} aria-hidden="true" />
				{unread.length > 0 && (
					<span className="notification-count" aria-hidden="true">
						{unread.length > 99 ? "99+" : unread.length}
					</span>
				)}
			</IconButton>
			{open && (
				<BaseModal
					title={t("Уведомления")}
					onClose={() => setOpen(false)}
					size="lg"
					closeDisabled={Boolean(busy) || publish.isPending}
				>
					<div className="notification-center">
						<div className="notification-overview">
							<div className="notification-overview-icon">
								<BellRing size={24} aria-hidden="true" />
							</div>
							<div className="min-w-0 flex-1">
								<strong>{t("Непрочитанные")}</strong>
								<p>{unread.length}</p>
							</div>
							<IconButton
								label={t("Настройки уведомлений")}
								aria-expanded={settings}
								onClick={() => setSettings((value) => !value)}
								variant="ghost"
							>
								<Settings2 size={18} aria-hidden="true" />
							</IconButton>
						</div>
						{settings && (
							<section
								className="notification-settings"
								aria-label={t("Настройки уведомлений")}
							>
								<label>
									<input
										type="checkbox"
										checked={sound}
										onChange={(event) => setSound(event.target.checked)}
									/>{" "}
									{t("Звуковой сигнал")}
								</label>
								<div
									className="notification-sounds"
									role="group"
									aria-label={t("Звуки уведомлений")}
									data-off={sound ? undefined : ""}
								>
									{soundSources.map((source) => {
										const { label, icon: Icon } = soundRows[source];
										const id = `${formId}-sound-${source}`;
										return (
											<div key={source} className="notification-sound-row">
												<label htmlFor={id}>
													<Icon size={15} aria-hidden="true" />
													{label}
												</label>
												<Select
													id={id}
													value={soundChoice[source]}
													disabled={!sound}
													onChange={(event) => {
														setSoundChoice({
															[source]: event.target.value as SoundPreset,
														});
														void enableAudio().then(() =>
															playNotificationSound(source),
														);
													}}
												>
													{soundPresets
														.filter(
															(preset) =>
																preset !== "custom" ||
																custom ||
																soundChoice[source] === "custom",
														)
														.map((preset) => (
															<option key={preset} value={preset}>
																{soundPresetLabel(preset)}
															</option>
														))}
												</Select>
												<IconButton
													label={t("Прослушать: {source}", {
														source: label,
													})}
													size="small"
													variant="ghost"
													disabled={!sound || soundChoice[source] === "none"}
													onClick={() =>
														void enableAudio().then(() =>
															playNotificationSound(source),
														)
													}
												>
													<Play size={15} aria-hidden="true" />
												</IconButton>
											</div>
										);
									})}
									<div className="notification-sound-row">
										<label htmlFor={`${formId}-volume`}>
											<Volume2 size={15} aria-hidden="true" />
											{t("Громкость")}
										</label>
										<input
											id={`${formId}-volume`}
											type="range"
											min={0}
											max={100}
											step={5}
											value={soundChoice.volume}
											disabled={!sound}
											onChange={(event) =>
												setSoundChoice({ volume: Number(event.target.value) })
											}
											onPointerUp={() =>
												void enableAudio().then(() => playNotificationSound())
											}
											onKeyUp={() =>
												void enableAudio().then(() => playNotificationSound())
											}
										/>
										<output htmlFor={`${formId}-volume`}>
											{soundChoice.volume}%
										</output>
									</div>
									<div className="notification-sound-custom">
										<span className="min-w-0 truncate">
											{custom
												? t("Свой звук: {name}", { name: custom.name })
												: t(
														"Можно загрузить свой звук: MP3, WAV или M4A до 512 КБ.",
													)}
										</span>
										<input
											ref={customInput}
											type="file"
											accept="audio/*"
											hidden
											onChange={(event) => {
												const file = event.target.files?.[0];
												event.target.value = "";
												if (!file) return;
												void saveCustomSound(file).then((error) => {
													setCustomError(error);
													if (error && error !== "storage") return;
													setSoundChoice({
														chat: "custom",
														assign: "custom",
														mail: "custom",
														ticket: "custom",
														team: "custom",
													});
													void enableAudio().then(() =>
														playNotificationSound("chat"),
													);
												});
											}}
										/>
										<Button
											size="small"
											variant="ghost"
											disabled={!sound}
											onClick={() => customInput.current?.click()}
										>
											<Upload size={15} aria-hidden="true" />{" "}
											{custom ? t("Заменить") : t("Загрузить звук")}
										</Button>
										{custom && (
											<IconButton
												label={t("Удалить свой звук")}
												size="small"
												variant="ghost"
												onClick={() => {
													removeCustomSound();
													setCustomError(null);
													setSoundChoice(
														Object.fromEntries(
															soundSources
																.filter(
																	(source) => soundChoice[source] === "custom",
																)
																.map((source) => [
																	source,
																	defaultSoundChoices[source],
																]),
														),
													);
												}}
											>
												<Trash2 size={15} aria-hidden="true" />
											</IconButton>
										)}
										{customError && (
											<p role="alert">
												{customError === "too-large"
													? t("Файл больше 512 КБ. Выберите звук покороче.")
													: customError === "not-audio"
														? t("Этот файл не удалось воспроизвести как звук.")
														: t(
																"Браузер не дал сохранить звук: он будет работать до перезагрузки страницы.",
															)}
											</p>
										)}
									</div>
								</div>
								<label>
									<input
										type="checkbox"
										checked={mailEnabled}
										onChange={(event) => setMailEnabled(event.target.checked)}
									/>{" "}
									{t("Уведомления о письмах")}
								</label>
								{permission === "default" && (
									<Button
										size="small"
										variant="ghost"
										onClick={() =>
											void Notification.requestPermission()
												.then(setPermission)
												.catch(() => undefined)
										}
									>
										{t("Включить уведомления браузера")}
									</Button>
								)}
								{permission === "granted" && (
									<p>{t("Уведомления браузера включены.")}</p>
								)}
								{permission === "denied" && (
									<p>
										{t(
											"Уведомления браузера можно разрешить в настройках сайта.",
										)}
									</p>
								)}
							</section>
						)}
						<div className="notification-toolbar">
							<Button
								size="small"
								variant="ghost"
								aria-pressed={unreadOnly}
								onClick={() => setUnreadOnly((value) => !value)}
							>
								{t("Только непрочитанные")}
							</Button>
							<Button
								size="small"
								variant="ghost"
								disabled={unread.length === 0}
								onClick={() =>
									markNotificationsRead(
										userId,
										unread.map(({ key }) => key),
									)
								}
							>
								<CheckCheck size={15} aria-hidden="true" /> {t("Прочитать всё")}
							</Button>
							{canPublishTeamNotice(user?.access) && !composing && (
								<Button
									size="small"
									variant="primary"
									onClick={() => {
										publish.reset();
										setComposing(true);
									}}
								>
									<Megaphone size={15} aria-hidden="true" /> {t("Объявление")}
								</Button>
							)}
						</div>
						{composing && canPublishTeamNotice(user?.access) && (
							<form className="notification-compose" onSubmit={submit}>
								<h3>{t("Объявление для команды")}</h3>
								<label htmlFor={`${formId}-title`}>
									{t("Заголовок")}
									<Input
										id={`${formId}-title`}
										value={title}
										maxLength={120}
										required
										onChange={(event) => setTitle(event.target.value)}
									/>
								</label>
								<label htmlFor={`${formId}-message`}>
									{t("Сообщение")}
									<Textarea
										id={`${formId}-message`}
										value={message}
										maxLength={2000}
										required
										rows={4}
										onChange={(event) => setMessage(event.target.value)}
									/>
								</label>
								{publish.isError && (
									<p role="alert" className="text-danger">
										{publish.error.message}
									</p>
								)}
								<div className="notification-toolbar">
									<Button
										size="small"
										variant="ghost"
										disabled={publish.isPending}
										onClick={() => setComposing(false)}
									>
										{t("Отмена")}
									</Button>
									<Button
										type="submit"
										size="small"
										variant="primary"
										disabled={!title.trim() || !message.trim()}
										loading={publish.isPending}
									>
										{t("Отправить команде")}
									</Button>
								</div>
							</form>
						)}
						<fieldset className="notification-filters">
							<legend className="sr-only">{t("Источник уведомлений")}</legend>
							{filters
								.filter((id) => id !== "material" || canReadMaterials)
								.map((id) => (
									<button
										key={id}
										type="button"
										aria-pressed={id === filter}
										onClick={() => setFilter(id)}
									>
										{id === "all" ? t("Все") : sources[id].label}
									</button>
								))}
						</fieldset>
						{error && (
							<p role="alert" className="text-sm text-danger">
								{error}
							</p>
						)}
						{(team.isError || materialError) && (
							<p className="notification-loading">
								{team.isError
									? t("Объявления команды временно недоступны.")
									: t("Материалы временно недоступны.")}{" "}
								<button
									type="button"
									className="underline"
									onClick={() => {
										if (team.isError) void team.refetch();
										if (materialError) {
											void common.refetch();
											void branches.refetch();
											void results.refetch();
										}
									}}
								>
									{t("Обновить")}
								</button>
							</p>
						)}
						<div className="notification-stream supportos-scroll">
							{visible.map((item) => {
								const Icon = sources[item.source].icon;
								const pending = isUnread(item);
								const stamp = new Date(item.stamp);
								return (
									<article
										key={item.key}
										className="notification-entry"
										data-unread={pending}
									>
										<span
											className="notification-entry-icon"
											data-source={item.source}
										>
											<Icon size={17} aria-hidden="true" />
										</span>
										<div className="notification-entry-content">
											<div className="notification-entry-meta">
												<span>{sources[item.source].label}</span>
												{!Number.isNaN(stamp.getTime()) && (
													<time dateTime={item.stamp}>
														{timeFormat.format(stamp)}
													</time>
												)}
											</div>
											<h3>{item.title}</h3>
											{item.source === "team" && (
												<>
													<p>{item.notice.message}</p>
													<span className="notification-author">
														{item.notice.author_name}
													</span>
												</>
											)}
											{item.source === "material" && <p>{item.description}</p>}
											{item.source === "chat" && (
												<p>
													{t("Диалог #")}
													{item.conversationId}
												</p>
											)}
											{item.source === "ticket" && item.detail && (
												<p>{item.detail}</p>
											)}
											{item.source === "mail" && item.address && (
												<p>{item.address}</p>
											)}
											<div className="notification-entry-actions">
												{item.source !== "team" && (
													<Button
														size="small"
														variant="secondary"
														disabled={Boolean(busy)}
														onClick={() => void show(item)}
													>
														{busy === item.key
															? t("Открываем…")
															: item.source === "chat"
																? t("Открыть чат")
																: item.source === "mail"
																	? t("Открыть ящик")
																	: item.source === "ticket"
																		? t("Открыть тикет")
																		: t("Открыть бинд")}
													</Button>
												)}
												{pending && (
													<Button
														size="small"
														variant="ghost"
														onClick={() =>
															markNotificationsRead(userId, [item.key])
														}
													>
														{t("Отметить прочитанным")}
													</Button>
												)}
											</div>
										</div>
									</article>
								);
							})}
							{!visible.length && loading && (
								<LoadingState message={t("Загружаем уведомления…")} />
							)}
							{!visible.length && !loading && (
								<p className="notification-empty">
									{unreadOnly
										? t("Новых уведомлений нет")
										: t("Здесь пока пусто")}
								</p>
							)}
						</div>
					</div>
				</BaseModal>
			)}
		</>
	);
}
