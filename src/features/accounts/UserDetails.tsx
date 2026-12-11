import { LoadingState } from "@/components/ui/LoadingState";
import { useEffect, useState } from "react";
import { Button, Input, Select } from "@/components/ui";
import { chatwootService } from "@/services/chatwoot.service";
import { t } from "@/shared/i18n";
import { initials } from "@/shared/lib/avatar";
import { BaseModal } from "@/shared/modals/BaseModal";
import { accessApi } from "./access-api";
import { effectivePermissions } from "./access-mutation";
import type { ManagedRole, Overrides, Permission, User } from "./account-types";
import { permissionGroup, permissionGroupLabels } from "./PermissionsEditor";
import "./employee-dialog.css";

export function InvitationStatus({
	user,
	onSave,
}: {
	user: User;
	onSave: (body: unknown) => Promise<void>;
}) {
	const [status, setStatus] = useState<{
		pending: boolean;
		canResend: boolean;
		sentAt: string | null;
	}>();
	const [confirm, setConfirm] = useState(false);
	useEffect(() => {
		const abort = new AbortController();
		void accessApi("invitation", undefined, { target: user.id }, abort.signal)
			.then((result) => {
				if (!abort.signal.aborted) setStatus(result);
			})
			.catch(() => undefined);
		return () => abort.abort();
	}, [user.id]);
	if (!status?.pending) return null;
	return (
		<section className="employee-card employee-invitation mb-4">
			<h3>{t("Приглашение в SupportOS")}</h3>
			<p className="employee-hint">
				{status.sentAt
					? t("Сотрудник ещё не подтвердил почту.")
					: t("Отправка приглашения ожидает завершения.")}
			</p>
			{status.canResend && (
				<Button type="button" onClick={() => setConfirm(true)}>
					{t("Повторить приглашение")}
				</Button>
			)}
			{confirm && (
				<BaseModal
					title={t("Отправить приглашение повторно?")}
					size="sm"
					onClose={() => setConfirm(false)}
				>
					<p className="break-all text-sm">
						{t("Новая ссылка будет отправлена на")} {user.email}.
					</p>
					<div className="ui-actions mt-5 justify-end gap-2">
						<Button variant="secondary" onClick={() => setConfirm(false)}>
							{t("Отмена")}
						</Button>
						<Button
							variant="primary"
							onClick={() => {
								setConfirm(false);
								void onSave({
									action: "user.invite.resend",
									id: user.id,
									confirmed: true,
								});
							}}
						>
							{t("Отправить письмо")}
						</Button>
					</div>
				</BaseModal>
			)}
		</section>
	);
}

function RolesChoice({
	roles,
	selected,
	onChange,
	disabled,
}: {
	roles: ManagedRole[];
	selected: string[];
	onChange: (ids: string[]) => void;
	disabled: boolean;
}) {
	return (
		<fieldset disabled={disabled} className="role-choice-grid min-w-0">
			<legend className="mb-3 text-sm font-semibold">
				{t("Роли сотрудника")}{" "}
				<span className="ml-2 text-xs font-normal text-muted">
					{t("Выбрано:")} {selected.length}
				</span>
			</legend>
			{roles.map((r) => (
				<label key={r.id} className="access-role-card">
					<input
						className="sr-only"
						type="checkbox"
						aria-label={r.name}
						checked={selected.includes(r.id)}
						onChange={(e) =>
							onChange(
								e.target.checked
									? [...selected, r.id]
									: selected.filter((id) => id !== r.id),
							)
						}
					/>
					<span className="access-role-heading">
						<span className="access-role-avatar" aria-hidden="true">
							{initials(r.name)}
						</span>
						<span className="font-semibold">{r.name}</span>
						<span className="access-role-state" aria-hidden="true">
							{selected.includes(r.id) ? t("Выбрана") : t("Добавить")}
						</span>
					</span>
					<span className="mt-3 block text-xs leading-5 text-muted">
						{r.description || t("Набор разрешений сотрудника")}
					</span>
					<span className="mt-3 block text-[11px] text-muted">
						{t("Разрешений:")} {r.permissions.length}
					</span>
				</label>
			))}
		</fieldset>
	);
}

