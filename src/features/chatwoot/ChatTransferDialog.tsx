import { LoadingState } from "@/components/ui/LoadingState";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRightLeft, Check, Search, UsersRound } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui";
import {
	type ChatTransferTarget,
	chatwootService,
} from "@/services/chatwoot.service";
import { useToast } from "@/shared/hooks/useToast";
import { BaseModal } from "@/shared/modals/BaseModal";
import { ChatAvatar } from "./ChatAvatar";
import "./chat-transfer.css";
import { t } from "@/shared/i18n";
import { ErrorToast } from "@/shared/errors/error-toasts";

const availabilityRank = (target: ChatTransferTarget) => {
	if (!target.online) return 3;
	if (!target.accepting) return 2;
	return target.activeChats != null && target.activeChats >= target.limit
		? 1
		: 0;
};

/** The private note left for the colleague who receives the chat, or nothing without a comment. */
export function transferNote(recipient: string, comment: string) {
	const text = comment.trim();
	return text ? `Передаю чат · ${recipient}\n${text}` : "";
}

export function ChatTransferDialog({
	conversationId,
	onClose,
	onTransferred,
}: {
	conversationId: number;
	onClose: () => void;
	onTransferred: () => void;
}) {
	const [search, setSearch] = useState("");
	const [group, setGroup] = useState("");
	const [recipientId, setRecipientId] = useState<number>();
	const [comment, setComment] = useState("");
	const sentNote = useRef("");
	const radioGroup = useId();
	const { showToast } = useToast();
	const roster = useQuery({
		queryKey: ["chatwoot", "transfer-targets", conversationId],
		queryFn: ({ signal }) =>
			chatwootService.transferTargets(conversationId, signal),
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
	});
	const transfer = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: async ({
			id,
			expectedAssignee,
			teamId,
			name,
		}: {
			id: number;
			name: string;
			expectedAssignee: number;
			teamId?: number;
		}) => {
			// The comment goes in first, as a private note, while the chat is still ours to write in.
			const note = transferNote(name, comment);
			// A retry after a failed transfer must not post the same note twice.
			if (note && note !== sentNote.current) {
				await chatwootService.sendMessage(conversationId, note, true);
				sentNote.current = note;
			}
			return chatwootService.transfer(
				conversationId,
				id,
				expectedAssignee,
				teamId,
			);
		},
		onSuccess: (result, { name }) => {
			showToast(result?.warning ?? t("Чат передан · {name}", { name }));
			onTransferred();
		},
	});
	const targets = roster.data?.targets ?? [];
	const departments = [
		...new Map(
			targets
				.flatMap((agent) => agent.departments ?? [])
				.map((item) => [item.id, item]),
		).values(),
	].sort((a, b) => a.name.localeCompare(b.name, "ru"));
	const filter = search.trim().toLocaleLowerCase();
	const visible = targets
		.filter((agent) => {
			const teams = agent.departments ?? [];
			const inGroup =
				group === "" ||
				(group === "none"
					? teams.length === 0
					: teams.some(({ id }) => String(id) === group));
			return (
				inGroup &&
				[agent.name, agent.email, ...teams.map(({ name }) => name)].some(
					(value) => value?.toLocaleLowerCase().includes(filter),
				)
			);
		})
		.sort(
			(a, b) =>
				availabilityRank(a) - availabilityRank(b) ||
				a.name.localeCompare(b.name, "ru"),
		);
	const recipient = visible.find(({ id }) => id === recipientId);
	const recipientGroups = recipient?.departments ?? [];
	const department =
		recipientGroups.find(({ id }) => String(id) === group) ??
		(recipientGroups.length === 1 ? recipientGroups[0] : undefined);

	return (
		<BaseModal
			title={t("Передать чат #{conversationId}", { conversationId })}
			size="lg"
			onClose={onClose}
			closeDisabled={transfer.isPending}
			className="chat-transfer-dialog"
		>
			<div className="chat-transfer">
				{roster.isPending && (
					<LoadingState message={t("Загружаем агентов проекта…")} />
				)}
				{roster.isError && (
					<div className="chat-transfer-state">
						<p role="alert" className="chat-text-danger">
							{roster.error.message}
						</p>
						<Button
							size="small"
							variant="secondary"
							onClick={() => void roster.refetch()}
						>
							{t("Повторить")}
						</Button>
					</div>
				)}
				{roster.isSuccess &&
					(targets.length ? (
						<>
							<div className="chat-transfer-controls">
								<label className="chat-transfer-search">
									<Search size={17} aria-hidden="true" />
									<input
										type="search"
										value={search}
										aria-label={t("Найти агента")}
										placeholder={t("Имя, почта или команда")}
										onChange={(event) => setSearch(event.target.value)}
										disabled={transfer.isPending}
									/>
								</label>
								{departments.length > 0 && (
									<select
										aria-label={t("Команда")}
										value={group}
										disabled={transfer.isPending}
										onChange={(event) => setGroup(event.target.value)}
									>
										<option value="">{t("Все команды")}</option>
										{departments.map(({ id, name }) => (
											<option key={id} value={id}>
												{name}
											</option>
										))}
										{targets.some((agent) => !agent.departments?.length) && (
											<option value="none">{t("Без команды")}</option>
										)}
									</select>
								)}
							</div>
							<fieldset
								className="chat-transfer-roster supportos-scroll"
								disabled={transfer.isPending}
							>
								<legend className="sr-only">{t("Агенты проекта")}</legend>
								{visible.map((agent) => (
									<TransferAgent
										key={agent.id}
										agent={agent}
										group={radioGroup}
										checked={recipientId === agent.id}
										onSelect={() => {
											setRecipientId(agent.id);
											transfer.reset();
										}}
									/>
								))}
								{visible.length === 0 && (
									<p className="chat-transfer-state">
										{t("Агенты не найдены.")}
									</p>
								)}
							</fieldset>
						</>
					) : (
						<div className="chat-transfer-state">
							<UsersRound size={22} aria-hidden="true" />
							<p>{t("В проекте нет других агентов для передачи.")}</p>
						</div>
					))}
				{roster.isSuccess && targets.length > 0 && (
					<label className="chat-transfer-comment">
						<span>{t("Комментарий для коллеги")}</span>
						<textarea
							rows={2}
							maxLength={1000}
							value={comment}
							disabled={transfer.isPending}
							placeholder={t(
								"Что уже сделано и что осталось. Появится в чате как заметка",
							)}
							onChange={(event) => setComment(event.target.value)}
						/>
					</label>
				)}
				<ErrorToast message={transfer.isError ? transfer.error.message : undefined} />
				<div className="modal-actions chat-transfer-actions">
					{department && (
						<span className="chat-transfer-destination">
							{t("Команда")} <strong>{department.name}</strong>
						</span>
					)}
					<Button
						variant="ghost"
						onClick={onClose}
						disabled={transfer.isPending}
					>
						{t("Отмена")}
					</Button>
					<Button
						variant="primary"
						disabled={!recipient || !roster.isSuccess || transfer.isPending}
						onClick={() => {
							if (recipient && roster.data)
								transfer.mutate({
									...recipient,
									teamId: department?.id,
									expectedAssignee: roster.data.assigneeId,
								});
						}}
					>
						<ArrowRightLeft size={16} aria-hidden="true" />
						{transfer.isPending
							? t("Передаём…")
							: recipient
								? t("Передать · {name}", { name: recipient.name })
								: t("Передать")}
					</Button>
				</div>
			</div>
		</BaseModal>
	);
}

