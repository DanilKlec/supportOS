import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Inbox,
	MessagesSquare,
	Plus,
	Ticket,
	Trash2,
	UsersRound,
	X,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import {
	Badge,
	Button,
	confirmAction,
	EmptyState,
	ErrorState,
	LoadingState,
} from "@/components/ui";
import { Panel } from "@/features/operations/OperationsWorkspace";
import {
	type TeamDirectory as Directory,
	type Team,
	type TeamChatResult,
	teamsService,
} from "@/services/teams.service";
import { t } from "@/shared/i18n";
import "./teams.css";
import { ErrorToast } from "@/shared/errors/error-toasts";

const key = ["teams", "directory"];
const person = (user: { display_name: string; email: string }) =>
	user.display_name || user.email;

/**
 * One directory of teams for the whole of SupportOS. A team gets tickets of
 * its types, opens the mailboxes given to it and is the same group in chats.
 */
export function TeamDirectory() {
	const client = useQueryClient();
	const directory = useQuery({
		queryKey: key,
		queryFn: () => teamsService.list(),
		staleTime: 30_000,
	});
	const [name, setName] = useState("");
	const [notice, setNotice] = useState("");
	const refresh = (chat?: TeamChatResult) => {
		setNotice(chat && !chat.ok ? (chat.error ?? "") : "");
		void client.invalidateQueries({ queryKey: key });
		// Tickets and mail read the same teams.
		void client.invalidateQueries({ queryKey: ["tickets"] });
		void client.invalidateQueries({ queryKey: ["mail", "groups"] });
		void client.invalidateQueries({ queryKey: ["mail", "members"] });
	};
	const create = useMutation({
		mutationFn: (title: string) =>
			teamsService.save({ name: title, description: "", roleId: null }),
		onSuccess: ({ chat }) => {
			setName("");
			refresh(chat);
		},
	});
	const submit = (event: FormEvent) => {
		event.preventDefault();
		if (name.trim() && !create.isPending) create.mutate(name.trim());
	};
	const data = directory.data;
	return (
		<Panel title={t("Справочник команд")}>
			<div className="team-directory">
				<p className="text-sm text-muted">
					{t(
						"Одна команда работает во всём SupportOS: получает тикеты своих типов, открывает выданные ей ящики почты и состоит в одноимённой группе в чатах. Группа, созданная в чатах, появляется здесь сама.",
					)}
				</p>
				<form className="team-create" onSubmit={submit}>
					<label className="min-w-0 flex-1 basis-56">
						<span className="sr-only">{t("Название новой команды")}</span>
						<input
							className="ui-input w-full"
							value={name}
							maxLength={80}
							placeholder={t("Например, VIP-команда")}
							onChange={(event) => setName(event.target.value)}
						/>
					</label>
					<Button
						type="submit"
						variant="primary"
						disabled={!name.trim()}
						loading={create.isPending}
					>
						<Plus size={16} aria-hidden="true" /> {t("Создать команду")}
					</Button>
				</form>
				<ErrorToast message={create.error ? create.error.message : undefined} />
				{(notice || data?.chat.error) && (
					<p role="status" className="team-warning">
						{notice || data?.chat.error}
					</p>
				)}
				{data && !data.chat.connected && (
					<p className="text-sm text-muted">
						{t(
							"Чаты не подключены: команды работают в тикетах и почте, а в чатах появятся после подключения.",
						)}
					</p>
				)}
				{directory.isPending ? (
					<LoadingState message={t("Загружаем команды…")} />
				) : directory.error ? (
					<ErrorState
						title={t("Не удалось загрузить команды")}
						description={directory.error.message}
						onRetry={() => void directory.refetch()}
						retrying={directory.isFetching}
					/>
				) : data && data.teams.length === 0 ? (
					<EmptyState
						title={t("Команд пока нет")}
						description={t(
							"Создайте команду, например «VIP-команда», и добавьте в неё сотрудников.",
						)}
					/>
				) : data ? (
					<ul className="team-list" aria-label={t("Команды")}>
						{data.teams.map((team) => (
							<TeamRow
								key={team.id}
								team={team}
								directory={data}
								onChanged={refresh}
							/>
						))}
					</ul>
				) : null}
			</div>
		</Panel>
	);
}

