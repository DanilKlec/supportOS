import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2, UsersRound, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Button, EmptyState, ErrorState, LoadingState } from "@/components/ui";
import { Panel } from "@/features/operations/OperationsWorkspace";
import { type MailGroup, mailService } from "@/services/mail.service";
import { t } from "@/shared/i18n";

type GroupChange =
	| { kind: "save"; name: string; id?: string }
	| { kind: "delete"; id: string }
	| { kind: "add"; group: string; email: string }
	| { kind: "remove"; group: string; userId: string };

/**
 * Admin list of mail access groups. A group is given to mailboxes in the
 * mailbox's «Доступ» dialog; single people can be excluded there.
 */
export function MailAccessGroups() {
	const client = useQueryClient();
	const key = ["mail", "groups"];
	const groups = useQuery({
		queryKey: key,
		queryFn: ({ signal }) => mailService.groups(signal),
		staleTime: 30_000,
	});
	const [name, setName] = useState("");
	const change = useMutation({
		mutationFn: (operation: GroupChange) => {
			if (operation.kind === "save")
				return mailService.saveGroup(operation.name, operation.id);
			if (operation.kind === "delete")
				return mailService.deleteGroup(operation.id);
			if (operation.kind === "add")
				return mailService.groupMember(operation.group, {
					email: operation.email,
				});
			return mailService.groupMember(
				operation.group,
				{ userId: operation.userId },
				true,
			);
		},
		onSuccess: (data, operation) => {
			client.setQueryData(key, data);
			// Group changes move access of every mailbox the group has.
			void client.invalidateQueries({ queryKey: ["mail", "members"] });
			void client.invalidateQueries({ queryKey: ["mail", "list"] });
			if (operation.kind === "save" && !operation.id) setName("");
		},
	});
	const create = (event: FormEvent) => {
		event.preventDefault();
		if (name.trim() && !change.isPending)
			change.mutate({ kind: "save", name: name.trim() });
	};
	return (
		<Panel title={t("Команды и почта")}>
			<div className="grid gap-3 p-4">
				<p className="text-sm text-muted">
					{t(
						"Это те же команды, что в тикетах и чатах, полностью они настраиваются в админке, в разделе «Команды». Выдайте ящик команде в окне «Доступ» у ящика: новый сотрудник команды сразу получает все её ящики, а отдельного человека можно исключить из одного ящика.",
					)}
				</p>
				<form className="flex flex-wrap gap-2" onSubmit={create}>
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
						loading={change.isPending && change.variables?.kind === "save"}
					>
						<Plus size={16} aria-hidden="true" /> {t("Создать команду")}
					</Button>
				</form>
				{change.error && (
					<p role="alert" className="text-sm text-danger">
						{change.error.message}
					</p>
				)}
				{groups.isPending ? (
					<LoadingState message={t("Загружаем команды…")} />
				) : groups.error ? (
					<ErrorState
						title={t("Не удалось загрузить команды")}
						description={groups.error.message}
						onRetry={() => void groups.refetch()}
						retrying={groups.isFetching}
					/>
				) : groups.data.groups.length === 0 ? (
					<EmptyState
						title={t("Команд пока нет")}
						description={t(
							"Создайте команду, например «VIP-команда», и добавьте в неё сотрудников.",
						)}
					/>
				) : (
					<ul className="mail-groups" aria-label={t("Команды и почта")}>
						{groups.data.groups.map((group) => (
							<MailGroupRow
								key={group.id}
								group={group}
								busy={change.isPending}
								onChange={(operation) => change.mutate(operation)}
							/>
						))}
					</ul>
				)}
			</div>
		</Panel>
	);
}

function MailGroupRow({
	group,
	busy,
	onChange,
}: {
	group: MailGroup;
	busy: boolean;
	onChange: (operation: GroupChange) => void;
}) {
	const [renaming, setRenaming] = useState(false);
	const [title, setTitle] = useState(group.name);
	const [email, setEmail] = useState("");
	const [deleting, setDeleting] = useState(false);
	return (
		<li>
			<details>
				<summary>
					<UsersRound size={16} aria-hidden="true" />
					<b>{group.name}</b>
					<span className="text-muted">
						{group.members.length} {t("сотр. ·")} {group.mailboxes.length}{" "}
						{t("ящ.")}
					</span>
				</summary>
				<div className="mail-group-body">
					{renaming ? (
						<form
							className="flex flex-wrap gap-2"
							onSubmit={(event) => {
								event.preventDefault();
								if (title.trim())
									onChange({ kind: "save", id: group.id, name: title.trim() });
								setRenaming(false);
							}}
						>
							<input
								className="ui-input min-w-0 flex-1"
								aria-label={t("Новое название команды")}
								value={title}
								maxLength={80}
								onChange={(event) => setTitle(event.target.value)}
							/>
							<Button size="small" type="submit" disabled={busy}>
								{t("Сохранить")}
							</Button>
						</form>
					) : (
						<div className="flex flex-wrap gap-2">
							<Button size="small" onClick={() => setRenaming(true)}>
								<Pencil size={14} aria-hidden="true" /> {t("Переименовать")}
							</Button>
							{deleting ? (
								<>
									<Button
										size="small"
										variant="danger"
										disabled={busy}
										onClick={() => onChange({ kind: "delete", id: group.id })}
									>
										{t("Удалить команду везде: в почте, тикетах и чатах")}
									</Button>
									<Button
										size="small"
										variant="ghost"
										onClick={() => setDeleting(false)}
									>
										{t("Отмена")}
									</Button>
								</>
							) : (
								<Button
									size="small"
									variant="ghost"
									onClick={() => setDeleting(true)}
								>
									<Trash2 size={14} aria-hidden="true" /> {t("Удалить")}
								</Button>
							)}
						</div>
					)}
					{group.members.length === 0 ? (
						<p className="text-sm text-muted">
							{t("В команде пока нет сотрудников.")}
						</p>
					) : (
						<ul className="mail-members">
							{group.members.map((member) => (
								<li key={member.id}>
									<div>
										<b>{member.display_name || member.email}</b>
										<p>{member.email}</p>
									</div>
									<button
										type="button"
										className="mail-icon"
										aria-label={t("Убрать {value} из команды", {
											value: member.display_name || member.email,
										})}
										disabled={busy}
										onClick={() =>
											onChange({
												kind: "remove",
												group: group.id,
												userId: member.id,
											})
										}
									>
										<X size={15} aria-hidden="true" />
									</button>
								</li>
							))}
						</ul>
					)}
					<form
						className="flex flex-wrap gap-2"
						onSubmit={(event) => {
							event.preventDefault();
							if (email.trim()) {
								onChange({ kind: "add", group: group.id, email: email.trim() });
								setEmail("");
							}
						}}
					>
						<input
							className="ui-input min-w-0 flex-1 basis-56"
							type="email"
							aria-label={t("Почта сотрудника для команды {name}", {
								name: group.name,
							})}
							placeholder="account@example.com"
							value={email}
							onChange={(event) => setEmail(event.target.value)}
						/>
						<Button size="small" type="submit" disabled={!email.trim() || busy}>
							<Plus size={14} aria-hidden="true" /> {t("Добавить в команду")}
						</Button>
					</form>
				</div>
			</details>
		</li>
	);
}
