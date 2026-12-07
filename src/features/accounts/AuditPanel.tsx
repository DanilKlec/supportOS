import { Button } from "@/components/ui";
import { localeTag, t as tr } from "@/shared/i18n";
import type { Audit, AuditSnapshot, Permission } from "./account-types";

export function AuditPanel({
	audit,
	busy,
	moreAudit,
	roleName,
	permissions,
	onLoadMore,
}: {
	audit: Audit[];
	busy: boolean;
	moreAudit: boolean;
	roleName: (id: string) => string;
	permissions: Permission[];
	onLoadMore: () => Promise<void>;
}) {
	return (
		<>
			{!audit.length && !busy && <p>{tr("Изменений доступа пока нет.")}</p>}
			{audit.map((row) => (
				<details key={row.id} className="rounded border border-border p-3">
					<summary className="cursor-pointer">
						{new Date(row.created_at).toLocaleString(localeTag())} ·{" "}
						{row.actor_label || tr("Система")} ·{" "}
						{{
							"content.publish": tr("Опубликован общий справочник"),
							"content.binds_import": tr("Импорт общих биндов"),
							"bind.save": tr("Изменена личная версия бинда"),
							"bind.reset": tr("Сброс личной версии бинда"),
							"user.update": tr("Изменение пользователя"),
							"user.password": tr("Пароль изменён администратором"),
							"user.delete": tr("Аккаунт удалён"),
							"user.password.requested": tr("Запрошена смена пароля"),
							"user.delete.requested": tr("Запрошено удаление аккаунта"),
							"user.mfa.reset": tr("2FA отключена администратором"),
							"user.mfa.reset.requested": tr("Запрошено отключение 2FA"),
							"user.sessions.revoke": tr("Сессии завершены администратором"),
							"user.sessions.revoke.requested": tr(
								"Запрошено завершение сессий",
							),
							"role.save": tr("Сохранение роли"),
							"role.delete": tr("Удаление роли"),
							"ticket.delete": tr("Тикет удалён"),
						}[row.action] ?? row.action}{" "}
						·{" "}
						{row.after_data?.email ??
							row.before_data?.email ??
							row.after_data?.name ??
							row.before_data?.name ??
							row.target_id}
					</summary>
					<div className="grid gap-3 p-3 text-sm md:grid-cols-2">
						<AuditState
							title={tr("До")}
							value={row.before_data}
							roleName={roleName}
							permissions={permissions}
						/>
						<AuditState
							title={tr("После")}
							value={row.after_data}
							roleName={roleName}
							permissions={permissions}
						/>
					</div>
				</details>
			))}
			{moreAudit && (
				<Button disabled={busy} onClick={onLoadMore}>
					{tr("Показать ещё")}
				</Button>
			)}
		</>
	);
}

function AuditState({
	title,
	value,
	roleName,
	permissions,
}: {
	title: string;
	value: AuditSnapshot | null;
	roleName: (id: string) => string;
	permissions: Permission[];
}) {
	return (
		<div>
			<strong>{title}</strong>
			{!value ? (
				<p>{tr("Нет записи")}</p>
			) : (
				<>
					<p>{value.display_name ?? value.name ?? ""}</p>
					{value.version != null && (
						<p>
							{tr("Версия:")} {value.version}
						</p>
					)}
					{typeof value.mfa_enabled === "boolean" && (
						<p>2FA: {value.mfa_enabled ? tr("включена") : tr("отключена")}</p>
					)}
					{typeof value.sessions === "number" && (
						<p>
							{tr("Активных сессий:")} {value.sessions}
						</p>
					)}
					{value.records != null && (
						<p>
							{tr("Записей:")} {value.records}
						</p>
					)}
					{value.source_bind_id && (
						<p className="text-xs text-muted">
							{tr("Общий бинд:")} {value.source_bind_id}
						</p>
					)}
					{Array.isArray(value.translations) &&
						value.translations.map(
							(t: { language: string; title: string; content: string }) => (
								<div
									key={t.language}
									className="mt-2 rounded-lg border border-border p-3"
								>
									<strong>
										{t.title} · {t.language}
									</strong>
									<p className="mt-2 whitespace-pre-wrap break-words text-muted">
										{t.content}
									</p>
								</div>
							),
						)}
					{value.status && (
						<p>
							{tr("Статус:")}{" "}
							{
								{
									active: tr("Активен"),
									disabled: tr("Отключён"),
									pending: tr("Ожидает доступа"),
								}[value.status as string]
							}
						</p>
					)}
					{value.roles && (
						<p>
							{tr("Роли:")}{" "}
							{value.roles
								.map((r) => roleName(typeof r === "string" ? r : r.id))
								.join(", ") || tr("нет")}
						</p>
					)}
					{value.permissions && (
						<p>
							{tr("Разрешения:")}{" "}
							{value.permissions
								.map(
									(id: string) =>
										permissions.find((p) => p.id === id)?.name ?? id,
								)
								.join(", ") || tr("нет")}
						</p>
					)}
				</>
			)}
		</div>
	);
}
