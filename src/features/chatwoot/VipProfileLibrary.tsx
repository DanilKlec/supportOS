import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui";
import {
	chatwootService,
	type VipReplyProfile,
} from "@/services/chatwoot.service";
import { ChatAvatar } from "./ChatAvatar";
import { vipProfilesKey } from "./VipIdentityDialog";

export function VipProfileLibrary({
	profiles,
	onSaving,
}: {
	profiles: VipReplyProfile[];
	onSaving: (saving: boolean) => void;
}) {
	const [editing, setEditing] = useState<number>();
	if (!profiles.length) return null;

	return (
		<section
			aria-label="Профили для чатов"
			className="grid gap-3 border-t border-border px-5 py-4"
		>
			<h3 className="text-sm font-semibold">Профили для чатов</h3>
			<p className="text-xs text-muted">
				Добавьте имя и фото в свободный VIP-профиль. Выбранный профиль
				закрепляется за чатом.
			</p>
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
								{item.ready === false ? "Свободный VIP-профиль" : item.name}
							</strong>
							{item.locked ? (
								<span className="text-xs text-muted">Закреплён</span>
							) : (
								<Button
									type="button"
									variant="ghost"
									size="small"
									disabled={editing != null}
									onClick={() => setEditing(item.id)}
								>
									{item.ready === false ? "Создать профиль" : "Настроить"}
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
	onSaving,
	onClose,
}: {
	profile: VipReplyProfile;
	onSaving: (saving: boolean) => void;
	onClose: () => void;
}) {
	const [name, setName] = useState(profile.ready === false ? "" : profile.name);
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
			chatwootService.updateVipReplyProfile(profile.id, name.trim(), file),
		onMutate: () => onSaving(true),
		onSuccess: (updated) => {
			client.setQueryData<{ profiles: VipReplyProfile[] }>(
				vipProfilesKey,
				(previous) =>
					previous && {
						profiles: previous.profiles.map((item) =>
							item.id === updated.id ? { ...item, ...updated } : item,
						),
					},
			);
			onClose();
		},
		onError: () => void client.invalidateQueries({ queryKey: vipProfilesKey }),
		onSettled: () => onSaving(false),
	});
	const canSave = Boolean(
		name.trim() &&
			!save.isPending &&
			!fileError &&
			(profile.ready === false || name.trim() !== profile.name || file),
	);

	return (
		<form
			className="mt-3 grid gap-3 border-t border-border pt-3"
			onSubmit={(event) => {
				event.preventDefault();
				if (canSave) save.mutate();
			}}
		>
			<label className="grid gap-1 text-xs" htmlFor={`${formId}-name`}>
				Имя для клиентов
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
				Фото профиля
				<input
					id={`${formId}-photo`}
					type="file"
					accept="image/jpeg,image/png,image/webp,image/gif"
					disabled={save.isPending}
					onChange={(event) => {
						const next = event.target.files?.[0];
						const oversized = Boolean(next && next.size > 2 * 1024 * 1024);
						setFileError(oversized ? "Фото должно быть не больше 2 МБ." : "");
						setFile(oversized ? undefined : next);
					}}
				/>
			</label>
			{preview && (
				<img
					src={preview}
					className="size-12 rounded-full object-cover"
					alt="Предпросмотр фото"
				/>
			)}
			{(fileError || save.error) && (
				<p role="alert" className="text-xs text-danger">
					{fileError || save.error?.message}
				</p>
			)}
			<div className="flex justify-end gap-2">
				<Button
					type="button"
					size="small"
					variant="ghost"
					onClick={onClose}
					disabled={save.isPending}
				>
					Отмена
				</Button>
				<Button
					type="submit"
					size="small"
					variant="primary"
					disabled={!canSave}
					loading={save.isPending}
				>
					Сохранить
				</Button>
			</div>
		</form>
	);
}
