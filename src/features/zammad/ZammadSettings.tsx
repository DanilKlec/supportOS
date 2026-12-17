import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	AlertTriangle,
	CheckCircle2,
	Copy,
	KeyRound,
	Plus,
	RefreshCcw,
	Trash2,
	UsersRound,
	Webhook,
} from "lucide-react";
import { useState } from "react";
import {
	Button,
	confirmAction,
	ErrorState,
	Field,
	LoadingState,
} from "@/components/ui";
import { Panel } from "@/features/operations/OperationsWorkspace";
import { type ZammadAdmin, zammadService } from "@/services/zammad.service";
import { ErrorToast } from "@/shared/errors/error-toasts";
import { useToast } from "@/shared/hooks/useToast";
import { t, tv } from "@/shared/i18n";
import { ago } from "./ZammadPage";
import "../tickets/tickets.css";
import "./zammad.css";

const adminKey = ["zammad", "admin"] as const;

function Connection({ data }: { data: ZammadAdmin }) {
	const client = useQueryClient();
	const { showToast } = useToast();
	const [address, setAddress] = useState(data.baseUrl);
	const [token, setToken] = useState("");
	const refresh = () =>
		Promise.all([
			client.invalidateQueries({ queryKey: adminKey }),
			client.invalidateQueries({ queryKey: ["zammad", "meta"] }),
			client.invalidateQueries({ queryKey: ["zammad", "list"] }),
		]);
	const save = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: async () => {
			await zammadService.saveSettings({
				baseUrl: address.trim(),
				...(token.trim() ? { token: token.trim() } : {}),
			});
			return zammadService.check();
		},
		onSuccess: async (result) => {
			setToken("");
			showToast(
				t("Zammad подключён как {agent}. Групп: {groups}.", {
					agent: result.as || "—",
					groups: result.groups,
				}),
			);
			await refresh();
		},
		onSettled: () => void refresh(),
	});
	const sync = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: zammadService.sync,
		onSuccess: async (result) => {
			showToast(
				result.complete
					? t("Синхронизация готова: обновлено тикетов {count}.", {
							count: result.copied,
						})
					: t(
							"Обновлено тикетов {count}. Остальные догрузятся при следующей синхронизации.",
							{ count: result.copied },
						),
			);
			await refresh();
		},
	});
	const disconnect = useMutation({
		mutationFn: zammadService.disconnect,
		onSuccess: () => void refresh(),
	});
	return (
		<section className="zammad-card-panel" aria-label={t("Подключение")}>
			<h4>
				<KeyRound size={16} aria-hidden="true" /> {t("Подключение")}
				{data.connected ? (
					<span className="zammad-ok">
						<CheckCircle2 size={14} aria-hidden="true" />
						{data.lastSyncAt
							? t("Подключено · синхронизация {when}", {
									when: ago(data.lastSyncAt),
								})
							: t("Подключено")}
					</span>
				) : (
					<span className="ticket-muted">{t("Не подключено")}</span>
				)}
			</h4>
			<BackgroundStatus run={data.background} />
			<div className="zammad-fields">
				<Field label={t("Адрес Zammad")}>
					<input
						className="ui-input w-full"
						placeholder="https://company.zammad.com"
						value={address}
						onChange={(event) => setAddress(event.target.value)}
					/>
				</Field>
				<Field label={t("Токен доступа")}>
					<input
						className="ui-input w-full"
						type="password"
						autoComplete="off"
						placeholder={
							data.hasToken
								? t("Сохранён. Введите новый, чтобы заменить")
								: t("Вставьте токен из Zammad")
						}
						value={token}
						onChange={(event) => setToken(event.target.value)}
					/>
				</Field>
			</div>
			<p className="ticket-muted">
				{t(
					"Токен создаётся в Zammad: аватар → Профиль → Токен доступа. Нужны права ticket.agent, admin.user и admin.group. Токен хранится на сервере в зашифрованном виде и в браузер не возвращается.",
				)}
			</p>
			{data.lastError && (
				<p className="zammad-fail">
					<AlertTriangle size={13} aria-hidden="true" /> {data.lastError}
				</p>
			)}
			<ErrorToast
				message={
					(save.error ?? sync.error ?? disconnect.error)?.message ?? null
				}
			/>
			<div className="zammad-actions-end zammad-actions-start">
				<Button
					size="small"
					variant="primary"
					loading={save.isPending}
					disabled={!address.trim() || (!data.hasToken && !token.trim())}
					onClick={() => save.mutate()}
				>
					{data.connected
						? t("Сохранить и проверить")
						: t("Подключить и проверить")}
				</Button>
				{data.connected && (
					<>
						<Button
							size="small"
							variant="secondary"
							loading={sync.isPending}
							onClick={() => sync.mutate()}
						>
							<RefreshCcw size={14} aria-hidden="true" />{" "}
							{t("Синхронизировать сейчас")}
						</Button>
						<Button
							size="small"
							variant="ghost"
							loading={disconnect.isPending}
							onClick={() => disconnect.mutate()}
						>
							{t("Отключить")}
						</Button>
					</>
				)}
			</div>
		</section>
	);
}

