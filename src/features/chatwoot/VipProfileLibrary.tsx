import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui";
import {
	chatwootService,
	type VipProfileId,
	type VipProfileTeam,
	type VipReplyProfile,
	type VipReplyProfiles,
} from "@/services/chatwoot.service";
import { t } from "@/shared/i18n";
import { ChatAvatar } from "./ChatAvatar";
import { vipProfilesKey } from "./VipIdentityDialog";
import { ErrorToast } from "@/shared/errors/error-toasts";

export function VipProfileLibrary({
	data,
	onSaving,
}: {
	data: VipReplyProfiles;
	onSaving: (saving: boolean) => void;
}) {
	const [editing, setEditing] = useState<VipProfileId>();
	const { profiles, teams = [], canCreate = false } = data;

	return (
		<section
			aria-label={t("Профили для чатов")}
			className="grid gap-3 border-t border-border px-5 py-4"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h3 className="text-sm font-semibold">{t("Профили для чатов")}</h3>
				{canCreate && teams.length > 0 && (
					<Button
						type="button"
						variant="primary"
						size="small"
						disabled={editing != null}
						onClick={() => setEditing("new")}
					>
						{t("Создать профиль")}
					</Button>
				)}
			</div>
			{!canCreate && teams.length > 0 && (
				<p className="text-xs text-muted">
					{data.creationError ??
						t(
							"Создание профилей недоступно до подключения серверной интеграции Chatwoot.",
						)}
				</p>
			)}
			{editing === "new" && (
				<VipProfileForm
					teams={data.native ? teams.slice(0, 1) : teams}
					onSaving={onSaving}
					onClose={() => setEditing(undefined)}
				/>
			)}
			{profiles.length === 0 && editing !== "new" && canCreate && (
				<p className="text-xs text-muted">
					{t("Добавьте имя и фото, которые клиенты будут видеть в чате.")}
				</p>
			)}
			<ul className="grid gap-2">
				{profiles.map((item) => (
					<li
						key={item.id}
						className="rounded-xl border border-border bg-background p-2.5"
					>
						<div className="flex min-w-0 items-center gap-2.5">
							<span
								className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-elevated text-accent"
								aria-hidden="true"
							>
								<ChatAvatar src={item.avatar} name={item.name} />
							</span>
							<strong className="min-w-0 flex-1 break-words text-sm">
								{item.ready === false ? t("Свободный VIP-профиль") : item.name}
							</strong>
							{item.locked ? (
								<span className="text-xs text-muted">{t("Закреплён")}</span>
							) : (
								<Button
									type="button"
									variant="ghost"
									size="small"
									disabled={editing != null}
									onClick={() => setEditing(item.id)}
								>
									{item.ready === false
										? t("Задать имя и фото")
										: t("Настроить")}
								</Button>
							)}
						</div>
						{editing === item.id && !item.locked && (
							<VipProfileForm
								profile={item}
								onSaving={onSaving}
								onClose={() => setEditing(undefined)}
							/>
						)}
					</li>
				))}
			</ul>
		</section>
	);
}

function VipProfileForm({
	profile,
	teams = [],
	onSaving,
	onClose,
}: {
	profile?: VipReplyProfile;
	teams?: VipProfileTeam[];
	onSaving: (saving: boolean) => void;
	onClose: () => void;
}) {
	const [name, setName] = useState(
		!profile || profile.ready === false ? "" : profile.name,
	);
	const [teamId, setTeamId] = useState(teams[0]?.id);
	const [requestId] = useState(() => (profile ? "" : crypto.randomUUID()));
	const [file, setFile] = useState<File>();
	const [preview, setPreview] = useState("");
	const [fileError, setFileError] = useState("");
	const formId = useId();
	const client = useQueryClient();
	useEffect(() => {
		if (!file) {
			setPreview("");
			return;
		}
		const url = URL.createObjectURL(file);
		setPreview(url);
		return () => URL.revokeObjectURL(url);
	}, [file]);
	const save = useMutation({
		mutationFn: () =>
			profile
				? chatwootService.updateVipReplyProfile(profile.id, name.trim(), file)
				: chatwootService.createVipReplyProfile(
						Number(teamId),
						requestId,
						name.trim(),
						file,
					),
		onMutate: () => onSaving(true),
		onSuccess: (updated) => {
			client.setQueryData<VipReplyProfiles>(vipProfilesKey, (previous) => {
				if (!previous) return previous;
				if ("profiles" in updated) return { ...previous, ...updated };
				const exists = previous.profiles.some(({ id }) => id === updated.id);
				return {
					...previous,
					profiles: exists
						? previous.profiles.map((item) =>
								item.id === updated.id ? { ...item, ...updated } : item,
							)
						: [...previous.profiles, { teamId: Number(teamId), ...updated }],
				};
			});
			onClose();
		},
		onError: () => void client.invalidateQueries({ queryKey: vipProfilesKey }),
		onSettled: () => onSaving(false),
	});
	const canSave = Boolean(
		name.trim() &&
			!save.isPending &&
			!fileError &&
			(profile
				? profile.ready === false || name.trim() !== profile.name || file
				: teamId),
	);

	return (
		<form
			className="mt-3 grid gap-3 border-t border-border pt-3"
			onSubmit={(event) => {
				event.preventDefault();
				if (canSave) save.mutate();
			}}
		>
			{!profile && teams.length > 1 && (
				<label className="grid gap-1 text-xs" htmlFor={`${formId}-team`}>
					{t("VIP-команда")}
					<select
						id={`${formId}-team`}
						className="ui-input w-full"
						disabled={save.isPending}
						value={teamId}
						onChange={(event) => setTeamId(Number(event.target.value))}
					>
						{teams.map(({ id, name: teamName }) => (
							<option key={id} value={id}>
								{teamName}
							</option>
						))}
					</select>
				</label>
			)}
			<label className="grid gap-1 text-xs" htmlFor={`${formId}-name`}>
				{t("Имя для клиентов")}
				<input
					id={`${formId}-name`}
					className="ui-input w-full"
					value={name}
					required
					maxLength={100}
					disabled={save.isPending}
					onChange={(event) => setName(event.target.value)}
				/>
			</label>
			<label className="grid gap-1 text-xs" htmlFor={`${formId}-photo`}>
				{t("Фото профиля")}
				<input
					id={`${formId}-photo`}
					type="file"
					accept="image/jpeg,image/png,image/webp,image/gif"
					disabled={save.isPending}
					onChange={(event) => {
						const next = event.target.files?.[0];
						const oversized = Boolean(next && next.size > 2 * 1024 * 1024);
						setFileError(
							oversized ? t("Фото должно быть не больше 2 МБ.") : "",
						);
						setFile(oversized ? undefined : next);
					}}
				/>
			</label>
			{preview && (
				<img
					src={preview}
					className="size-12 rounded-full object-cover"
					alt={t("Предпросмотр фото")}
				/>
			)}
			<ErrorToast message={(fileError || save.error) ? fileError || save.error?.message : undefined} />
			<div className="flex justify-end gap-2">
				<Button
					type="button"
					size="small"
					variant="ghost"
					onClick={onClose}
					disabled={save.isPending}
				>
					{t("Отмена")}
				</Button>
				<Button
					type="submit"
					size="small"
					variant="primary"
					disabled={!canSave}
					loading={save.isPending}
				>
					{profile ? t("Сохранить") : t("Создать")}
				</Button>
			</div>
		</form>
	);
}
