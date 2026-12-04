import { Pencil } from "lucide-react";
import { Fragment, useState } from "react";
import { Button, Input } from "@/components/ui";
import { t } from "@/shared/i18n";
import { BaseModal } from "@/shared/modals/BaseModal";
import type { ManagedRole, Permission } from "./account-types";
import {
	PermissionsEditor,
	permissionGroup,
	permissionGroupLabels,
} from "./PermissionsEditor";

export function RolesPanel({
	roles,
	permissions,
	editablePermissions,
	embedded,
	rolesAllowed,
	busy,
	roleEdit,
	isEditDisabled,
	onEdit,
	onSave,
	onCancel,
}: {
	roles: ManagedRole[];
	permissions: Permission[];
	editablePermissions: Permission[];
	embedded: boolean;
	rolesAllowed: boolean;
	busy: boolean;
	roleEdit: ManagedRole | null;
	isEditDisabled: (role: ManagedRole) => boolean;
	onEdit: (role: ManagedRole) => void;
	onSave: (body: unknown) => Promise<void>;
	onCancel: () => void;
}) {
	return (
		<>
			{embedded && (
				<ul className="flex flex-wrap gap-2" aria-label={t("Роли")}>
					{roles.map((r) => (
						<li key={r.id}>
							<Button
								disabled={!rolesAllowed || isEditDisabled(r)}
								onClick={() => onEdit(r)}
								title={t("Настроить роль")}
							>
								{r.name}
								{rolesAllowed && !isEditDisabled(r) && (
									<Pencil aria-hidden="true" className="ml-1 inline size-3" />
								)}
							</Button>
						</li>
					))}
				</ul>
			)}
			{embedded && (
				<div className="overflow-auto border border-border rounded-lg">
					<table className="w-full text-sm text-left">
						<caption className="p-2 text-left font-semibold">
							{t("Матрица разрешений")}
						</caption>
						<thead>
							<tr>
								<th className="p-2">{t("Разрешение")}</th>
								{roles.map((r) => (
									<th key={r.id} className="p-2">
										{r.name}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{["Work", "Knowledge", "AI", "Team", "QC", "Administration"].map(
								(group) => (
									<Fragment key={group}>
										{permissions
											.filter((p) => permissionGroup(p.id) === group)
											.map((p, index) => (
												<tr key={p.id} className="border-t border-border">
													<th className="p-2 font-normal">
														{index === 0 && (
															<span className="block text-xs font-semibold text-muted">
																{permissionGroupLabels[group] ?? group}
															</span>
														)}
														{p.name}
														<small className="block text-muted">{p.id}</small>
													</th>
													{roles.map((r) => (
														<td
															key={r.id}
															className="p-2"
															data-label={r.name}
															aria-label={`${r.name}: ${p.name}`}
														>
															{r.permissions.includes(p.id) ? "✓" : "—"}
														</td>
													))}
												</tr>
											))}
									</Fragment>
								),
							)}
						</tbody>
					</table>
				</div>
			)}
			<p className="text-sm text-muted">
				{t(
					"Разрешения действуют для всех сотрудников с этой ролью. Собственную роль и роль Creator менять нельзя. Технические права закреплены за Creator.",
				)}
			</p>
			{rolesAllowed && (
				<Button
					disabled={busy}
					onClick={() =>
						onEdit({
							id: "",
							name: "",
							description: "",
							permissions: ["work"],
							is_system: false,
							version: 0,
						})
					}
				>
					{t("Создать роль")}
				</Button>
			)}
			{roleEdit && (
				<BaseModal
					title={
						roleEdit.version
							? `${t("Настройка роли")} · ${roleEdit.name}`
							: t("Новая роль")
					}
					size="xl"
					onClose={onCancel}
					closeDisabled={busy}
				>
					<EditRole
						key={`${roleEdit.id}-${roleEdit.version}`}
						role={roleEdit}
						permissions={editablePermissions}
						busy={busy}
						onSave={onSave}
						onCancel={onCancel}
					/>
				</BaseModal>
			)}
			<div className="grid gap-3 md:grid-cols-2" hidden={embedded}>
				{roles.map((r) => (
					<div
						key={r.id}
						className="space-y-3 rounded-2xl border border-border bg-background/40 p-5"
					>
						<h3 className="font-semibold">
							{r.name}{" "}
							{r.is_system && (
								<span className="text-xs text-muted">{t("Системная")}</span>
							)}
						</h3>
						<p className="text-sm text-muted">{r.description}</p>
						<ul className="text-sm">
							{r.permissions.map((p) => (
								<li key={p}>
									{permissions.find((item) => item.id === p)?.name ?? p}
								</li>
							))}
						</ul>
						{rolesAllowed && (
							<Button disabled={isEditDisabled(r)} onClick={() => onEdit(r)}>
								{t("Настроить")}
							</Button>
						)}
					</div>
				))}
			</div>
		</>
	);
}

function EditRole({
	role,
	permissions,
	busy,
	onSave,
	onCancel,
}: {
	role: ManagedRole;
	permissions: Permission[];
	busy: boolean;
	onSave: (body: unknown) => Promise<void>;
	onCancel: () => void;
}) {
	const [id, setId] = useState(role.id);
	const [name, setName] = useState(role.name);
	const [description, setDescription] = useState(role.description);
	const [selected, setSelected] = useState(role.permissions);
	const [deleting, setDeleting] = useState(false);
	return (
		<form
			className="space-y-5"
			onSubmit={(e) => {
				e.preventDefault();
				void onSave({
					action: "role.save",
					payload: {
						id,
						name,
						description,
						permissions: selected,
						version: role.version,
					},
				});
			}}
		>
			<Input
				aria-label={t("Код роли")}
				placeholder={t("Код: support_senior")}
				pattern="[a-z][a-z0-9_]{1,39}"
				required
				value={id}
				onChange={(e) => setId(e.target.value)}
				disabled={busy || role.version > 0}
			/>
			<Input
				aria-label={t("Название роли")}
				placeholder={t("Название")}
				required
				maxLength={80}
				value={name}
				onChange={(e) => setName(e.target.value)}
				disabled={busy}
			/>
			<Input
				aria-label={t("Описание роли")}
				placeholder={t("Описание")}
				maxLength={500}
				value={description}
				onChange={(e) => setDescription(e.target.value)}
				disabled={busy}
			/>
			<PermissionsEditor
				permissions={permissions}
				selected={selected}
				onChange={setSelected}
				disabled={busy}
			/>
			<Button type="submit" disabled={busy}>
				{t("Сохранить роль")}
			</Button>{" "}
			<Button type="button" disabled={busy} onClick={onCancel}>
				{t("Отмена")}
			</Button>
			{role.version > 0 && !role.is_system && (
				<>
					<Button
						type="button"
						disabled={busy}
						onClick={() => setDeleting(true)}
					>
						{t("Удалить роль")}
					</Button>
					{deleting && (
						<p>
							{t("Удаление возможно только если роль никому не назначена.")}{" "}
							<Button
								type="button"
								disabled={busy}
								onClick={() =>
									void onSave({
										action: "role.delete",
										payload: { id: role.id, version: role.version },
									})
								}
							>
								{t("Подтвердить удаление")}
							</Button>
						</p>
					)}
				</>
			)}
		</form>
	);
}
