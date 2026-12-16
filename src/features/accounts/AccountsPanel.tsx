import { LoadingState } from "@/components/ui/LoadingState";
import "./accounts-registry.css";
import { useEffect, useState } from "react";
import { Button, Panel, Tabs } from "@/components/ui";
import { t } from "@/shared/i18n";
import { useLiveSearch } from "@/shared/useLiveSearch";
import { BaseModal } from "@/shared/modals/BaseModal";
import { useAuthStore } from "@/store/auth.store";
import {
	aiInterfaceEnabled,
	can,
	isAIPermission,
} from "../../../shared/access.js";
import { chatCapabilities } from "../../../shared/chatwoot-access.js";
import { AdminOverview } from "./AdminOverview";
import { AuditPanel } from "./AuditPanel";
import { accessApi } from "./access-api";
import { useAccessMutation } from "./access-mutation";
import type { Audit, ManagedRole, Permission, User } from "./account-types";
import { LoginHistoryPanel } from "./LoginHistoryPanel";
import { openStaffProfile } from "./profile-link";
import { RolesPanel } from "./RolesPanel";
import { RolesWorkspace } from "./RolesWorkspace";
import { roleLevel } from "./role-level";
import { CreateUser } from "./UserDetails";
import { UsersTable } from "./UsersTable";
import { ErrorToast } from "@/shared/errors/error-toasts";

export { accessApi } from "./access-api";
export type { ManagedRole } from "./account-types";

export function AccountsPanel({
	standalone = false,
	initialTab,
	embedded = false,
	onOpenProfile = openStaffProfile,
}: {
	standalone?: boolean;
	initialTab?: "users" | "roles" | "audit";
	embedded?: boolean;
	/** Opens the employee profile page, where the account is managed. */
	onOpenProfile?: (user: Pick<User, "id">) => void;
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
	const {
		draft: search,
		setDraft: setSearch,
		search: query,
		set: applySearch,
		flush: flushSearch,
	} = useLiveSearch({ onApply: () => setPage(1) });
	const [revision, setRevision] = useState(0);
	const [audit, setAudit] = useState<Audit[]>([]);
	const [moreAudit, setMoreAudit] = useState(false);
	const [historyUser, setHistoryUser] = useState<User | null>(null);
	const [roleEdit, setRoleEdit] = useState<ManagedRole | null>(null);
	const [create, setCreate] = useState(false);
	const [statusFilter, setStatusFilter] = useState("");
	const [roleFilter, setRoleFilter] = useState("");
	const refresh = () => setRevision((r) => r + 1);
	const { busy, setBusy, error, setError, mutate, dialogs } =
		useAccessMutation({
			roles,
			permissions,
			subject: { role: roleEdit },
			onDone: () => {
				setCreate(false);
				setRoleEdit(null);
				refresh();
			},
		});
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
	const ownLevel = roleLevel(roles, access?.roles);
	const assignable = roles.filter(
		(r) =>
			owner ||
			(r.id !== "creator" &&
				(r.level ?? 0) < ownLevel &&
				r.permissions.every((p) => access?.permissions.includes(p))),
	);
	// Hidden AI permissions stay on roles: the editor keeps them when saving.
	const visiblePermissions = aiInterfaceEnabled()
		? permissions
		: permissions.filter((p) => !isAIPermission(p.id));
	const roleName = (id: string) => roles.find((r) => r.id === id)?.name ?? id;
	const isRoleEditDisabled = (role: ManagedRole) =>
		busy ||
		role.id === "creator" ||
		access?.roles.some((own) => own.id === role.id) ||
		(!owner &&
			((role.level ?? 0) >= ownLevel ||
				role.permissions.some((p) => !access?.permissions.includes(p))));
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
			{dialogs}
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
			{/* While typing in the user search the table keeps its rows and only marks itself busy. */}
			{busy && !(tab === "users" && users.length > 0) && (
				<LoadingState message={t("Загрузка…")} />
			)}
			<ErrorToast message={error && !create ? error : undefined} />

			{tab === "overview" && usersAllowed && (
				<AdminOverview
					key={revision}
					onAudit={() => setTab("audit")}
					onUser={(u) => {
						onOpenProfile(u);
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
					onSearchChange={setSearch}
					onSearch={flushSearch}
					onStatusFilterChange={(value) => {
						setStatusFilter(value);
						setPage(1);
					}}
					onRoleFilterChange={(value) => {
						setRoleFilter(value);
						setPage(1);
					}}
					onReset={() => {
						applySearch("");
						setStatusFilter("");
						setRoleFilter("");
						setPage(1);
					}}
					onCreate={() => setCreate(true)}
					onEdit={onOpenProfile}
					onHistory={setHistoryUser}
					onPageChange={setPage}
				>
					{create && (
						<BaseModal
							title={t("Новый сотрудник")}
							size="lg"
							className="employee-dialog"
							onClose={() => setCreate(false)}
							closeDisabled={busy}
						>
							<ErrorToast message={error} />
							<CreateUser
								key="create"
								roles={assignable}
								busy={busy}
								canConfigureChatwoot={chatCapabilities(access).manageProjects}
								onSave={mutate}
								onCancel={() => setCreate(false)}
							/>
						</BaseModal>
					)}
				</UsersTable>
			)}
			{tab === "roles" && rolesAllowed && embedded && (
				<RolesWorkspace
					roles={roles}
					permissions={visiblePermissions}
					editablePermissions={visiblePermissions.filter(
						(p) =>
							!p.creator_only && (owner || access?.permissions.includes(p.id)),
					)}
					rolesAllowed={rolesAllowed}
					busy={busy}
					levelLimit={owner ? 99 : Math.max(0, ownLevel - 1)}
					isEditDisabled={isRoleEditDisabled}
					onSave={mutate}
				/>
			)}
			{tab === "roles" && rolesAllowed && !embedded && (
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