export function CreateUser({
	roles,
	busy,
	canConfigureChatwoot = false,
	onSave,
	onCancel,
}: {
	roles: ManagedRole[];
	busy: boolean;
	canConfigureChatwoot?: boolean;
	onSave: (body: unknown) => Promise<void>;
	onCancel: () => void;
}) {
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [name, setName] = useState("");
	const [invite, setInvite] = useState(true);
	const [configureChatwoot, setConfigureChatwoot] = useState(false);
	const [agentName, setAgentName] = useState("");
	const [chatLimit, setChatLimit] = useState("4");
	const [inboxIds, setInboxIds] = useState<number[]>([]);
	const [teamIds, setTeamIds] = useState<number[]>([]);
	const [directory, setDirectory] =
		useState<Awaited<ReturnType<typeof chatwootService.inboxDirectory>>>();
	const [directoryError, setDirectoryError] = useState("");
	const [directoryAttempt, setDirectoryAttempt] = useState(0);
	const [confirmCreate, setConfirmCreate] = useState(false);
	const [selected, setSelected] = useState<string[]>(
		roles.some((r) => r.id === "support") ? ["support"] : [],
	);
	const canLink =
		invite &&
		canConfigureChatwoot &&
		roles.some(
			(role) =>
				selected.includes(role.id) && role.permissions.includes("chats.use"),
		);
	const linkChatwoot = canLink && configureChatwoot;
	// biome-ignore lint/correctness/useExhaustiveDependencies: directoryAttempt is the retry counter: bumping it reloads the directory.
	useEffect(() => {
		if (!linkChatwoot) return;
		let current = true;
		setDirectoryError("");
		void chatwootService
			.inboxDirectory()
			.then((result) => {
				if (current) setDirectory(result);
			})
			.catch((error) => {
				if (current)
					setDirectoryError(
						error instanceof Error
							? error.message
							: t("Не удалось загрузить проекты и группы"),
					);
			});
		return () => {
			current = false;
		};
	}, [linkChatwoot, directoryAttempt]);
	const selectMembership = (
		items: { id: number; name: string }[],
		values: number[],
		update: (ids: number[]) => void,
		title: string,
	) => (
		<fieldset className="min-w-0">
			<legend className="mb-1 text-xs font-medium">{title}</legend>
			<div className="supportos-scroll max-h-40 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
				{items.length ? (
					items.map((item) => (
						<label
							key={item.id}
							className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-surface-elevated"
						>
							<input
								type="checkbox"
								disabled={busy}
								checked={values.includes(item.id)}
								onChange={(event) =>
									update(
										event.target.checked
											? [...values, item.id]
											: values.filter((id) => id !== item.id),
									)
								}
							/>
							<span className="min-w-0 break-words">{item.name}</span>
						</label>
					))
				) : (
					<p className="text-xs text-muted">{t("Список пуст")}</p>
				)}
			</div>
		</fieldset>
	);
	return (
		<form
			className="employee-access-form employee-create-form"
			onSubmit={(e) => {
				e.preventDefault();
				setConfirmCreate(true);
			}}
		>
			<h3 className="font-semibold">{t("Новый личный аккаунт")}</h3>
			<div className="employee-fields">
				<Input
					aria-label={t("Имя нового сотрудника")}
					placeholder={t("Имя")}
					maxLength={120}
					value={name}
					onChange={(e) => setName(e.target.value)}
					disabled={busy}
				/>
				<Input
					type="email"
					aria-label={t("Почта нового аккаунта")}
					placeholder="Email"
					required
					value={email}
					onChange={(e) => setEmail(e.target.value)}
					disabled={busy}
				/>
				<label className="employee-field">
					<span>{t("Способ входа")}</span>
					<Select
						disabled={busy}
						value={invite ? "invite" : "password"}
						onChange={(e) => setInvite(e.target.value === "invite")}
					>
						<option value="invite">{t("Приглашение на почту")}</option>
						<option value="password">{t("Пароль вручную")}</option>
					</Select>
				</label>
				{!invite && (
					<Input
						type="password"
						autoComplete="new-password"
						aria-label={t("Пароль нового аккаунта")}
						placeholder={t("Пароль от 12 символов")}
						required
						minLength={12}
						maxLength={128}
						value={password}
						onChange={(e) => setPassword(e.target.value)}
						disabled={busy}
					/>
				)}
			</div>
			<RolesChoice
				roles={roles}
				selected={selected}
				onChange={setSelected}
				disabled={busy}
			/>
			{canLink && (
				<section className="employee-card space-y-3">
					<label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
						<input
							type="checkbox"
							disabled={busy}
							checked={configureChatwoot}
							onChange={(e) => setConfigureChatwoot(e.target.checked)}
						/>
						{t("Настроить агента Chatwoot")}
					</label>
					{linkChatwoot && (
						<>
							<div className="grid gap-3 sm:grid-cols-2">
								<label className="employee-field">
									<span>{t("Имя агента в чате")}</span>
									<Input
										value={agentName}
										onChange={(e) => setAgentName(e.target.value)}
										placeholder={name || t("Имя сотрудника")}
										disabled={busy}
										maxLength={100}
									/>
								</label>
								<label className="employee-field">
									<span>{t("Лимит активных чатов")}</span>
									<Input
										type="number"
										required
										min={1}
										max={250}
										value={chatLimit}
										onChange={(e) => setChatLimit(e.target.value)}
										disabled={busy}
									/>
								</label>
							</div>
							{directoryError ? (
								<div className="flex flex-wrap items-center gap-2 text-sm">
									<span role="alert">{directoryError}</span>
									<Button
										type="button"
										onClick={() => setDirectoryAttempt((value) => value + 1)}
									>
										{t("Повторить")}
									</Button>
								</div>
							) : directory ? (
								<div className="grid gap-3 sm:grid-cols-2">
									{selectMembership(
										directory.inboxes,
										inboxIds,
										setInboxIds,
										t("Проекты"),
									)}
									{selectMembership(
										directory.teams,
										teamIds,
										setTeamIds,
										t("Группы"),
									)}
								</div>
							) : (
								<LoadingState message={t("Загружаем проекты и группы…")} />
							)}
						</>
					)}
				</section>
			)}
			<p className="text-sm text-muted">
				{invite
					? t(
							"Сотрудник получит ссылку для подтверждения почты и установки пароля.",
						)
					: t("Передайте пароль сотруднику лично.")}
			</p>
			<Button
				type="submit"
				disabled={
					busy ||
					!selected.length ||
					(linkChatwoot && (!directory || Boolean(directoryError)))
				}
			>
				{invite ? t("Создать и пригласить") : t("Создать аккаунт")}
			</Button>{" "}
			<Button type="button" disabled={busy} onClick={onCancel}>
				{t("Отмена")}
			</Button>
			{confirmCreate && (
				<BaseModal
					title={
						invite
							? t("Создать аккаунт и отправить приглашение?")
							: t("Создать аккаунт?")
					}
					size="sm"
					onClose={() => setConfirmCreate(false)}
					closeDisabled={busy}
				>
					<p className="text-sm leading-7">
						{t("Вы уверены, что хотите создать аккаунт")}{" "}
						<strong className="break-all">{email}</strong>?
					</p>
					<p className="mt-3 text-xs leading-6 text-muted">
						{t("Роли:")}{" "}
						{roles
							.filter((role) => selected.includes(role.id))
							.map((role) => role.name)
							.join(", ")}
						{linkChatwoot &&
							t(". Агент Chatwoot · лимит {chatLimit}", { chatLimit })}
					</p>
					<div className="ui-actions justify-end gap-2 mt-5">
						<Button
							variant="secondary"
							disabled={busy}
							onClick={() => setConfirmCreate(false)}
						>
							{t("Отмена")}
						</Button>
						<Button
							variant="primary"
							disabled={busy}
							onClick={() => {
								setConfirmCreate(false);
								void onSave({
									action: "create",
									confirmed: true,
									email,
									...(invite
										? {
												delivery: "invite",
												...(linkChatwoot
													? {
															chatwoot: {
																name: agentName,
																maxActiveChats: Number(chatLimit),
																inboxIds,
																teamIds,
															},
														}
													: {}),
											}
										: { password }),
									display_name: name,
									roles: selected,
								});
							}}
						>
							{invite ? t("Отправить приглашение") : t("Да, создать аккаунт")}
						</Button>
					</div>
				</BaseModal>
			)}
		</form>
	);
}
export function EditUser({
	user,
	roles,
	permissions,
	editablePermissions,
	overrides,
	busy,
	self = false,
	onSave,
	onCancel,
}: {
	user: User;
	roles: ManagedRole[];
	permissions: Permission[];
	/** Permissions this administrator may grant or deny individually. */
	editablePermissions: Permission[];
	overrides: Overrides;
	busy: boolean;
	/** A Creator editing their own account: the Creator role and the active status stay. */
	self?: boolean;
	onSave: (body: unknown) => Promise<void>;
	onCancel?: () => void;
}) {
	const [name, setName] = useState(user.display_name);
	const [selected, setSelected] = useState(user.roles);
	const [status, setStatus] = useState(
		user.status === "pending" ? "active" : user.status,
	);
	const [personal, setPersonal] = useState<Overrides>(overrides);
	const changedOverrides =
		[...personal.grant].sort().join() !== [...overrides.grant].sort().join() ||
		[...personal.deny].sort().join() !== [...overrides.deny].sort().join();
	const effective = effectivePermissions(roles, selected, personal);
	return (
		<form
			className="employee-access-form"
			onSubmit={(e) => {
				e.preventDefault();
				void onSave({
					action: "user.update",
					payload: {
						id: user.id,
						version: user.version,
						display_name: name,
						roles: selected,
						status,
						...(changedOverrides ? { overrides: personal } : {}),
					},
				});
			}}
		>
			{user.status === "pending" && (
				<p className="text-sm text-muted">
					{t(
						"Новая заявка. Выберите роли и подтвердите регистрацию. До подтверждения доступ закрыт. Для отклонения выберите статус «Отключён».",
					)}
				</p>
			)}
			<div className="employee-card">
				<div className="employee-section-heading">
					<h3>{t("Личные данные")}</h3>
					<p>{t("Имя в команде и состояние аккаунта.")}</p>
				</div>
				<div className="employee-fields">
					<label className="employee-field">
						<span>{t("Имя сотрудника")}</span>
						<Input
							aria-label={t("Имя сотрудника")}
							value={name}
							maxLength={120}
							onChange={(e) => setName(e.target.value)}
							disabled={busy}
						/>
					</label>
					<label className="employee-field">
						<span>{t("Статус аккаунта")}</span>
						<Select
							aria-label={t("Статус аккаунта")}
							value={status}
							onChange={(e) => setStatus(e.target.value)}
							disabled={busy || self}
						>
							<option value="active">{t("Активен")}</option>
							<option value="disabled">{t("Отключён")}</option>
							<option value="pending">{t("Ожидает доступа")}</option>
						</Select>
					</label>
				</div>
			</div>
			<div className="employee-card">
				<RolesChoice
					roles={roles}
					selected={selected}
					onChange={(next) =>
						setSelected(
							self && !next.includes("creator") ? [...next, "creator"] : next,
						)
					}
					disabled={busy}
				/>
				{self && (
					<p className="employee-info mt-3">
						{t("Роль Creator и активный статус своего аккаунта снять нельзя.")}
					</p>
				)}
			</div>
			<div className="employee-card">
				<PersonalPermissions
					permissions={editablePermissions}
					roles={roles}
					selectedRoles={selected}
					value={personal}
					onChange={setPersonal}
					disabled={busy}
				/>
				<details className="employee-permissions">
					<summary>
						{t("Доступ после сохранения ·")}{" "}
						{status === "active" ? effective.length : 0} {t("разрешений")}
					</summary>
					<p>
						{status !== "active"
							? t("закрыт")
							: effective
									.map((id) => permissions.find((p) => p.id === id)?.name ?? id)
									.join(", ") || t("нет разрешений")}
						.
					</p>
				</details>
			</div>
			<div className="ui-actions employee-access-footer">
				<Button
					variant="primary"
					type="submit"
					disabled={busy || (status === "active" && !selected.length)}
				>
					{user.status === "pending" && status === "active"
						? t("Подтвердить и выдать роли")
						: t("Сохранить доступ")}
				</Button>
				{onCancel && (
					<Button type="button" disabled={busy} onClick={onCancel}>
						{t("Сбросить изменения")}
					</Button>
				)}
			</div>
		</form>
	);
}

