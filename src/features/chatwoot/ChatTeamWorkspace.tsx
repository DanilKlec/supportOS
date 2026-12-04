import { useMutation } from "@tanstack/react-query";
import {
	Activity,
	Headphones,
	LoaderCircle,
	MessagesSquare,
	Plus,
	UserRound,
	UsersRound,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
	type ChatwootAgent,
	type ChatwootInbox,
	type ChatwootTeam,
	chatwootService,
} from "@/services/chatwoot.service";
import { t } from "@/shared/i18n";
import { ChatAvatar } from "./ChatAvatar";
import { ChatSearch } from "./ChatFilters";
import { ChatwootCapacityPanel } from "./ChatwootCapacityPanel";

export function TeamWorkspace({
	agents,
	inboxes,
	teams,
	presence,
	currentAgentId,
	canManageChatCapacity,
	canInvite,
	onEditProfile,
	onManageTeams,
	onSetCapacity,
	loading,
	error,
	onRetry,
}: {
	agents: ChatwootAgent[];
	inboxes: ChatwootInbox[];
	teams: ChatwootTeam[];
	presence: Array<{
		chatwoot_agent_id: number;
		accepting: boolean;
		max_active_chats?: number;
		heartbeat_at: string;
	}>;
	currentAgentId?: number;
	canManageChatCapacity: boolean;
	canInvite: boolean;
	onEditProfile: () => void;
	onManageTeams?: () => void;
	onSetCapacity: (agentId: number, maxActiveChats: number) => Promise<void>;
	loading: boolean;
	error?: string;
	onRetry: () => void;
}) {
	const [tab, setTab] = useState<"agents" | "teams">("agents");
	const [search, setSearch] = useState("");
	const [acceptingOnly, setAcceptingOnly] = useState(false);
	const [inviteOpen, setInviteOpen] = useState(false);
	const online = new Map(
		presence
			.filter((item) => Date.now() - Date.parse(item.heartbeat_at) < 90_000)
			.map((item) => [item.chatwoot_agent_id, item]),
	);
	const query = search.trim().toLowerCase();
	const filteredAgents = agents.filter(
		(agent) =>
			(!acceptingOnly || online.get(agent.id)?.accepting) &&
			`${agent.name} ${agent.email ?? ""}`.toLowerCase().includes(query),
	);
	const filteredTeams = teams.filter((team) =>
		team.name.toLowerCase().includes(query),
	);
	return (
		<section
			aria-label={t("Команда чатов")}
			className="chat-secondary-workspace supportos-scroll min-h-0 min-w-0 flex-1 overflow-auto p-2.5 sm:p-6"
		>
			<div className="mx-auto max-w-5xl">
				<div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 sm:gap-3">
					<StatCard
						label={t("Агенты")}
						value={agents.length}
						icon={<UsersRound size={16} />}
					/>
					<StatCard
						label={t("В сети в SupportOS")}
						value={online.size}
						icon={<Activity size={16} />}
					/>
					<StatCard
						label={t("Принимают чаты")}
						value={
							[...online.values()].filter((agent) => agent.accepting).length
						}
						icon={<Headphones size={16} />}
					/>
					<StatCard
						label={t("Команды")}
						value={teams.length}
						icon={<MessagesSquare size={16} />}
					/>
				</div>
				<div className="chat-support-panel mt-3 overflow-hidden sm:mt-5">
					<div className="flex flex-wrap items-center gap-2 border-b border-border p-2.5 sm:p-3">
						<div
							role="group"
							aria-label={t("Справочник команды")}
							className="chat-menu-tabs flex"
						>
							<button
								type="button"
								aria-pressed={tab === "agents"}
								onClick={() => {
									setTab("agents");
									setSearch("");
								}}
							>
								{t("Агенты")}
							</button>
							<button
								type="button"
								aria-pressed={tab === "teams"}
								onClick={() => {
									setTab("teams");
									setSearch("");
								}}
							>
								{t("Команды")}
							</button>
						</div>
						<div className="order-last min-w-0 basis-full sm:order-0 sm:ml-auto sm:max-w-xs sm:flex-1">
							<ChatSearch
								label={
									tab === "agents" ? t("Найти агента") : t("Найти команду")
								}
								placeholder={
									tab === "agents"
										? t("Имя или почта агента")
										: t("Название команды")
								}
								value={search}
								onChange={setSearch}
							/>
						</div>
						{tab === "agents" && (
							<button
								type="button"
								onClick={onEditProfile}
								className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-2 text-xs hover:bg-surface-elevated"
							>
								<UserRound size={13} /> {t("Имя и фото в чате")}
							</button>
						)}
						{tab === "agents" && canInvite && (
							<button
								type="button"
								aria-expanded={inviteOpen}
								onClick={() => setInviteOpen(!inviteOpen)}
								className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-2.5 py-2 text-xs font-semibold text-accent-foreground"
							>
								<Plus size={14} /> {t("Добавить агента")}
							</button>
						)}
						{tab === "teams" && onManageTeams && (
							<button
								type="button"
								onClick={onManageTeams}
								className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-2 text-xs hover:bg-surface-elevated"
							>
								<UsersRound size={14} /> {t("Управлять командами")}
							</button>
						)}
					</div>
					{tab === "agents" && canInvite && inviteOpen && (
						<InviteAgentForm onAdded={onRetry} />
					)}
					{tab === "agents" && (
						<div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs text-muted">
							<label className="chat-team-filter">
								<input
									type="checkbox"
									checked={acceptingOnly}
									onChange={(event) => setAcceptingOnly(event.target.checked)}
								/>{" "}
								{t("Только принимающие")}
							</label>
							<span
								className="shrink-0 tabular-nums"
								title={t("Показано агентов")}
							>
								{filteredAgents.length} / {agents.length}
							</span>
						</div>
					)}
					{tab === "agents"
						? filteredAgents.map((agent) => {
								const state = online.get(agent.id);
								const isOnline = state != null;
								const status =
									state?.accepting && isOnline
										? t("Принимает")
										: isOnline
											? t("В SupportOS")
											: agent.availability_status === "online"
												? t("В Chatwoot")
												: t("Не в сети");
								return (
									<div
										key={agent.id}
										className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2 border-b border-border/70 px-3 py-3 last:border-0 md:flex md:gap-3 md:px-4"
									>
										<div
											className="chat-avatar chat-avatar-small overflow-hidden"
											data-tone={agent.id % 4}
										>
											<ChatAvatar name={agent.name} src={agent.thumbnail} />
										</div>
										<div className="min-w-0 flex-1">
											<div
												className="truncate text-sm font-medium"
												title={agent.name}
											>
												{agent.name}
												{agent.id === currentAgentId && (
													<span className="ml-2 text-[10px] text-accent">
														{t("Вы")}
													</span>
												)}
											</div>
											<div
												className="truncate text-xs text-muted"
												title={agent.email}
											>
												{agent.email || t("Почта не указана")}
											</div>
											{agent.available_name &&
												agent.available_name !== agent.name && (
													<div className="truncate text-xs text-muted">
														{t("В чате ·")} {agent.available_name}
													</div>
												)}
										</div>
										<div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-2">
											<span className="hidden rounded-full bg-background px-2 py-1 text-[11px] text-muted lg:block">
												{agent.role === "administrator"
													? t("Администратор")
													: t("Агент")}
											</span>
											<span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted">
												<i
													className={`size-1.5 rounded-full ${state?.accepting && isOnline ? "bg-emerald-400" : isOnline ? "bg-amber-300" : "bg-zinc-500"}`}
												/>
												{status}
											</span>
											<AgentCapacityField
												agent={agent}
												editable={canManageChatCapacity}
												onSave={onSetCapacity}
											/>
										</div>
									</div>
								);
							})
						: filteredTeams.map((team) => (
								<div
									key={team.id}
									className="flex flex-wrap items-center gap-3 border-b border-border/70 p-3 last:border-0 sm:p-4"
								>
									<div className="chat-settings-icon">
										<UsersRound size={17} />
									</div>
									<div className="min-w-0 flex-1">
										<div className="text-sm font-medium">{team.name}</div>
										<div className="text-xs text-muted">
											{team.description ||
												(team.agents
													? t("Участников: {length}", {
															length: team.agents.length,
														})
													: "")}
										</div>
									</div>
									{typeof team.allow_auto_assign === "boolean" && (
										<span className="rounded-full bg-background px-2.5 py-1 text-[11px] text-muted">
											{team.allow_auto_assign
												? t("Автоназначение")
												: t("Ручное назначение")}
										</span>
									)}
								</div>
							))}
					{loading && (
						<div role="status" className="p-7 text-center text-sm text-muted">
							<LoaderCircle className="mr-2 inline animate-spin" size={15} />
							{t("Загружаем команду…")}
						</div>
					)}
					{error && (
						<div
							role="alert"
							className="space-y-2 p-7 text-center text-sm chat-text-danger"
						>
							<p>{error}</p>
							<button
								type="button"
								onClick={onRetry}
								className="rounded-lg border border-border px-3 py-1.5 text-xs text-foreground"
							>
								{t("Повторить")}
							</button>
						</div>
					)}
					{!loading &&
						!error &&
						(tab === "agents"
							? filteredAgents.length === 0
							: filteredTeams.length === 0) && (
							<div className="p-7 text-center text-sm text-muted">
								{query
									? t("По запросу ничего не найдено")
									: tab === "agents"
										? acceptingOnly
											? t("Сейчас никто не принимает чаты")
											: t("Нет доступных агентов")
										: t("Команд пока нет")}
							</div>
						)}
				</div>
				{canInvite && <ChatwootCapacityPanel inboxes={inboxes} />}
			</div>
		</section>
	);
}