function TeamRow({
	team,
	directory,
	onChanged,
}: {
	team: Team;
	directory: Directory;
	onChanged: (chat?: TeamChatResult) => void;
}) {
	const [title, setTitle] = useState(team.name);
	const [description, setDescription] = useState(team.description);
	const [roleId, setRoleId] = useState(team.role_id ?? "");
	const [inChats, setInChats] = useState(team.in_chats);
	// A team with a role joins chats only if that role may use chats.
	const role = directory.roles.find(({ id }) => id === roleId);
	const chatsAllowed = !role || role.chats;
	const [userId, setUserId] = useState("");
	const [heir, setHeir] = useState("");
	const types = team.ticketTypes ?? [];
	const heirs = directory.teams.filter(({ id }) => id !== team.id);
	const memberIds = new Set(team.members.map(({ id }) => id));
	const candidates = directory.people.filter(({ id }) => !memberIds.has(id));
	const save = useMutation({
		mutationFn: () =>
			teamsService.save({
				id: team.id,
				name: title.trim(),
				description: description.trim(),
				roleId: roleId || null,
				inChats: inChats && chatsAllowed,
			}),
		onSuccess: ({ chat }) => onChanged(chat),
	});
	const member = useMutation({
		mutationFn: ({ id, remove }: { id: string; remove?: boolean }) =>
			remove
				? teamsService.removeMember(team.id, id)
				: teamsService.addMember(team.id, id),
		onSuccess: ({ chat }) => {
			setUserId("");
			onChanged(chat);
		},
	});
	const remove = useMutation({
		mutationFn: () => teamsService.remove(team.id, heir || undefined),
		onSuccess: () => onChanged(),
	});
	const dirty =
		title.trim() !== team.name ||
		description.trim() !== team.description ||
		(roleId || null) !== team.role_id ||
		(inChats && chatsAllowed) !== team.in_chats;
	const error = save.error ?? member.error ?? remove.error;
	const submit = async () => {
		// Leaving chats removes the team's chat group, so ask first.
		if (team.in_chats && !(inChats && chatsAllowed)) {
			const ok = await confirmAction({
				title: t("Убрать команду «{name}» из чатов?", { name: team.name }),
				description: t(
					"Группа команды в чатах будет удалена. Сотрудники останутся в команде и в тикетах.",
				),
				confirmLabel: t("Убрать из чатов"),
				danger: true,
			});
			if (!ok) return;
		}
		save.mutate();
	};
	const heirName = heirs.find(({ id }) => id === heir)?.name ?? "";
	const askDelete = async () => {
		const ok = await confirmAction({
			title: t("Удалить команду «{name}»?", { name: team.name }),
			description: [
				t(
					"Команда пропадёт из тикетов, почты и чатов. Её люди потеряют ящики, выданные команде.",
				),
				heir
					? t("Её типы тикетов и тикеты перейдут команде «{name}».", {
							name: heirName,
						})
					: "",
			]
				.filter(Boolean)
				.join(" "),
			confirmLabel: t("Удалить команду"),
			danger: true,
		});
		if (ok) remove.mutate();
	};
	return (
		<li>
			<details>
				<summary>
					<UsersRound size={16} aria-hidden="true" />
					<b>{team.name}</b>
					<span className="text-muted">
						{t("{count} сотр.", { count: team.members.length })}
					</span>
					{team.role && (
						<Badge>{t("роль: {name}", { name: team.role.name })}</Badge>
					)}
					{types.length > 0 && (
						<Badge title={types.map((type) => type.name).join(", ")}>
							<Ticket size={12} aria-hidden="true" />{" "}
							{t("типов тикетов: {count}", { count: types.length })}
						</Badge>
					)}
					{types.length > 0 && team.members.length === 0 && (
						<Badge
							className="border-warning text-warning"
							title={t(
								"Тикеты этой команды видят только их авторы и те, у кого есть право «Управление тикетами».",
							)}
						>
							{t("никто не получает тикеты")}
						</Badge>
					)}
					{team.mailboxes.length > 0 && (
						<Badge>
							<Inbox size={12} aria-hidden="true" />{" "}
							{t("ящики: {count}", { count: team.mailboxes.length })}
						</Badge>
					)}
					{team.in_chats && team.chatwoot_team_id ? (
						<Badge>
							<MessagesSquare size={12} aria-hidden="true" /> {t("в чатах")}
						</Badge>
					) : null}
				</summary>
				<div className="team-body">
					<form
						className="team-fields"
						onSubmit={(event) => {
							event.preventDefault();
							if (title.trim() && dirty) void submit();
						}}
					>
						<label>
							<span>{t("Название")}</span>
							<input
								className="ui-input"
								value={title}
								maxLength={80}
								onChange={(event) => setTitle(event.target.value)}
							/>
						</label>
						<label>
							<span>{t("Роль")}</span>
							<select
								className="ui-input"
								value={roleId}
								onChange={(event) => setRoleId(event.target.value)}
							>
								<option value="">{t("Без роли, только вручную")}</option>
								{directory.roles.map((role) => (
									<option key={role.id} value={role.id}>
										{role.name}
									</option>
								))}
							</select>
						</label>
						<label className="team-wide">
							<span>{t("Описание")}</span>
							<textarea
								className="ui-input"
								rows={2}
								value={description}
								maxLength={400}
								onChange={(event) => setDescription(event.target.value)}
							/>
						</label>
						<label className="team-wide team-check">
							<input
								type="checkbox"
								checked={inChats && chatsAllowed}
								disabled={!chatsAllowed}
								onChange={(event) => setInChats(event.target.checked)}
							/>
							<span>
								{t("Группа команды в чатах")}
								<small className="block text-muted">
									{chatsAllowed
										? t(
												"Люди команды с аккаунтом в чатах попадут в одноимённую группу.",
											)
										: t(
												"Роль «{name}» не даёт доступа к чатам: команда работает только в тикетах и почте.",
												{ name: role?.name ?? "" },
											)}
								</small>
							</span>
						</label>
						<p className="team-wide text-sm text-muted">
							{t(
								"Все сотрудники с выбранной ролью входят в команду автоматически. Остальных добавьте вручную ниже.",
							)}
							{types.length > 0 &&
								` ${t("Получает тикеты: {list}.", {
									list: types.map((type) => type.name).join(", "),
								})}`}
						</p>
						<div className="team-actions team-wide">
							<Button
								size="small"
								type="submit"
								variant="primary"
								disabled={!title.trim() || !dirty}
								loading={save.isPending}
							>
								{t("Сохранить")}
							</Button>
							{types.length > 0 && (
								<select
									className="ui-input"
									aria-label={t("Кому передать тикеты команды")}
									value={heir}
									onChange={(event) => setHeir(event.target.value)}
								>
									<option value="">{t("Передать тикеты команде…")}</option>
									{heirs.map((item) => (
										<option key={item.id} value={item.id}>
											{item.name}
										</option>
									))}
								</select>
							)}
							<Button
								size="small"
								variant="ghost"
								disabled={types.length > 0 && !heir}
								title={
									types.length > 0 && !heir
										? t("Сначала выберите команду, которой передать тикеты")
										: undefined
								}
								loading={remove.isPending}
								onClick={() => void askDelete()}
							>
								<Trash2 size={14} aria-hidden="true" /> {t("Удалить")}
							</Button>
						</div>
					</form>
					<ErrorToast message={error ? error.message : undefined} />
					{team.noChatAccount.length > 0 && (
						<p className="team-warning">
							{t("Нет аккаунта в чатах, в чатах их не будет: {list}", {
								list: team.noChatAccount.join(", "),
							})}
						</p>
					)}
					{team.members.length === 0 ? (
						<p className="text-sm text-muted">
							{t("В команде пока нет сотрудников.")}
						</p>
					) : (
						<ul
							className="team-members"
							aria-label={t("Состав команды {name}", { name: team.name })}
						>
							{team.members.map((user) => (
								<li key={user.id}>
									<div>
										<b>{person(user)}</b>
										<p>
											{user.email}
											{user.byRole &&
												` · ${t("по роли {name}", { name: team.role?.name ?? "" })}`}
										</p>
									</div>
									{user.manual && (
										<button
											type="button"
											className="team-icon"
											aria-label={t("Убрать {value} из команды", {
												value: person(user),
											})}
											disabled={member.isPending}
											onClick={() =>
												member.mutate({ id: user.id, remove: true })
											}
										>
											<X size={15} aria-hidden="true" />
										</button>
									)}
								</li>
							))}
						</ul>
					)}
					<form
						className="team-create"
						onSubmit={(event) => {
							event.preventDefault();
							if (userId) member.mutate({ id: userId });
						}}
					>
						<select
							className="ui-input min-w-0 flex-1 basis-56"
							aria-label={t("Сотрудник для команды {name}", {
								name: team.name,
							})}
							value={userId}
							onChange={(event) => setUserId(event.target.value)}
						>
							<option value="">{t("Выберите сотрудника…")}</option>
							{candidates.map((user) => (
								<option key={user.id} value={user.id}>
									{person(user)}
									{user.display_name ? ` · ${user.email}` : ""}
								</option>
							))}
						</select>
						<Button
							size="small"
							type="submit"
							disabled={!userId}
							loading={member.isPending && !member.variables?.remove}
						>
							<Plus size={14} aria-hidden="true" /> {t("Добавить в команду")}
						</Button>
					</form>
				</div>
			</details>
		</li>
	);
}
