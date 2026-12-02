import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui";
import {
	chatwootService,
	type VipProfileId,
	type VipReplyProfile,
	type VipReplyProfiles,
} from "@/services/chatwoot.service";
import { BaseModal } from "@/shared/modals/BaseModal";
import { ChatAvatar } from "./ChatAvatar";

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
}: {
	conversationId: number;
	profiles: VipReplyProfile[];
	primaryProfile?: VipReplyProfiles["primaryProfile"];
	assigned?: boolean;
	onEditProfiles?: () => void;
	onClose: () => void;
	onChosen?: () => void;
}) {
	const [selected, setSelected] = useState<VipProfileId | null>();
	const [draft, setDraft] = useState<string>();
	const chosen = useRef(false);
	const fieldId = useId();
	const queryClient = useQueryClient();
	const profile = profiles.find(({ id }) => id === selected);
	const name = draft ?? profile?.name ?? "";
	const save = useMutation({
		mutationFn: async () => {
			if (selected === undefined) throw new Error("Выберите профиль для чата.");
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
					? `Вам назначен чат #${conversationId}`
					: `Выберите профиль для чата #${conversationId}`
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
				<fieldset
					disabled={save.isPending}
					className="grid gap-2 sm:grid-cols-2"
				>
					<legend className="pb-2 text-sm text-muted">
						Выберите имя и фото, которые клиент увидит в этом чате.
					</legend>
					{[
						{
							id: null,
							name: primaryProfile?.name ?? "Основной профиль",
							avatar: primaryProfile?.avatar,
						},
						...profiles,
					].map((item) => (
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
							<span className="min-w-0 break-words">{item.name}</span>
						</label>
					))}
				</fieldset>
				{profiles.length === 0 && onEditProfiles && (
					<p className="text-sm text-muted">
						Задайте имя и фото в настройках VIP-профилей, чтобы добавить ещё
						вариант.
					</p>
				)}
				{profile && typeof profile.id === "number" && !profile.locked && (
					<label htmlFor={`${fieldId}-name`} className="grid gap-1.5 text-sm">
						VIP-имя для клиентов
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
				{save.isError && (
					<p className="text-sm text-danger" role="alert">
						{save.error.message}
					</p>
				)}
				<div className="modal-actions flex flex-wrap justify-end gap-2">
					{onEditProfiles && (
						<Button
							type="button"
							variant="ghost"
							className="mr-auto"
							onClick={onEditProfiles}
							disabled={save.isPending}
						>
							Настроить VIP-профили
						</Button>
					)}
					<Button
						type="button"
						variant="ghost"
						onClick={onClose}
						disabled={save.isPending}
					>
						Позже
					</Button>
					<Button
						type="submit"
						variant="primary"
						disabled={
							selected === undefined || Boolean(profile && !name.trim())
						}
						loading={save.isPending}
					>
						Войти в чат
					</Button>
				</div>
			</form>
		</BaseModal>
	);
}
