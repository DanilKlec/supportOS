import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { emptyMailDraft, MailComposer } from "@/features/mail/MailComposer";
import { type Mailbox, mailService } from "@/services/mail.service";
import { zammadService } from "@/services/zammad.service";
import { useActionToast } from "@/shared/hooks/useActionToast";
import { t } from "@/shared/i18n";
import { BaseModal } from "@/shared/modals/BaseModal";
import { useAuthStore } from "@/store/auth.store";
import "../mail/mail.css";
import "./mail-cases.css";

/** A letter to a player from any ticket: pick our mailbox, the rest is the usual composer. */
export function WriteToPlayer({
	email,
	subject,
	preferredBox,
	threadId,
	playerText,
	text,
	ticketId,
	project,
	onClose,
}: {
	/** The ticket the answer belongs to: tells which project its letter came to. */
	ticketId?: string;
	/** The player's project, from the ticket's request. */
	project?: string | null;
	/** The answer to start from, e.g. the team's result. */
	text?: string;
	email?: string | null;
	subject?: string;
	preferredBox?: string;
	/** The letter's thread in preferredBox: the answer joins it. */
	threadId?: string;
	/** What the player wrote, to offer translating the answer. */
	playerText?: string;
	onClose: () => void;
}) {
	const userId = useAuthStore((state) => state.session?.user.id);
	const notify = useActionToast();
	const boxes = useQuery({
		queryKey: ["mail-cases", "mailboxes-with-projects"],
		queryFn: ({ signal }) => mailService.list(signal),
		staleTime: 60_000,
	});
	const mailboxes = boxes.data?.mailboxes ?? [];
	const [chosen, setChosen] = useState<string>();
	// The answer goes from the mailbox the player wrote to, nobody has to pick it.
	const own = preferredBox
		? mailboxes.find(({ id }) => id === preferredBox)
		: undefined;
	// Another team answers from its own mailbox of the same project.
	const source = useQuery({
		queryKey: ["mail-cases", "reply-box", ticketId],
		queryFn: ({ signal }) => zammadService.replyBox(ticketId ?? "", signal),
		enabled: Boolean(ticketId && preferredBox && boxes.isSuccess && !own),
		retry: false,
		staleTime: 60_000,
	});
	const sameProject = projectMailbox(
		mailboxes,
		boxes.data?.departments ?? [],
		source.data?.departmentId ?? null,
		project,
	);
	const box =
		mailboxes.find(({ id }) => id === chosen) ??
		own ??
		sameProject ??
		(!preferredBox && mailboxes.length === 1 ? mailboxes[0] : undefined);
	if (boxes.isPending || source.isFetching) return null;
	if (!box)
		return (
			<BaseModal title={t("Написать игроку")} onClose={onClose} size="sm">
				<div className="mail-write-pick">
					<p>
						{mailboxes.length
							? t("С какого ящика отправить письмо?")
							: t("У вас нет доступа ни к одному почтовому ящику.")}
					</p>
					{mailboxes.length > 0 && (
						<select
							className="ui-input"
							aria-label={t("Ящик")}
							value=""
							onChange={(event) => setChosen(event.target.value)}
						>
							<option value="" disabled>
								{t("Выберите ящик")}
							</option>
							{mailboxes.map((item) => {
								const department = boxes.data?.departments?.find(
									({ id }) => id === item.department_id,
								);
								return (
									<option key={item.id} value={item.id}>
										{department
											? `${item.address} · ${department.name}`
											: item.address}
									</option>
								);
							})}
						</select>
					)}
				</div>
			</BaseModal>
		);
	return (
		<MailComposer
			key={`${userId ?? ""}:${box.id}`}
			box={box}
			userId={userId}
			draft={{
				...emptyMailDraft,
				to: email ?? "",
				subject: subject ?? "",
				...(text ? { text } : {}),
				...(threadId && box.id === preferredBox ? { threadId } : {}),
			}}
			playerText={playerText}
			onClose={onClose}
			onDone={(message) => {
				notify(message);
				onClose();
			}}
		/>
	);
}

/**
 * The person's own mailbox for the project the letter came to: the mailbox's project
 * (department) first, then the project named in the ticket. Only a single match counts.
 */
export function projectMailbox(
	mailboxes: Mailbox[],
	departments: { id: string; name: string }[],
	departmentId: string | null,
	project?: string | null,
): Mailbox | undefined {
	const only = (list: Mailbox[]) => (list.length === 1 ? list[0] : undefined);
	if (departmentId) {
		const match = only(
			mailboxes.filter((item) => item.department_id === departmentId),
		);
		if (match) return match;
	}
	const name = project?.trim().toLowerCase();
	if (!name) return undefined;
	const named = departments
		.filter((item) => item.name.trim().toLowerCase() === name)
		.map((item) => item.id);
	return only(
		mailboxes.filter(
			(item) => item.department_id && named.includes(item.department_id),
		),
	);
}
