import { LoadingState } from "@/components/ui/LoadingState";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button } from "@/components/ui";
import {
	type ChatwootAgent,
	chatwootService,
} from "@/services/chatwoot.service";
import { t } from "@/shared/i18n";
import { ErrorToast } from "@/shared/errors/error-toasts";

export function VipProfilesSettings({
	teamId,
	agents,
	onClose,
}: {
	teamId: number;
	agents: ChatwootAgent[];
	onClose: () => void;
}) {
	const [operatorId, setOperator] = useState("");
	const [aliasId, setAlias] = useState("");
	const formId = useId();
	const client = useQueryClient();
	const settings = useQuery({
		queryKey: ["chatwoot", "vip-profiles", teamId],
		queryFn: ({ signal }) => chatwootService.vipProfiles(teamId, signal),
		retry: false,
	});
	const members = agents.filter(({ id }) =>
		settings.data?.memberIds.includes(id),
	);
	const agentName = (id: number) =>
		agents.find((agent) => agent.id === id)?.name ?? `#${id}`;
	const refresh = async () => {
		await Promise.all([
			settings.refetch(),
			client.invalidateQueries({
				queryKey: ["chatwoot", "vip-reply-profiles"],
			}),
			client.invalidateQueries({ queryKey: ["chatwoot", "transfer-targets"] }),
		]);
	};
	const save = useMutation({
		mutationFn: () =>
			chatwootService.saveVipProfile(
				teamId,
				Number(operatorId),
				Number(aliasId),
			),
		onSuccess: async () => {
			setOperator("");
			setAlias("");
			await refresh();
		},
	});
	const disable = useMutation({
		mutationFn: (id: number) => chatwootService.disableVipProfile(teamId, id),
		onSuccess: refresh,
	});
	const busy = save.isPending || disable.isPending;
	const canSave = Boolean(
		operatorId &&
			aliasId &&
			operatorId !== aliasId &&
			!busy &&
			settings.data?.platformConfigured,
	);
	const error = settings.error || save.error || disable.error;
	const field =
		"min-w-0 w-full rounded-lg border border-border bg-background p-2 text-sm";
	return (
		<div className="space-y-4">
			<div className="flex items-center justify-between gap-2">
				<h3 className="text-sm font-semibold">{t("Имена для VIP-ответов")}</h3>
				<Button
					type="button"
					size="small"
					variant="ghost"
					onClick={onClose}
					disabled={busy}
				>
					{t("Назад")}
				</Button>
			</div>
			<p className="text-xs text-muted">
				{t(
					"Здесь можно привязать уже существующий профиль Chatwoot. Новые профили сотрудники VIP создают в своём меню агента.",
				)}
			</p>
			<ErrorToast message={error ? error.message : undefined} />
			{settings.isPending && (
				<LoadingState message={t("Загружаем профили…")} />
			)}
			{settings.data && (
				<>
					{!settings.data.platformConfigured && (
						<p className="text-xs text-muted">
							{t(
								"Для новых подключений администратор настраивает общий Platform App Chatwoot.",
							)}
						</p>
					)}
					{settings.data.profiles.length > 0 && (
						<ul className="space-y-2">
							{settings.data.profiles.map(
								({ operator_agent_id, vip_agent_id }) => (
									<li
										key={vip_agent_id}
										className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2 text-xs"
									>
										<span>
											{agentName(operator_agent_id)} →{" "}
											<strong>{agentName(vip_agent_id)}</strong>
										</span>
										<Button
											type="button"
											variant="ghost"
											size="small"
											disabled={busy}
											onClick={() => {
												save.reset();
												disable.mutate(vip_agent_id);
											}}
										>
											{t("Отключить")}
										</Button>
									</li>
								),
							)}
						</ul>
					)}
					<form
						className="space-y-3"
						onSubmit={(event) => {
							event.preventDefault();
							if (canSave) {
								disable.reset();
								save.mutate();
							}
						}}
					>
						<div className="grid gap-2 sm:grid-cols-2">
							<label
								htmlFor={`${formId}-operator`}
								className="grid gap-1 text-xs"
							>
								{t("Сотрудник")}
								<select
									id={`${formId}-operator`}
									className={field}
									value={operatorId}
									disabled={busy || !settings.data.platformConfigured}
									onChange={(event) => {
										setOperator(event.target.value);
										if (event.target.value === aliasId) {
											setAlias("");
										}
										save.reset();
									}}
								>
									<option value="">{t("Выберите сотрудника")}</option>
									{members.map(({ id, name }) => (
										<option key={id} value={id}>
											{name}
										</option>
									))}
								</select>
							</label>
							<label htmlFor={`${formId}-alias`} className="grid gap-1 text-xs">
								{t("Отдельный VIP-профиль")}
								<select
									id={`${formId}-alias`}
									className={field}
									value={aliasId}
									disabled={busy || !settings.data.platformConfigured}
									onChange={(event) => {
										setAlias(event.target.value);
										save.reset();
									}}
								>
									<option value="">{t("Выберите профиль")}</option>
									{members
										.filter(
											({ id, role }) =>
												String(id) !== operatorId && role === "agent",
										)
										.map(({ id, available_name, name }) => (
											<option key={id} value={id}>
												{available_name || name}
											</option>
										))}
								</select>
							</label>
						</div>
						<Button
							type="submit"
							size="small"
							variant="primary"
							loading={save.isPending}
							disabled={!canSave}
						>
							{t("Связать профили")}
						</Button>
					</form>
				</>
			)}
		</div>
	);
}