function InviteAgentForm({ onAdded }: { onAdded: () => void }) {
	const [email, setEmail] = useState("");
	const [name, setName] = useState("");
	const invite = useMutation({
		mutationFn: () => chatwootService.inviteAgent(email.trim(), name.trim()),
		onSuccess: onAdded,
	});
	const field =
		"mt-1 block h-9 w-full rounded-lg border border-border bg-background px-2 text-sm";
	return (
		<form
			className="grid gap-2 border-b border-border p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
			onSubmit={(event) => {
				event.preventDefault();
				invite.mutate();
			}}
		>
			<label className="text-xs text-muted">
				{t("Рабочая почта в SupportOS")}
				<input
					type="email"
					required
					maxLength={254}
					value={email}
					onChange={(event) => {
						setEmail(event.target.value);
						invite.reset();
					}}
					className={field}
				/>
			</label>
			<label className="text-xs text-muted">
				{t("Имя в Chatwoot")}
				<input
					value={name}
					maxLength={100}
					onChange={(event) => {
						setName(event.target.value);
						invite.reset();
					}}
					className={field}
				/>
			</label>
			<button
				type="submit"
				disabled={invite.isPending || invite.isSuccess}
				className="h-9 rounded-lg border border-border px-3 text-xs font-medium hover:bg-surface-elevated disabled:opacity-50"
			>
				{invite.isPending ? t("Добавляем…") : t("Добавить в Chatwoot")}
			</button>
			{invite.isError && (
				<p role="alert" className="text-xs chat-text-danger sm:col-span-3">
					{invite.error.message}
				</p>
			)}
			{invite.isSuccess && (
				<output className="text-xs chat-text-success sm:col-span-3">
					{invite.data.alreadyLinked
						? t("Пользователь уже связан с агентом Chatwoot по рабочей почте.")
						: t(
								"Агент добавлен в Chatwoot. Доступ к проектам можно выдать в настройках источников.",
							)}
				</output>
			)}
		</form>
	);
}

