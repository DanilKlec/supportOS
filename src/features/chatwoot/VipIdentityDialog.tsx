import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui";
import {
	chatwootService,
	type VipPreviousIdentity,
	type VipProfileId,
	type VipReplyProfile,
	type VipReplyProfiles,
} from "@/services/chatwoot.service";
import { t } from "@/shared/i18n";
import { BaseModal } from "@/shared/modals/BaseModal";
import { ChatAvatar } from "./ChatAvatar";
import { ErrorToast } from "@/shared/errors/error-toasts";

export const vipProfilesKey = ["chatwoot", "vip-reply-profiles"] as const;
export const vipChatIdentityKey = (id: number | null) =>
	["chatwoot", "vip-chat-identity", id] as const;

export function VipIdentityDialog({
	conversationId,
	profiles,
	primaryProfile,
	assigned = false,
	onEditProfiles,
	onClose,
	onChosen = onClose,
	previous,
}: {
	previous?: VipPreviousIdentity;
	conversationId: number;
	profiles: VipReplyProfile[];
	primaryProfile?: VipReplyProfiles["primaryProfile"];
	assigned?: boolean;
	onEditProfiles?: () => void;
	onClose: () => void;
	onChosen?: () => void;
}) {
	const options: Array<
		Pick<VipReplyProfile, "name" | "avatar"> & { id: VipProfileId | null }
	> = [
		{
			id: null,
			name: primaryProfile?.name ?? t("Основной профиль"),
			avatar: primaryProfile?.avatar,
		},
		...profiles,
	];
	const previousId = previousOption(options, previous);
	const [selected, setSelected] = useState<VipProfileId | null | undefined>(
		() => previousId,
	);
	const [draft, setDraft] = useState<string>();
	const chosen = useRef(false);
	const fieldId = useId();
	const queryClient = useQueryClient();
	const profile = profiles.find(({ id }) => id === selected);
	const name = draft ?? profile?.name ?? "";
	const save = useMutation({
		mutationFn: async () => {
			if (selected === undefined)
				throw new Error(t("Выберите профиль для чата."));
			if (
				profile &&
				typeof profile.id === "number" &&
				!profile.locked &&
				name.trim() !== profile.name
			) {
				const updated = await chatwootService.updateVipReplyProfile(
					profile.id,
					name.trim(),
				);
				if (!("profiles" in updated))
					queryClient.setQueryData<VipReplyProfiles>(
						vipProfilesKey,
						(previous) =>
							previous && {
								...previous,
								profiles: previous.profiles.map((item) =>
									item.id === updated.id ? { ...item, ...updated } : item,
								),
							},
					);
			}
			return chatwootService.chooseVipChatIdentity(conversationId, selected);
		},
		onSuccess: ({ identity }) => {
			queryClient.setQueryData(vipChatIdentityKey(conversationId), {
				eligible: true,
				identity,
			});
			queryClient.setQueryData<VipReplyProfiles>(
				vipProfilesKey,
				(previous) =>
					previous &&
					(typeof identity.profileId !== "number"
						? previous
						: {
								...previous,
								profiles: previous.profiles.map((item) =>
									item.id === identity.profileId
										? { ...item, locked: true }
										: item,
								),
							}),
			);
			chosen.current = true;
			onChosen();
		},
		onError: () =>
			void queryClient.invalidateQueries({
				queryKey: vipChatIdentityKey(conversationId),
			}),
	});

	return (
		<BaseModal
			title={
				assigned
					? t("Вам назначен чат #{conversationId}", { conversationId })
					: t("Выберите профиль для чата #{conversationId}", { conversationId })
			}
			size="md"
			onClose={onClose}
			closeDisabled={save.isPending}
			restoreFocusWhen={() => !assigned || !chosen.current}
		>
			<form
				className="grid gap-4"
				onSubmit={(event) => {
					event.preventDefault();
					if (
						selected !== undefined &&
						!save.isPending &&
						(!profile || name.trim())
					)
						save.mutate();
				}}
			>
				{previous?.name || previousId !== undefined ? (
					<p className="text-sm" role="note">
						{t("В чате #{conversationId} игрок общался с вами как «{value}».", {
							conversationId: previous?.conversationId,
							value:
								previous?.name ??
								options.find(({ id }) => id === previousId)?.name,
						})}
						{previousId === undefined &&
							t(" Такого профиля сейчас нет в списке.")}
					</p>
				) : null}
				<fieldset
					onKeyDown={(event) => {
						const index = /^Digit([1-9])$/.exec(event.code)?.[1];
						const item = index ? options[Number(index) - 1] : undefined;
						if (
							!item ||
							event.altKey ||
							event.ctrlKey ||
							event.metaKey ||
							(event.target instanceof HTMLInputElement &&
								event.target.type !== "radio")
						)
							return;
						event.preventDefault();
						setSelected(item.id);
						setDraft(undefined);
						save.reset();
					}}
					disabled={save.isPending}
					className="grid gap-2 sm:grid-cols-2"
				>
					<legend className="pb-2 text-sm text-muted">
						{t("Выберите имя и фото, которые клиент увидит в этом чате.")}
					</legend>
					{options.map((item, index) => (
						<label
							key={item.id ?? "main"}
							className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-background p-3 text-sm has-checked:border-accent has-focus-visible:outline-2 has-focus-visible:outline-accent"
						>
							<input
								type="radio"
								className="sr-only"
								name={fieldId}
								checked={selected === item.id}
								onChange={() => {
									setSelected(item.id);
									setDraft(undefined);
									save.reset();
								}}
							/>
							<span
								className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-elevated text-accent"
								aria-hidden="true"
							>
								<ChatAvatar src={item.avatar} name={item.name} />
							</span>
							<span className="grid min-w-0 gap-0.5">
								<span className="break-words">{item.name}</span>
								{previousId !== undefined && item.id === previousId && (
									<span className="text-xs text-accent">
										{t("Игрок знает вас так")}
									</span>
								)}
							</span>
							{index < 9 && (
								<span
									className="ml-auto font-mono text-[11px] text-muted"
									title={t("Клавиша {value}", { value: index + 1 })}
								>
									{index + 1}
								</span>
							)}
						</label>
					))}
				</fieldset>
				{profiles.length === 0 && onEditProfiles && (
					<p className="text-sm text-muted">
						{t(
							"Задайте имя и фото в настройках VIP-профилей, чтобы добавить ещё вариант.",
						)}
					</p>
				)}
				{profile && typeof profile.id === "number" && !profile.locked && (
					<label htmlFor={`${fieldId}-name`} className="grid gap-1.5 text-sm">
						{t("VIP-имя для клиентов")}
						<input
							id={`${fieldId}-name`}
							value={name}
							maxLength={100}
							required
							disabled={save.isPending}
							className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus-visible:outline-accent"
							onChange={(event) => {
								setDraft(event.target.value);
								save.reset();
							}}
						/>
					</label>
				)}
				<ErrorToast message={save.isError ? save.error.message : undefined} />
				<div className="modal-actions flex flex-wrap justify-end gap-2">
					{onEditProfiles && (
						<Button
							type="button"
							variant="ghost"
							className="mr-auto"
							onClick={onEditProfiles}
							disabled={save.isPending}
						>
							{t("Настроить VIP-профили")}
						</Button>
					)}
					<Button
						type="button"
						variant="ghost"
						onClick={onClose}
						disabled={save.isPending}
					>
						{t("Позже")}
					</Button>
					<Button
						type="submit"
						variant="primary"
						disabled={
							selected === undefined || Boolean(profile && !name.trim())
						}
						loading={save.isPending}
					>
						{t("Войти в чат")}
					</Button>
				</div>
			</form>
		</BaseModal>
	);
}

/** Finds the option the client already knows: by saved id first, otherwise by the shown name. */
export function previousOption(
	options: ReadonlyArray<{ id: VipProfileId | null; name: string }>,
	previous: VipPreviousIdentity | undefined,
): VipProfileId | null | undefined {
	if (!previous) return undefined;
	if (previous.profileId !== undefined)
		return options.some(({ id }) => id === previous.profileId)
			? previous.profileId
			: undefined;
	const name = previous.name?.trim().toLocaleLowerCase("ru");
	if (!name) return undefined;
	return options.find(
		(option) => option.name.trim().toLocaleLowerCase("ru") === name,
	)?.id;
}
