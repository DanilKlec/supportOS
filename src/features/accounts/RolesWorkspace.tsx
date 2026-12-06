import { ChevronRight, Lock, Plus } from "lucide-react";
import { Fragment, useRef, useState } from "react";
import { Button, Input } from "@/components/ui";
import { t } from "@/shared/i18n";
import type { ManagedRole, Permission } from "./account-types";
import {
	PermissionsEditor,
	permissionGroup,
	permissionGroupLabels,
} from "./PermissionsEditor";
import "./roles-workspace.css";

const blank: ManagedRole = {
	id: "",
	name: "",
	description: "",
	permissions: ["work"],
	is_system: false,
	version: 0,
	level: 0,
};

/** Roles as a hierarchy: the ladder on the left, the chosen role on the right. */
export function RolesWorkspace({
	roles,
	permissions,
	editablePermissions,
	rolesAllowed,
	busy,
	levelLimit,
	isEditDisabled,
	onSave,
}: {
	roles: ManagedRole[];
	permissions: Permission[];
	editablePermissions: Permission[];
	rolesAllowed: boolean;
	busy: boolean;
	/** The highest level this person may give a role. */
	levelLimit: number;
	isEditDisabled: (role: ManagedRole) => boolean;
	onSave: (body: unknown) => Promise<void>;
}) {
	const ladder = [...roles].sort(
		(a, b) => (b.level ?? 0) - (a.level ?? 0) || a.name.localeCompare(b.name),
	);
	const [selectedId, setSelectedId] = useState<string | null>(
		ladder[0]?.id ?? null,
	);
	const [creating, setCreating] = useState(false);
	const detail = useRef<HTMLElement>(null);
	// On narrow screens the role opens below the ladder, so bring it into view.
	const reveal = () => {
		if (window.matchMedia?.("(max-width: 900px)").matches)
			requestAnimationFrame(() =>
				detail.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
			);
	};
	const selected = creating
		? blank
		: (ladder.find((role) => role.id === selectedId) ?? ladder[0]);
	const editable =
		rolesAllowed && !!selected && (creating || !isEditDisabled(selected));
	const save = async (body: unknown) => {
		await onSave(body);
		setCreating(false);
	};

	return (
		<div className="roles-workspace">
			<div className="roles-layout">
				<nav className="roles-ladder" aria-label={t("Иерархия ролей")}>
					<div className="roles-ladder-head">
						<h2>{t("Иерархия ролей")}</h2>
						{rolesAllowed && (
							<Button
								size="small"
								disabled={busy}
								onClick={() => {
									setCreating(true);
									reveal();
								}}
							>
								<Plus size={14} aria-hidden="true" /> {t("Создать роль")}
							</Button>
						)}
					</div>
					<p className="roles-ladder-hint">
						{t("Роль выше управляет сотрудниками и ролями ниже себя.")}
					</p>
					<ol>
						{ladder.map((role) => {
							const locked = !rolesAllowed || isEditDisabled(role);
							return (
								<li key={role.id}>
									<button
										type="button"
										aria-current={
											!creating && selected?.id === role.id ? "true" : undefined
										}
										onClick={() => {
											setCreating(false);
											setSelectedId(role.id);
											reveal();
										}}
									>
										<span className="roles-ladder-level">
											{role.level ?? 0}
										</span>
										<span className="roles-ladder-main">
											<strong>{role.name}</strong>
											<small>
												{t("Разрешений: {count}", {
													count: role.permissions.length,
												})}
												{role.is_system ? ` · ${t("Системная")}` : ""}
											</small>
										</span>
										{locked ? (
											<Lock size={14} aria-label={t("Только просмотр")} />
										) : (
											<ChevronRight size={14} aria-hidden="true" />
										)}
									</button>
								</li>
							);
						})}
					</ol>
				</nav>
				<section ref={detail} className="roles-detail" aria-live="polite">
					{selected &&
						(editable ? (
							<RoleForm
								key={`${selected.id}-${selected.version}-${creating}`}
								role={selected}
								permissions={editablePermissions}
								busy={busy}
								levelLimit={levelLimit}
								onSave={save}
								onCancel={creating ? () => setCreating(false) : undefined}
							/>
						) : (
							<RoleView role={selected} permissions={permissions} />
						))}
				</section>
			</div>
			<details className="roles-matrix">
				<summary>{t("Сравнить роли")}</summary>
				<div className="roles-matrix-scroll">
					<table>
						<thead>
							<tr>
								<th scope="col">{t("Разрешение")}</th>
								{ladder.map((r) => (
									<th key={r.id} scope="col">
										{r.name}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{Object.keys(permissionGroupLabels).map((group) => (
								<Fragment key={group}>
									{permissions
										.filter((p) => permissionGroup(p.id) === group)
										.map((p, index) => (
											<tr key={p.id}>
												<th scope="row">
													{index === 0 && (
														<span className="roles-matrix-group">
															{permissionGroupLabels[group]}
														</span>
													)}
													{p.name}
												</th>
												{ladder.map((r) => (
													<td key={r.id} aria-label={`${r.name}: ${p.name}`}>
														{r.permissions.includes(p.id) ? "✓" : "—"}
													</td>
												))}
											</tr>
										))}
								</Fragment>
							))}
						</tbody>
					</table>
				</div>
			</details>
		</div>
	);
}

function RoleView({
	role,
	permissions,
}: {
	role: ManagedRole;
	permissions: Permission[];
}) {
	const held = permissions.filter((p) => role.permissions.includes(p.id));
	const groups = Object.keys(permissionGroupLabels)
		.map((group) => ({
			group,
			items: held.filter((p) => permissionGroup(p.id) === group),
		}))
		.filter(({ items }) => items.length);
	return (
		<div className="roles-view">
			<header>
				<h2>{role.name}</h2>
				<span className="roles-level-chip">
					{t("Уровень {level}", { level: role.level ?? 0 })}
				</span>
			</header>
			{role.description && <p>{role.description}</p>}
			<p className="roles-note">
				<Lock size={13} aria-hidden="true" />{" "}
				{role.id === "creator"
					? t("Роль Creator даёт полный доступ и не редактируется.")
					: t(
							"Эту роль можно только просмотреть: менять можно роли ниже вашей, кроме собственной.",
						)}
			</p>
			<div className="roles-view-groups">
				{groups.map(({ group, items }) => (
					<section key={group}>
						<h3>{permissionGroupLabels[group]}</h3>
						<ul>
							{items.map((p) => (
								<li key={p.id}>{p.name}</li>
							))}
						</ul>
					</section>
				))}
			</div>
		</div>
	);
}

function RoleForm({
	role,
	permissions,
	busy,
	levelLimit,
	onSave,
	onCancel,
}: {
	role: ManagedRole;
	permissions: Permission[];
	busy: boolean;
	levelLimit: number;
	onSave: (body: unknown) => Promise<void>;
	onCancel?: () => void;
}) {
	const [id, setId] = useState(role.id);
	const [name, setName] = useState(role.name);
	const [description, setDescription] = useState(role.description);
	const [level, setLevel] = useState(Math.min(role.level ?? 0, levelLimit));
	const [selected, setSelected] = useState(role.permissions);
	const [deleting, setDeleting] = useState(false);
	const isNew = role.version === 0;
	return (
		<form
			className="roles-form"
			onSubmit={(e) => {
				e.preventDefault();
				void onSave({
					action: "role.save",
					payload: {
						id,
						name,
						description,
						level,
						permissions: selected,
						version: role.version,
					},
				});
			}}
		>
			<header>
				<h2>{isNew ? t("Новая роль") : role.name}</h2>
				{!isNew && (
					<span className="roles-level-chip">
						{t("Уровень {level}", { level: role.level ?? 0 })}
					</span>
				)}
			</header>
			<div className="roles-form-fields">
				<label>
					<span>{t("Название")}</span>
					<Input
						required
						maxLength={80}
						value={name}
						onChange={(e) => setName(e.target.value)}
						disabled={busy}
					/>
				</label>
				<label>
					<span>{t("Код роли")}</span>
					<Input
						placeholder={t("Код: support_senior")}
						pattern="[a-z][a-z0-9_]{1,39}"
						required
						value={id}
						onChange={(e) => setId(e.target.value)}
						disabled={busy || !isNew}
					/>
				</label>
				<label className="roles-form-wide">
					<span>{t("Описание")}</span>
					<Input
						maxLength={500}
						value={description}
						onChange={(e) => setDescription(e.target.value)}
						disabled={busy}
					/>
				</label>
				<label>
					<span>{t("Уровень в иерархии")}</span>
					<Input
						type="number"
						min={0}
						max={levelLimit}
						required
						value={level}
						onChange={(e) => setLevel(Number(e.target.value))}
						disabled={busy}
					/>
					<small>
						{t("От 0 до {max}. Support 10, Shift 20, QC 30, Admin 40.", {
							max: levelLimit,
						})}
					</small>
				</label>
			</div>
			<PermissionsEditor
				permissions={permissions}
				selected={selected}
				onChange={setSelected}
				disabled={busy}
			/>
			<footer className="roles-form-actions">
				{!isNew && !role.is_system && (
					<div className="roles-form-delete">
						{deleting ? (
							<>
								<span>
									{t("Удаление возможно только если роль никому не назначена.")}
								</span>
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
							</>
						) : (
							<Button
								type="button"
								disabled={busy}
								onClick={() => setDeleting(true)}
							>
								{t("Удалить роль")}
							</Button>
						)}
					</div>
				)}
				{onCancel && (
					<Button type="button" disabled={busy} onClick={onCancel}>
						{t("Отмена")}
					</Button>
				)}
				<Button type="submit" variant="primary" disabled={busy}>
					{t("Сохранить роль")}
				</Button>
			</footer>
		</form>
	);
}
