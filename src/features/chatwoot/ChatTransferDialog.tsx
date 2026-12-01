import { useMutation, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { chatwootService } from "@/services/chatwoot.service";
import { useToast } from "@/shared/hooks/useToast";
import { BaseModal } from "@/shared/modals/BaseModal";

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
	const [recipientId, setRecipientId] = useState<number>();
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
		mutationFn: ({
			id,
			expectedAssignee,
		}: {
			id: number;
			name: string;
			expectedAssignee: number;
		}) => chatwootService.transfer(conversationId, id, expectedAssignee),
		onSuccess: (_, { name }) => {
			showToast(`Чат передан · ${name}`);
			onTransferred();
		},
	});
	const targets = roster.data?.targets ?? [];
	const recipient = targets.find(({ id }) => id === recipientId);
	const filter = search.trim().toLocaleLowerCase();
	const visible = targets.filter(({ name }) =>
		name.toLocaleLowerCase().includes(filter),
	);

	return (
		<BaseModal
			title="Передать чат"
			size="sm"
			onClose={onClose}
			closeDisabled={transfer.isPending}
		>
			<div className="space-y-4">
				{roster.isPending && (
					<output className="block text-sm text-muted">
						Загружаем список агентов…
					</output>
				)}
				{roster.isError && (
					<div className="space-y-2">
						<p role="alert" className="text-sm chat-text-danger">
							{roster.error.message}
						</p>
						<button
							type="button"
							className="ui-button ui-button--ghost"
							onClick={() => void roster.refetch()}
						>
							Повторить
						</button>
					</div>
				)}
				{roster.isSuccess &&
					(targets.length ? (
						<>
							<label className="block space-y-1 text-sm">
								<span>Найти агента</span>
								<input
									type="search"
									value={search}
									onChange={(event) => setSearch(event.target.value)}
									className="h-9 w-full rounded-lg border border-border bg-background px-3"
									disabled={transfer.isPending}
								/>
							</label>
							<fieldset
								className="supportos-scroll max-h-56 space-y-1 overflow-y-auto"
								disabled={transfer.isPending}
							>
								<legend className="sr-only">Агенты проекта</legend>
								{visible.map(({ id, name }) => (
									<label
										key={id}
										className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm hover:bg-surface-elevated"
									>
										<input
											type="radio"
											name={radioGroup}
											checked={recipientId === id}
											onChange={() => {
												setRecipientId(id);
												transfer.reset();
											}}
										/>
										<span>{name}</span>
									</label>
								))}
								{visible.length === 0 && (
									<p className="py-2 text-sm text-muted">Агенты не найдены.</p>
								)}
							</fieldset>
						</>
					) : (
						<p className="text-sm text-muted">
							В этом проекте нет других агентов для передачи.
						</p>
					))}
				{transfer.isError && (
					<p role="alert" className="text-sm chat-text-danger">
						{transfer.error.message}
					</p>
				)}
				<div className="modal-actions flex items-center gap-2">
					<button
						type="button"
						className="ui-button ui-button--ghost"
						onClick={onClose}
						disabled={transfer.isPending}
					>
						Отмена
					</button>
					<button
						type="button"
						className="ui-button ui-button--primary"
						disabled={!recipient || !roster.isSuccess || transfer.isPending}
						onClick={() => {
							if (recipient && roster.data)
								transfer.mutate({
									...recipient,
									expectedAssignee: roster.data.assigneeId,
								});
						}}
					>
						{transfer.isPending
							? "Передаём…"
							: recipient
								? `Передать · ${recipient.name}`
								: "Передать"}
					</button>
				</div>
			</div>
		</BaseModal>
	);
}