function TransferAgent({
	agent,
	group,
	checked,
	onSelect,
}: {
	agent: ChatTransferTarget;
	group: string;
	checked: boolean;
	onSelect: () => void;
}) {
	const presence =
		agent.online == null
			? t("Статус неизвестен")
			: agent.online
				? t("Онлайн")
				: t("Не в сети");
	const intake =
		agent.accepting == null
			? undefined
			: agent.accepting
				? t("Приём включён")
				: t("Приём выключен");
	const workload =
		agent.activeChats == null
			? undefined
			: t("{activeChats}/{limit} чатов", {
					activeChats: agent.activeChats,
					limit: agent.limit,
				});
	return (
		<label className="chat-transfer-agent">
			<input
				type="radio"
				className="sr-only"
				name={group}
				aria-label={agent.name}
				checked={checked}
				onChange={onSelect}
			/>
			<span
				className="chat-transfer-avatar"
				data-online={agent.online === true}
				aria-hidden="true"
			>
				<ChatAvatar src={agent.avatar} name={agent.name} />
			</span>
			<span className="chat-transfer-agent-copy">
				<span className="chat-transfer-identity">
					<strong>{agent.name}</strong>
					{agent.departments?.length ? (
						agent.departments.map(({ id, name, vip }) => (
							<span className="chat-transfer-team" data-vip={vip} key={id}>
								{name}
							</span>
						))
					) : (
						<span className="chat-transfer-detail">{t("Без команды")}</span>
					)}
				</span>
				{agent.email && (
					<span className="chat-transfer-detail">{agent.email}</span>
				)}
				<span className="chat-transfer-detail">
					{[presence, intake, workload].filter(Boolean).join(" · ")}
				</span>
			</span>
			{checked && (
				<Check size={18} className="shrink-0 text-accent" aria-hidden="true" />
			)}
		</label>
	);
}
