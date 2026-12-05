import { LoadingState } from "@/components/ui/LoadingState";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Search, UserMinus, UserPlus, X } from "lucide-react";
import { useState } from "react";
import { ShareRecipientPicker } from "@/features/shared-binds/ShareRecipientPicker";
import { type MailboxAccess, mailService } from "@/services/mail.service";
import { t } from "@/shared/i18n";

type Change =
	| { kind: "grant"; email: string }
	| { kind: "revoke"; userId: string }
	| { kind: "exclude"; userId: string; remove?: boolean }
	| { kind: "group"; group: string; remove?: boolean };

const personName = (person: { display_name?: string; email: string }) =>
	person.display_name || person.email;

/**
 * Who works with one mailbox: groups with access, people with access and why,
 * and people a group would give access to but who are excluded from it.
 */
export function MailAccessEditor({ box }: { box: string }) {
	const client = useQueryClient();
	const key = ["mail", "members", box];
	const access = useQuery({
		queryKey: key,
		queryFn: () => mailService.members(box),
	});
	const groups = useQuery({
		queryKey: ["mail", "groups"],
		queryFn: ({ signal }) => mailService.groups(signal),
		staleTime: 30_000,
	});
	const [recipient, setRecipient] = useState("");
	const [confirm, setConfirm] = useState<string>();
	const change = useMutation({
		mutationFn: (operation: Change) => {
			if (operation.kind === "grant")
				return mailService.grant(box, operation.email);
			if (operation.kind === "revoke")
				return mailService.revoke(box, operation.userId);
			if (operation.kind === "exclude")
				return mailService.exclude(box, operation.userId, operation.remove);
			return mailService.boxGroup(box, operation.group, operation.remove);
		},
		onSuccess: (data: MailboxAccess, operation) => {
			client.setQueryData(key, data);
			void client.invalidateQueries({ queryKey: ["mail", "groups"] });
			setConfirm(undefined);
			if (operation.kind === "grant") setRecipient("");
		},
	});
	const data = access.data;
	const granted = new Set(data?.groups.map(({ id }) => id));
	const available =
		groups.data?.groups.filter(({ id }) => !granted.has(id)) ?? [];
	return (
		<div className="mail-admin-body">
			{access.isPending && <LoadingState message={t("Загрузка…")} />}
			{access.error && (
				<p role="alert" className="mail-error">
					{access.error.message}
				</p>
			)}
			<section
				className="mail-access-section"
				aria-label={t("Группы с доступом")}
			>
				<h3>{t("Группы")}</h3>
				{data && data.groups.length === 0 && (
					<p className="mail-muted">{t("Группам доступ не выдан.")}</p>
				)}
				<ul className="mail-access-chips">
					{data?.groups.map((group) => (
						<li key={group.id}>
							<span>
								{group.name} · {group.size}
							</span>
							<button
								type="button"
								className="mail-icon"
								aria-label={t("Убрать доступ группы {name}", {
									name: group.name,
								})}
								disabled={change.isPending}
								onClick={() =>
									change.mutate({
										kind: "group",
										group: group.id,
										remove: true,
									})
								}
							>
								<X size={14} aria-hidden="true" />
							</button>
						</li>
					))}
				</ul>
				{available.length > 0 && (
					<select
						className="mail-owner-select self-start"
						aria-label={t("Выдать доступ группе")}
						value=""
						disabled={change.isPending}
						onChange={(event) => {
							if (event.target.value)
								change.mutate({ kind: "group", group: event.target.value });
						}}
					>
						<option value="">{t("Выдать доступ группе…")}</option>
						{available.map((group) => (
							<option key={group.id} value={group.id}>
								{group.name} ({group.members.length})
							</option>
						))}
					</select>
				)}
				{groups.data?.groups.length === 0 && (
					<p className="mail-muted">
						{t(
							"Групп пока нет. Создайте их в разделе «Группы доступа к почте».",
						)}
					</p>
				)}
			</section>
			<section
				className="mail-access-section"
				aria-label={t("Кто работает с ящиком")}
			>
				<h3>
					{t("Кто работает с ящиком ·")} {data?.members.length ?? 0}
				</h3>
				{data && data.members.length === 0 && (
					<p className="mail-muted">{t("Доступ сотрудникам пока не выдан.")}</p>
				)}
				<ul className="mail-members">
					{data?.members.map((member) => (
						<li key={member.id}>
							<div>
								<b>{personName(member)}</b>
								<p>
									{member.email}
									{" · "}
									{[
										member.direct && t("напрямую"),
										...member.groups.map(({ name }) =>
											t("группа «{name}»", { name }),
										),
									]
										.filter(Boolean)
										.join(", ")}
								</p>
							</div>
							{confirm === member.id ? (
								<div className="flex flex-wrap gap-1">
									{member.direct && member.groups.length === 0 ? (
										<button
											type="button"
											className="mail-button"
											disabled={change.isPending}
											onClick={() =>
												change.mutate({ kind: "revoke", userId: member.id })
											}
										>
											{t("Подтвердить отзыв")}
										</button>
									) : (
										<button
											type="button"
											className="mail-button"
											disabled={change.isPending}
											onClick={() =>
												change.mutate({ kind: "exclude", userId: member.id })
											}
										>
											{t("Подтвердить исключение")}
										</button>
									)}
									<button
										type="button"
										className="mail-button"
										onClick={() => setConfirm(undefined)}
									>
										{t("Отмена")}
									</button>
								</div>
							) : (
								<button
									type="button"
									className="mail-button"
									title={
										member.groups.length
											? t(
													"Закрыть ящик этому сотруднику, не убирая его из группы",
												)
											: undefined
									}
									onClick={() => setConfirm(member.id)}
								>
									{member.groups.length ? (
										<>
											<UserMinus size={14} aria-hidden="true" />{" "}
											{t("Исключить")}
										</>
									) : (
										t("Отозвать")
									)}
								</button>
							)}
						</li>
					))}
				</ul>
			</section>
			{data && data.excluded.length > 0 && (
				<section
					className="mail-access-section"
					aria-label={t("Исключены из доступа")}
				>
					<h3>
						{t("Исключены ·")} {data.excluded.length}
					</h3>
					<ul className="mail-members">
						{data.excluded.map((person) => (
							<li key={person.id}>
								<div>
									<b>{personName(person)}</b>
									<p>
										{person.email}
										{person.groups.length > 0 &&
											t(" · в группе {map}", {
												map: person.groups
													.map(({ name }) => `«${name}»`)
													.join(", "),
											})}
									</p>
								</div>
								<button
									type="button"
									className="mail-button"
									disabled={change.isPending}
									onClick={() =>
										change.mutate({
											kind: "exclude",
											userId: person.id,
											remove: true,
										})
									}
								>
									<UserPlus size={14} aria-hidden="true" /> {t("Вернуть")}
								</button>
							</li>
						))}
					</ul>
				</section>
			)}
			<label className="mail-field">
				{t("Выдать доступ сотруднику")}
				<input
					type="email"
					value={recipient}
					onChange={(event) => setRecipient(event.target.value)}
					placeholder="account@example.com"
				/>
			</label>
			<details className="mail-admin-directory">
				<summary className="mail-directory-heading">
					<Search size={15} aria-hidden="true" />
					<span>{t("Найти сотрудника")}</span>
					<ChevronDown size={14} aria-hidden="true" />
				</summary>
				<div className="mail-directory-body">
					<ShareRecipientPicker
						value={recipient}
						onChange={setRecipient}
						disabled={change.isPending}
						sharedEmails={
							data?.members
								.filter(({ direct }) => direct)
								.map(({ email }) => email) ?? []
						}
					/>
				</div>
			</details>
			{change.error && (
				<p role="alert" className="mail-error">
					{change.error.message}
				</p>
			)}
			<button
				type="button"
				className="mail-button self-start"
				data-primary="true"
				disabled={!recipient.trim() || change.isPending}
				onClick={() =>
					change.mutate({ kind: "grant", email: recipient.trim() })
				}
			>
				{t("Выдать доступ")}
			</button>
		</div>
	);
}
