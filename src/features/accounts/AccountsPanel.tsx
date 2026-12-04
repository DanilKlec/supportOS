import "./accounts-registry.css";
import { useEffect, useState } from "react";
import { Button, Panel, Tabs } from "@/components/ui";
import type {
	CriticalProof,
	CriticalRequest,
} from "@/services/critical-confirmation.service";
import { t } from "@/shared/i18n";
import { BaseModal } from "@/shared/modals/BaseModal";
import { useAuthStore } from "@/store/auth.store";
import {
	aiInterfaceEnabled,
	can,
	isAIPermission,
} from "../../../shared/access.js";
import { AdminOverview } from "./AdminOverview";
import { AuditPanel } from "./AuditPanel";
import { accessApi } from "./access-api";
import type { Audit, ManagedRole, Permission, User } from "./account-types";
import { CriticalConfirmationModal } from "./CriticalConfirmationModal";
import { LoginHistoryPanel } from "./LoginHistoryPanel";
import { RolesPanel } from "./RolesPanel";
import { CreateUser, UserDetails } from "./UserDetails";
import { UsersTable } from "./UsersTable";

export { accessApi } from "./access-api";
export type { ManagedRole } from "./account-types";

export function AccountsPanel({
	standalone = false,
	initialTab,
	initialUser,
	embedded = false,
}: {
	standalone?: boolean;
	initialTab?: "users" | "roles" | "audit";
	initialUser?: User;
	embedded?: boolean;
}) {
	const identity = useAuthStore((s) => s.session?.user);
	const access = identity?.access;
	const usersAllowed = can(access, "users.manage");
	const rolesAllowed = can(access, "roles.manage");
	const owner = access?.roles.some((r) => r.id === "creator") ?? false;
	const [tab, setTab] = useState<string>(
		initialTab ?? (usersAllowed ? "users" : "roles"),
	);
	const [roles, setRoles] = useState<ManagedRole[]>([]);
	const [permissions, setPermissions] = useState<Permission[]>([]);
	const [users, setUsers] = useState<User[]>([]);
	const [total, setTotal] = useState(0);
	const [page, setPage] = useState(1);
	const [search, setSearch] = useState(initialUser?.email ?? "");
	const [query, setQuery] = useState(initialUser?.email ?? "");
	const [revision, setRevision] = useState(0);
	const [audit, setAudit] = useState<Audit[]>([]);
	const [moreAudit, setMoreAudit] = useState(false);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
	const [userEdit, setUserEdit] = useState<User | null>(initialUser ?? null);
	const [historyUser, setHistoryUser] = useState<User | null>(null);
	const [roleEdit, setRoleEdit] = useState<ManagedRole | null>(null);
	const [create, setCreate] = useState(false);
	const [critical, setCritical] = useState<{
		body: unknown;
		request: CriticalRequest;
	} | null>(null);
	const [confirmation, setConfirmation] = useState<{
		body: unknown;
		diff: string[];
	} | null>(null);
	const [statusFilter, setStatusFilter] = useState("");
	const [roleFilter, setRoleFilter] = useState("");
	const refresh = () => setRevision((r) => r + 1);
	// biome-ignore lint/correctness/useExhaustiveDependencies: revision explicitly refreshes the server snapshot after mutations.
	useEffect(() => {
		const abort = new AbortController();
		setBusy(true);
		setError("");
		void (async () => {
			try {
				const catalog = await accessApi("catalog", undefined, {}, abort.signal);
				if (abort.signal.aborted) return;
				setRoles(catalog.roles);
				setPermissions(catalog.permissions);
				if (tab === "users" && usersAllowed) {
					const data = await accessApi(
						"users",
						undefined,
						{
							page: String(page),
							search: query,
							status: statusFilter,
							role: roleFilter,
						},
						abort.signal,
					);
					if (abort.signal.aborted) return;
					setUsers(data.users);
					setTotal(data.total);
				}
				if (tab === "audit" && usersAllowed) {
					const data = await accessApi("audit", undefined, {}, abort.signal);
					if (abort.signal.aborted) return;
					setAudit(data.rows);
					setMoreAudit(data.hasMore);
				}
			} catch (e) {
				if (!abort.signal.aborted)
					setError(e instanceof Error ? e.message : t("Ошибка"));
			} finally {
				if (!abort.signal.aborted) setBusy(false);
			}
		})();
		return () => abort.abort();
	}, [
		tab,
		page,
		query,
		revision,
		usersAllowed,
		embedded,
		statusFilter,
		roleFilter,
	]);
	const assignable = roles.filter(
		(r) =>
			owner ||
			(r.id !== "creator" &&
				r.permissions.every((p) => access?.permissions.includes(p))),
	);
	const mutate = async (
		body: unknown,
		confirmed = false,
		proof?: CriticalProof,
	) => {
		const change = body as {
			action: string;
			payload?: { permissions?: string[]; roles?: string[]; status?: string };
		};
		if (
			!confirmed &&
			["user.update", "role.save", "role.delete"].includes(change.action)
		) {
			const previous =
				change.action === "user.update"
					? roles
							.filter((r) => userEdit?.roles.includes(r.id))
							.flatMap((r) => r.permissions)
					: (roleEdit?.permissions ?? []);
			const next =
				change.action === "user.update"
					? roles
							.filter((r) => change.payload?.roles?.includes(r.id))
							.flatMap((r) => r.permissions)
					: (change.payload?.permissions ?? []);
			const label = (key: string) =>
				permissions.find((p) => p.id === key)?.name ?? key;
			const diff = [...new Set(next.filter((p) => !previous.includes(p)))]
				.map((p) => `+ ${label(p)}`)
				.concat(
					[...new Set(previous.filter((p) => !next.includes(p)))].map(
						(p) => `− ${label(p)}`,
					),
				);
			if (
				change.action === "user.update" &&
				change.payload?.status !== userEdit?.status
			)
				diff.push(
					t("Доступ: {status} → {status2}", {
						status: userEdit?.status,
						status2: change.payload?.status,
					}),
				);
			if (change.action === "role.delete") diff.push(t("Удалить роль"));
			if (!diff.length)
				diff.push(
					change.action === "user.update"
						? t("Сохранить изменения профиля")
						: t("Сохранить параметры роли"),
				);
			if (diff.length) {
				setConfirmation({ body, diff });
				return;
			}
		}
		setBusy(true);
		setError("");
		setNotice("");
		try {
			const result = await accessApi(
				"users",
				proof
					? { ...(body as Record<string, unknown>), confirmation: proof }
					: confirmed &&
							["user.update", "role.save", "role.delete"].includes(
								change.action,
							)
						? { ...(body as Record<string, unknown>), confirmed: true }
						: body,
			);
			setNotice(
				result.invited
					? t("Приглашение отправлено на почту.{value}", {
							value: result.warning ? ` ${result.warning}` : "",
						})
					: (result.warning ??
							(change.action === "user.delete"
								? t("Аккаунт удалён")
								: change.action === "user.password"
									? t("Пароль изменён. Сессии сотрудника завершены.")
									: change.action === "user.mfa.reset"
										? t("2FA отключена. Сессии сотрудника завершены.")
										: change.action === "user.sessions.revoke"
											? t("Все сессии сотрудника завершены.")
											: t("Изменения сохранены"))),
			);
			setCreate(false);
			setUserEdit(null);
			setRoleEdit(null);
			setCritical(null);
			refresh();
		} catch (e) {
			if (
				!proof &&
				e instanceof Error &&
				"code" in e &&
				e.code === "critical_confirmation_required"
			) {
				setCritical({
					body,
					request: {
						action: change.action === "create" ? "user.create" : change.action,
						summary:
							change.action === "user.delete"
								? t("Удалить аккаунт {email}", { email: userEdit?.email })
								: change.action === "user.password"
									? t("Изменить пароль: {email}", { email: userEdit?.email })
									: undefined,
						payload: (change.action === "create"
							? body
							: change.payload) as Record<string, unknown>,
					},
				});
				return;
			}
			setError(e instanceof Error ? e.message : t("Ошибка"));
			if (proof) throw e;
		} finally {
			setBusy(false);
		}
	};
	// Hidden AI permissions stay on roles: the editor keeps them when saving.
	const visiblePermissions = aiInterfaceEnabled()
		? permissions
		: permissions.filter((p) => !isAIPermission(p.id));
	const roleName = (id: string) => roles.find((r) => r.id === id)?.name ?? id;
	const isUserEditDisabled = (user: User) =>
		busy ||
		user.id === identity?.id ||
		user.roles.includes("creator") ||
		(!owner &&
			user.roles.some((id) => !assignable.some((role) => role.id === id)));
	const isRoleEditDisabled = (role: ManagedRole) =>
		busy ||
		role.id === "creator" ||
		access?.roles.some((own) => own.id === role.id) ||
		(!owner && role.permissions.some((p) => !access?.permissions.includes(p)));
	const loadMoreAudit = async () => {
		setBusy(true);
		try {
			const data = await accessApi("audit", undefined, {
				before: String(audit.at(-1)?.id),
			});
			setAudit((rows) => [...rows, ...data.rows]);
			setMoreAudit(data.hasMore);
		} catch (e) {
			setError(e instanceof Error ? e.message : t("Ошибка"));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Panel className="accounts-registry space-y-5 p-4 sm:p-6">
			{critical && (
				<CriticalConfirmationModal
					request={critical.request}
					onClose={() => setCritical(null)}
					onExecute={(proof) => mutate(critical.body, true, proof)}
				/>
			)}
			{historyUser && usersAllowed && (
				<BaseModal
					title={t("История входов · {value}", {
						value: historyUser.display_name || historyUser.email,
					})}
					placement="right"
					onClose={() => setHistoryUser(null)}
				>
					<LoginHistoryPanel
						key={historyUser.id}
						userId={historyUser.id}
						embedded
					/>
				</BaseModal>
			)}
			{confirmation && (
				<BaseModal
					title={t("Подтвердить изменения прав")}
					onClose={() => setConfirmation(null)}
				>
					<ul className="space-y-2">
						{confirmation.diff.map((line) => (
							<li key={line}>{line}</li>
						))}
					</ul>
					<div className="ui-actions items-center mt-4 gap-2">
						<Button
							onClick={() => {
								const body = confirmation.body;
								setConfirmation(null);
								void mutate(body, true);
							}}
						>
							{t("Подтвердить изменения")}
						</Button>
						<Button onClick={() => setConfirmation(null)}>{t("Отмена")}</Button>
					</div>
				</BaseModal>
			)}
			{!standalone && (
				<h2 className="text-xl font-semibold">
					{t("Пользователи, роли и доступы")}
				</h2>
			)}
			{!embedded && (
				<Tabs
					className="items-center"
					ariaLabel={t("Управление доступами")}
					value={tab}
					items={[
						...(!standalone && usersAllowed
							? [{ value: "overview", label: t("Обзор") }]
							: []),
						{ value: "users", label: t("Пользователи") },
						{ value: "roles", label: t("Роли и разрешения") },
						{ value: "audit", label: t("Журнал изменений") },
					]
						.filter((item) =>
							item.value === "roles" ? rolesAllowed : usersAllowed,
						)
						.map((item) => ({ ...item, disabled: busy }))}
					onValueChange={(nextTab) => {
						setTab(nextTab);
						setUserEdit(null);
						setRoleEdit(null);
						setCreate(false);
					}}
				/>
			)}
			{tab !== "overview" && tab !== "users" && (
				<Button disabled={busy} onClick={refresh}>
					{t("Обновить")}
				</Button>
			)}
			{busy && <output>{t("Загрузка…")}</output>}
			{error && !create && (!userEdit || embedded) && (
				<p role="alert" className="text-red-400">
					{error}
				</p>
			)}
			{notice && <output>{notice}</output>}
			{tab === "overview" && usersAllowed && (
				<AdminOverview
					key={revision}
					onAudit={() => setTab("audit")}
					onUser={(u) => {
						setTab("users");
						setUserEdit(u);
						setSearch(u.email);
						setQuery(u.email);
						setPage(1);
					}}
				/>
			)}
			{tab === "users" && usersAllowed && (
				<UsersTable
					showHeading={!embedded}
					onRefresh={refresh}
					users={users}
					roles={roles}
					identityId={identity?.id}
					busy={busy}
					total={total}
					page={page}
					search={search}
					query={query}
					statusFilter={statusFilter}
					roleFilter={roleFilter}
					roleName={roleName}
					isEditDisabled={isUserEditDisabled}
					onSearchChange={setSearch}
					onSearch={() => {
						setQuery(search);
						setPage(1);
						refresh();
					}}
					onStatusFilterChange={(value) => {
						setStatusFilter(value);
						setPage(1);
					}}
					onRoleFilterChange={(value) => {
						setRoleFilter(value);
						setPage(1);
					}}
					onReset={() => {
						setSearch("");
						setQuery("");
						setStatusFilter("");
						setRoleFilter("");
						setPage(1);
					}}
					onCreate={() => {
						setCreate(true);
						setUserEdit(null);
					}}
					onEdit={(user) => {
						setUserEdit(user);
						setCreate(false);
					}}
					onHistory={setHistoryUser}
					onPreviousPage={() => setPage((p) => p - 1)}
					onNextPage={() => setPage((p) => p + 1)}
				>
					{create && (
						<BaseModal
							title={t("Новый сотрудник")}
							size="lg"
							className="employee-dialog"
							onClose={() => setCreate(false)}
							closeDisabled={busy}
						>
							{error && (
								<p role="alert" className="mb-4 text-red-400">
									{error}
								</p>
							)}
							<CreateUser
								key="create"
								roles={assignable}
								busy={busy}
								canConfigureChatwoot={
									can(access, "work") &&
									Boolean(
										access?.roles.some(
											(role) =>
												role.id === "admin" ||
												(role.id === "creator" && can(access, "technical")),
										),
									)
								}
								onSave={mutate}
								onCancel={() => setCreate(false)}
							/>
						</BaseModal>
					)}

					{userEdit && (
						<UserDetails
							user={userEdit}
							roles={assignable}
							permissions={permissions}
							busy={busy}
							editDisabled={isUserEditDisabled(userEdit)}
							error={error}
							onSave={mutate}
							onCancel={() => setUserEdit(null)}
						/>
					)}
				</UsersTable>
			)}
			{tab === "roles" && rolesAllowed && (
				<RolesPanel
					roles={roles}
					permissions={visiblePermissions}
					editablePermissions={visiblePermissions.filter(
						(p) =>
							!p.creator_only && (owner || access?.permissions.includes(p.id)),
					)}
					embedded={embedded}
					rolesAllowed={rolesAllowed}
					busy={busy}
					roleEdit={roleEdit}
					isEditDisabled={isRoleEditDisabled}
					onEdit={setRoleEdit}
					onSave={mutate}
					onCancel={() => setRoleEdit(null)}
				/>
			)}
			{tab === "audit" && usersAllowed && (
				<AuditPanel
					audit={audit}
					busy={busy}
					moreAudit={moreAudit}
					roleName={roleName}
					permissions={permissions}
					onLoadMore={loadMoreAudit}
				/>
			)}
		</Panel>
	);
}