function AgentCapacityField({
	agent,
	editable,
	onSave,
}: {
	agent: ChatwootAgent;
	editable: boolean;
	onSave: (agentId: number, maxActiveChats: number) => Promise<void>;
}) {
	const limit = agent.max_active_chats ?? 4;
	const [value, setValue] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [message, setMessage] = useState<{ text: string; error: boolean }>();
	if (!editable)
		return (
			<span className="rounded-lg border border-border px-2 py-1.5 text-[11px] text-muted">
				{t("Лимит SupportOS ·")} {limit}
			</span>
		);
	const number = value === null ? limit : Number(value);
	const valid =
		value !== "" && Number.isInteger(number) && number >= 1 && number <= 250;
	return (
		<form
			className="flex flex-wrap items-center gap-1.5"
			onSubmit={async (event) => {
				event.preventDefault();
				if (!valid || number === limit || saving) return;
				setSaving(true);
				try {
					await onSave(agent.id, number);
					setValue(null);
					setMessage({ text: t("Лимит сохранён"), error: false });
				} catch (error) {
					setMessage({
						text:
							error instanceof Error
								? error.message
								: t("Не удалось сохранить лимит"),
						error: true,
					});
				} finally {
					setSaving(false);
				}
			}}
		>
			<label className="flex items-center gap-1.5 text-[11px] text-muted">
				<span>{t("Лимит SupportOS")}</span>
				<input
					aria-label={t("Максимум чатов для {name}", { name: agent.name })}
					value={value ?? limit}
					type="number"
					min={1}
					max={250}
					required
					disabled={saving}
					onChange={(event) => {
						setValue(event.target.value);
						setMessage(undefined);
					}}
					className="h-8 w-14 rounded-lg border border-border bg-background px-1 text-center text-xs text-foreground disabled:opacity-50"
				/>
			</label>
			{(number !== limit || !valid) && (
				<button
					type="submit"
					disabled={!valid || saving}
					className="min-h-8 rounded-md border border-border px-2 text-[11px] font-medium text-accent hover:bg-surface-elevated disabled:opacity-50"
				>
					{saving ? t("Сохраняем…") : t("Сохранить")}
				</button>
			)}
			{!valid && (
				<span className="text-[11px] chat-text-warning">
					{t("От 1 до 250")}
				</span>
			)}
			{message && (
				<span
					role={message.error ? "alert" : "status"}
					className={`text-[11px] ${message.error ? "chat-text-danger" : "chat-text-success"}`}
				>
					{message.text}
				</span>
			)}
		</form>
	);
}

function StatCard({
	label,
	value,
	icon,
}: {
	label: string;
	value: number;
	icon: ReactNode;
}) {
	return (
		<div className="chat-stat-card flex min-w-0 flex-col gap-1.5 px-2.5 py-2 sm:flex-row sm:items-center sm:gap-3 sm:p-4">
			<div
				aria-hidden="true"
				className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent sm:size-9"
			>
				{icon}
			</div>
			<div>
				<div className="text-base font-semibold tabular-nums sm:text-lg">
					{value}
				</div>
				<div className="text-[11px] leading-tight text-muted">{label}</div>
			</div>
		</div>
	);
}
