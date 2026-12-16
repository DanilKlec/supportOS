import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { emptyMailDraft, MailComposer } from "@/features/mail/MailComposer";
import { type Mailbox, mailService } from "@/services/mail.service";
import { type ReplyProject, zammadService } from "@/services/zammad.service";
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
		queryKey: ["mail-cases", "reply-box", ticketId, project ?? ""],
		queryFn: ({ signal }) =>
			zammadService.replyBox(ticketId ?? "", project ?? null, signal),
		enabled: Boolean(ticketId && boxes.isSuccess && !own),
		retry: false,
		staleTime: 60_000,
	});
	const projectName = source.data?.project?.name ?? project?.trim() ?? "";
	const matches = projectMailboxes(
		mailboxes,
		source.data?.project ?? null,
		project,
		source.data?.teams,
	);
	const box =
		mailboxes.find(({ id }) => id === chosen) ??
		own ??
		(matches.length === 1 ? matches[0] : undefined) ??
		(!preferredBox && !projectName && mailboxes.length === 1
			? mailboxes[0]
			: undefined);
	const others = mailboxes.filter((item) => !matches.includes(item));
	const option = (item: Mailbox) => {
		const department = boxes.data?.departments?.find(
			({ id }) => id === item.department_id,
		);
		return (
			<option key={item.id} value={item.id}>
				{department ? `${item.address} · ${department.name}` : item.address}
			</option>
		);
	};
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
							{matches.length > 0 ? (
								<>
									<optgroup
										label={t("Ящики проекта {value}", { value: projectName })}
									>
										{matches.map(option)}
									</optgroup>
									{others.length > 0 && (
										<optgroup label={t("Другие ящики")}>
											{others.map(option)}
										</optgroup>
									)}
								</>
							) : (
								mailboxes.map(option)
							)}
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

const squash = (value?: string | null) =>
	(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * The person's mailboxes of the ticket's project: an address listed for the project
 * in the project directory, or an address that carries the project's name.
 */
export function projectMailboxes(
	mailboxes: Mailbox[],
	project: ReplyProject | null,
	name?: string | null,
	teams: string[] = [],
): Mailbox[] {
	const listed = new Set(
		project?.emails.map(({ email }) => email.trim().toLowerCase()) ?? [],
	);
	const keys = [
		...new Set(
			(project ? [project.name, project.slug] : [name])
				.map(squash)
				.filter((key) => key.length >= 3),
		),
	];
	if (!listed.size && !keys.length) return [];
	const found = mailboxes.filter((item) => {
		const address = item.address.trim().toLowerCase();
		if (listed.has(address)) return true;
		const local = squash(address);
		return keys.some((key) => local.includes(key));
	});
	if (found.length < 2) return found;
	// Same project, several teams: the agent's own team's mailbox, e.g. vip@ for VIP.
	const own = new Set(teams.map(squash).filter(Boolean));
	const typeOf = new Map(
		project?.emails.map(({ email, type }) => [
			email.trim().toLowerCase(),
			squash(type),
		]) ?? [],
	);
	const mine = found.filter((item) => {
		const address = item.address.trim().toLowerCase();
		const type = typeOf.get(address);
		return (
			(type && own.has(type)) ||
			[...own].some((team) => squash(address.split("@")[0]).includes(team))
		);
	});
	return mine.length ? mine : found;
}
