import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { emptyMailDraft, MailComposer } from "@/features/mail/MailComposer";
import { mailService } from "@/services/mail.service";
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
	onClose,
}: {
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
		queryKey: ["mail-cases", "mailboxes"],
		queryFn: async ({ signal }) => (await mailService.list(signal)).mailboxes,
		staleTime: 60_000,
	});
	const mailboxes = boxes.data ?? [];
	const [chosen, setChosen] = useState<string>();
	const box =
		mailboxes.find(({ id }) => id === (chosen ?? preferredBox)) ??
		(mailboxes.length === 1 ? mailboxes[0] : undefined);
	if (boxes.isPending) return null;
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
							{mailboxes.map((item) => (
								<option key={item.id} value={item.id}>
									{item.address}
								</option>
							))}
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