type PersonalState = "role" | "grant" | "deny";

/** Individual permissions on top of the roles: grant one more, or take one away. */
export function PersonalPermissions({
	permissions,
	roles,
	selectedRoles,
	value,
	onChange,
	disabled,
}: {
	permissions: Permission[];
	roles: ManagedRole[];
	selectedRoles: string[];
	value: Overrides;
	onChange: (value: Overrides) => void;
	disabled: boolean;
}) {
	const fromRoles = new Set(effectivePermissions(roles, selectedRoles));
	const state = (id: string): PersonalState =>
		value.grant.includes(id)
			? "grant"
			: value.deny.includes(id)
				? "deny"
				: "role";
	const set = (id: string, next: PersonalState) =>
		onChange({
			grant: [
				...value.grant.filter((p) => p !== id),
				...(next === "grant" ? [id] : []),
			],
			deny: [
				...value.deny.filter((p) => p !== id),
				...(next === "deny" ? [id] : []),
			],
		});
	const groups = permissions.reduce<Record<string, Permission[]>>((all, p) => {
		const key = permissionGroup(p.id);
		all[key] ??= [];
		all[key].push(p);
		return all;
	}, {});
	const count = value.grant.length + value.deny.length;
	return (
		<fieldset disabled={disabled} className="personal-permissions min-w-0">
			<legend className="mb-1 text-sm font-semibold">
				{t("Индивидуальные права")}
				<span className="ml-2 text-xs font-normal text-muted">
					{count ? t("Изменено: {count}", { count }) : t("Как в ролях")}
				</span>
			</legend>
			<p className="mb-3 text-xs leading-5 text-muted">
				{t(
					"Дополняют роли только для этого сотрудника: выдайте отдельное разрешение или запретите то, что даёт роль.",
				)}
			</p>
			{Object.entries(groups).map(([group, items]) => (
				<details
					key={group}
					className="personal-permissions-group"
					open={items.some((p) => state(p.id) !== "role")}
				>
					<summary>
						{permissionGroupLabels[group] ?? group}
						<span className="text-xs text-muted">
							{items.filter((p) => state(p.id) !== "role").length || ""}
						</span>
					</summary>
					<ul>
						{items.map((p) => {
							const current = state(p.id);
							const has =
								current === "grant" ||
								(current === "role" && fromRoles.has(p.id));
							return (
								<li key={p.id} className="personal-permission">
									<span className="min-w-0 flex-1">
										<span className="block text-sm font-medium">{p.name}</span>
										<span className="block text-xs text-muted">
											{fromRoles.has(p.id)
												? t("Есть в ролях")
												: t("Нет в ролях")}
											{" · "}
											{has ? t("будет доступно") : t("недоступно")}
										</span>
									</span>
									<span
										className="personal-permission-choice"
										role="radiogroup"
										aria-label={p.name}
									>
										{(["role", "grant", "deny"] as const).map((option) => (
											<label
												key={option}
												data-state={option}
												data-checked={current === option || undefined}
											>
												<input
													className="sr-only"
													type="radio"
													name={`personal-${p.id}`}
													checked={current === option}
													onChange={() => set(p.id, option)}
													aria-label={`${p.name}: ${
														option === "role"
															? t("По роли")
															: option === "grant"
																? t("Выдать")
																: t("Запретить")
													}`}
												/>
												{option === "role"
													? t("По роли")
													: option === "grant"
														? t("Выдать")
														: t("Запретить")}
											</label>
										))}
									</span>
								</li>
							);
						})}
					</ul>
				</details>
			))}
		</fieldset>
	);
}