function Groups({ data }: { data: ZammadAdmin }) {
	const client = useQueryClient();
	const { showToast } = useToast();
	const [problems, setProblems] = useState<string[]>([]);
	const teams = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: zammadService.syncTeams,
		onSuccess: async (result) => {
			setProblems(result.problems);
			showToast(
				t(
					"Команды перенесены: новых групп {groups}, новых агентов {created}, обновлено доступов {updated}.",
					{
						groups: result.groupsCreated + result.groupsLinked,
						created: result.agentsCreated,
						updated: result.agentsUpdated,
					},
				),
			);
			await client.invalidateQueries({ queryKey: adminKey });
		},
	});
	const link = useMutation({
		mutationFn: ({ group, team }: { group: number; team: string | null }) =>
			zammadService.linkGroup(group, team),
		onSuccess: () => client.invalidateQueries({ queryKey: adminKey }),
	});
	const [newName, setNewName] = useState("");
	const [newTeam, setNewTeam] = useState("");
	const add = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: () => zammadService.addGroup(newName.trim(), newTeam || null),
		onSuccess: async ({ group }) => {
			setNewName("");
			setNewTeam("");
			showToast(t("Группа «{name}» добавлена в Zammad.", { name: group.name }));
			await client.invalidateQueries({ queryKey: adminKey });
		},
	});
	const drop = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: (group: { id: number; name: string }) =>
			zammadService.deleteGroup(group.id),
		onSuccess: async ({ deleted, reason }, group) => {
			showToast(
				deleted
					? t("Группа «{name}» удалена из Zammad.", { name: group.name })
					: t(
							"Zammad не дал удалить группу «{name}», поэтому она выключена. Причина: {reason}",
							{ name: group.name, reason: reason || "—" },
						),
			);
			await client.invalidateQueries({ queryKey: adminKey });
		},
	});
	const askDrop = async (group: { id: number; name: string }) => {
		const ok = await confirmAction({
			title: t("Удалить группу «{name}» из Zammad?", { name: group.name }),
			description: t(
				"Если Zammad не даст удалить группу, например из-за тикетов в ней, группа будет выключена.",
			),
			confirmLabel: t("Удалить группу"),
			danger: true,
		});
		if (ok) drop.mutate(group);
	};
	const teamName = new Map(data.teams.map((team) => [team.id, team.name]));
	const unlinked = data.agents.filter((agent) => !agent.linked);
	return (
		<section className="zammad-card-panel" aria-label={t("Группы и команды")}>
			<h4>
				<UsersRound size={16} aria-hidden="true" /> {t("Группы и команды")}
			</h4>
			<p className="ticket-muted">
				{t(
					"Команды настраиваются в SupportOS. Каждая команда — группа в Zammad, её участники становятся агентами этой группы. Это происходит само раз в 10 минут, кнопка запускает сразу. Группу без команды можно связать с командой вручную.",
				)}
			</p>
			<div className="zammad-actions-end zammad-actions-start">
				<Button
					size="small"
					variant="secondary"
					loading={teams.isPending}
					disabled={!data.connected}
					onClick={() => teams.mutate()}
				>
					<RefreshCcw size={14} aria-hidden="true" />{" "}
					{t("Перенести команды в Zammad")}
				</Button>
			</div>
			{problems.length > 0 && (
				<div className="ticket-muted" role="status">
					<p>{t("Не всё получилось:")}</p>
					<ul>
						{problems.map((problem) => (
							<li key={problem}>{problem}</li>
						))}
					</ul>
				</div>
			)}
			<ErrorToast
				message={
					(link.error ?? teams.error ?? add.error ?? drop.error)?.message ??
					null
				}
			/>
			{data.groups.length === 0 ? (
				<p className="ticket-muted">
					{t("Группы появятся после проверки подключения.")}
				</p>
			) : (
				<div className="zammad-table-wrap">
					<table className="zammad-table">
						<thead>
							<tr>
								<th>{t("Группа Zammad")}</th>
								<th>{t("Команда SupportOS")}</th>
								<th>
									<span className="sr-only">{t("Действия")}</span>
								</th>
							</tr>
						</thead>
						<tbody>
							{data.groups.map((group) => (
								<tr key={group.id}>
									<td>
										<span>{group.name}</span>
										{!group.active && (
											<span className="ticket-muted"> · {t("выключена")}</span>
										)}
									</td>
									<td>
										<select
											className="ui-input"
											aria-label={t("Команда для группы {group}", {
												group: group.name,
											})}
											value={group.team_id ?? ""}
											onChange={(event) =>
												link.mutate({
													group: group.id,
													team: event.target.value || null,
												})
											}
										>
											<option value="">{t("Не связывать")}</option>
											{data.teams.map((team) => (
												<option key={team.id} value={team.id}>
													{tv(team.name)}
												</option>
											))}
										</select>
									</td>
									<td>
										<Button
											size="small"
											variant="ghost"
											title={
												group.team_id
													? t(
															"Группа команды «{name}» удаляется вместе с командой",
															{ name: tv(teamName.get(group.team_id) ?? "") },
														)
													: undefined
											}
											disabled={Boolean(group.team_id)}
											loading={
												drop.isPending && drop.variables?.id === group.id
											}
											onClick={() => void askDrop(group)}
										>
											<Trash2 size={14} aria-hidden="true" /> {t("Удалить")}
										</Button>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
			<form
				className="zammad-actions-end zammad-actions-start"
				onSubmit={(event) => {
					event.preventDefault();
					if (newName.trim()) add.mutate();
				}}
			>
				<input
					className="ui-input"
					aria-label={t("Название новой группы")}
					placeholder={t("Новая группа")}
					maxLength={150}
					value={newName}
					onChange={(event) => setNewName(event.target.value)}
				/>
				<select
					className="ui-input"
					aria-label={t("Команда для новой группы")}
					value={newTeam}
					onChange={(event) => setNewTeam(event.target.value)}
				>
					<option value="">{t("Без команды")}</option>
					{data.teams.map((team) => (
						<option key={team.id} value={team.id}>
							{tv(team.name)}
						</option>
					))}
				</select>
				<Button
					size="small"
					variant="secondary"
					type="submit"
					disabled={!newName.trim() || !data.connected}
					loading={add.isPending}
				>
					<Plus size={14} aria-hidden="true" /> {t("Добавить группу")}
				</Button>
			</form>
			{unlinked.length > 0 && (
				<p className="ticket-muted">
					{t(
						"Агенты Zammad без аккаунта SupportOS с той же почтой: {people}. Их работа видна в статистике, но тикеты в SupportOS они не увидят.",
						{
							people: unlinked
								.map((agent) => agent.name || agent.email)
								.join(", "),
						},
					)}
				</p>
			)}
		</section>
	);
}

function WebhookSetup({ data }: { data: ZammadAdmin }) {
	const client = useQueryClient();
	const [secret, setSecret] = useState<string>();
	const create = useMutation({
		mutationFn: () => zammadService.saveSettings({ newSecret: true }),
		onSuccess: (result) => {
			setSecret(result.secret);
			void client.invalidateQueries({ queryKey: adminKey });
		},
	});
	const copy = (value: string) => void navigator.clipboard?.writeText(value);
	return (
		<section className="zammad-card-panel" aria-label={t("Вебхук")}>
			<h4>
				<Webhook size={16} aria-hidden="true" /> {t("Вебхук из Zammad")}
				{data.deliveries[0] && (
					<span className="ticket-muted">
						{t("последнее событие {when}", {
							when: ago(data.deliveries[0].received_at),
						})}
					</span>
				)}
			</h4>
			<p className="ticket-muted">
				{t(
					"Вебхук приносит изменения сразу. Без него тикеты обновляются раз в пару минут, когда кто-то открывает Zammad в SupportOS. В Zammad: Управление → Вебхук, вставьте адрес и секрет подписи (HMAC). Затем Управление → Триггеры: «Действие: создано или обновлено», условие «Тикет: статус — любой», в «Выполнить» выберите этот вебхук.",
				)}
			</p>
			<ErrorToast message={create.error?.message ?? null} />
			<div className="zammad-fields">
				<Field label={t("Адрес для Zammad")}>
					<div className="zammad-copy">
						<input className="ui-input" readOnly value={data.webhookUrl} />
						<Button
							size="small"
							variant="secondary"
							aria-label={t("Скопировать адрес")}
							onClick={() => copy(data.webhookUrl)}
						>
							<Copy size={14} aria-hidden="true" />
						</Button>
					</div>
				</Field>
				<Field label={t("Секрет подписи")}>
					{secret ? (
						<div className="zammad-copy">
							<input className="ui-input" readOnly value={secret} />
							<Button
								size="small"
								variant="secondary"
								aria-label={t("Скопировать секрет")}
								onClick={() => copy(secret)}
							>
								<Copy size={14} aria-hidden="true" />
							</Button>
						</div>
					) : (
						<Button
							size="small"
							variant="secondary"
							loading={create.isPending}
							disabled={!data.connected}
							onClick={() => create.mutate()}
						>
							{data.hasSecret ? t("Создать новый секрет") : t("Создать секрет")}
						</Button>
					)}
				</Field>
			</div>
			{secret && (
				<p className="ticket-muted">
					{t(
						"Скопируйте секрет сейчас: после обновления страницы он больше не покажется. Старый секрет уже не действует.",
					)}
				</p>
			)}
			{data.deliveries.length > 0 && (
				<div className="zammad-table-wrap">
					<table className="zammad-table">
						<thead>
							<tr>
								<th>{t("Когда")}</th>
								<th>{t("Триггер")}</th>
								<th>{t("Тикет")}</th>
								<th>{t("Итог")}</th>
							</tr>
						</thead>
						<tbody>
							{data.deliveries.map((delivery) => (
								<tr key={delivery.id}>
									<td>
										<span className="ticket-muted">
											{ago(delivery.received_at)}
										</span>
									</td>
									<td>{delivery.trigger_name || "—"}</td>
									<td>{delivery.ticket_id ?? "—"}</td>
									<td className={delivery.ok ? undefined : "zammad-fail"}>
										{delivery.ok ? t("Обновлён") : delivery.note || t("Ошибка")}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</section>
	);
}

/** Connecting Zammad: address and token, groups to teams, webhook. */
export function ZammadSettings() {
	const admin = useQuery({
		queryKey: adminKey,
		queryFn: ({ signal }) => zammadService.admin(signal),
	});
	return (
		<Panel title={t("Zammad — тикеты и почта поддержки")}>
			<div className="zammad-settings">
				<p className="text-sm text-muted">
					{t(
						"Тикеты Zammad открываются в разделе «Zammad»: доска и список, переписка с клиентом, заметки, статусы. Копия тикетов хранится в SupportOS, по ней считается статистика продуктивности.",
					)}
				</p>
				{admin.isPending ? (
					<LoadingState message={t("Загружаем настройки Zammad…")} />
				) : admin.error || !admin.data ? (
					<ErrorState
						title={t("Не удалось загрузить настройки Zammad")}
						description={admin.error?.message ?? ""}
						onRetry={() => void admin.refetch()}
						retrying={admin.isFetching}
					/>
				) : (
					<>
						<Connection data={admin.data} />
						<Groups data={admin.data} />
						<WebhookSetup data={admin.data} />
					</>
				)}
			</div>
		</Panel>
	);
}

/** The minute timer that keeps letters and tickets fresh without anyone waiting. */
function BackgroundStatus({
	run,
}: {
	run: { ranAt: string; ok: boolean } | null | undefined;
}) {
	if (run === undefined) return null;
	const fresh = Boolean(run && Date.now() - Date.parse(run.ranAt) < 150_000);
	return (
		<p className={fresh && run?.ok ? "ticket-muted" : "zammad-fail"}>
			{!run
				? t(
						"Фоновое обновление не запущено: выполните миграцию 20261217090000_work_background.sql. Пока экраны обновляются сами, медленнее.",
					)
				: fresh
					? run.ok
						? t("Фоновое обновление почты и тикетов работает · {when}", {
								when: ago(run.ranAt),
							})
						: t(
								"Фоновое обновление работает с ошибками · {when}. Подробности в журнале функций Vercel.",
								{ when: ago(run.ranAt) },
							)
					: t(
							"Фоновое обновление остановилось · {when}. Экраны обновляются сами, медленнее.",
							{ when: ago(run.ranAt) },
						)}
		</p>
	);
}
