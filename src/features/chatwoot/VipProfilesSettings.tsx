import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button } from "@/components/ui";
import {
	type ChatwootAgent,
	chatwootService,
} from "@/services/chatwoot.service";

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
	const [token, setToken] = useState("");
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
				token.trim() || undefined,
			),
		onSuccess: async () => {
			setOperator("");
			setAlias("");
			setToken("");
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
			(token.trim().length >= 16 ||
				(!token.trim() && settings.data?.platformConfigured)),
	);
	const error = settings.error || save.error || disable.error;
	const field =
		"min-w-0 w-full rounded-lg border border-border bg-background p-2 text-sm";
	return (
		<div className="space-y-4">
			<div className="flex items-center justify-between gap-2">
				<h3 className="text-sm font-semibold">Имена для VIP-ответов</h3>
				<Button
					type="button"
					size="small"
					variant="ghost"
					onClick={onClose}
					disabled={busy}
				>
					Назад
				</Button>
			</div>
			<p className="text-xs text-muted">
				Добавьте в эту команду основной профиль сотрудника и отдельный профиль
				агента Chatwoot с именем для клиентов. Затем свяжите их здесь.
			</p>
			{error && (
				<p role="alert" className="text-xs chat-text-danger">
					{error.message}
				</p>
			)}
			{settings.isPending && (
				<output className="text-xs text-muted">Загружаем профили…</output>
			)}
			{settings.data && (
				<>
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
											Отключить
										</Button>
									</li>
								),
							)}
						</ul>
					)}
					<form
						className="space-y-3"
						autoComplete="off"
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
								Сотрудник
								<select
									id={`${formId}-operator`}
									className={field}
									value={operatorId}
									disabled={busy}
									onChange={(event) => {
										setOperator(event.target.value);
										if (event.target.value === aliasId) {
											setAlias("");
											setToken("");
										}
										save.reset();
									}}
								>
									<option value="">Выберите сотрудника</option>
									{members.map(({ id, name }) => (
										<option key={id} value={id}>
											{name}
										</option>
									))}
								</select>
							</label>
							<label htmlFor={`${formId}-alias`} className="grid gap-1 text-xs">
								Отдельный VIP-профиль
								<select
									id={`${formId}-alias`}
									className={field}
									value={aliasId}
									disabled={busy}
									onChange={(event) => {
										setAlias(event.target.value);
										setToken("");
										save.reset();
									}}
								>
									<option value="">Выберите профиль</option>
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
						<label htmlFor={`${formId}-token`} className="grid gap-1 text-xs">
							API-токен отдельного профиля
							{settings.data.platformConfigured ? " (необязательно)" : ""}
							<input
								id={`${formId}-token`}
								type="password"
								className={field}
								autoComplete="new-password"
								spellCheck={false}
								maxLength={512}
								required={!settings.data.platformConfigured}
								disabled={busy}
								value={token}
								onChange={(event) => {
									setToken(event.target.value);
									save.reset();
								}}
							/>
							{!settings.data.platformConfigured && (
								<span className="text-muted">
									Найдите Access Token в настройках отдельного профиля Chatwoot.
								</span>
							)}
						</label>
						<Button
							type="submit"
							size="small"
							variant="primary"
							loading={save.isPending}
							disabled={!canSave}
						>
							Связать профили
						</Button>
					</form>
				</>
			)}
		</div>
	);
}
