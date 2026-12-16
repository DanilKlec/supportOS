import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type MailThreadStatus, mailService } from "@/services/mail.service";
import { type MailCase, mailCasesService } from "@/services/mail-cases.service";
import { showErrorToast } from "@/shared/errors/error-toasts";
import { useActionToast } from "@/shared/hooks/useActionToast";
import { t } from "@/shared/i18n";
import type { MailTicket } from "./MailTickets";

type Change =
	| { kind: "status"; status: MailThreadStatus }
	| { kind: "assign" }
	| { kind: "tag"; tag: string };

/** Every letter behind the chosen cards, merged ones included. */
export function lettersOf(tickets: MailTicket[]): MailCase[] {
	const seen = new Map<string, MailCase>();
	for (const ticket of tickets)
		for (const item of [ticket.mail, ...ticket.related])
			seen.set(`${item.boxId}:${item.threadId}`, item);
	return [...seen.values()];
}

async function apply(item: MailCase, change: Change) {
	if (change.kind === "status")
		return mailService.threadState(item.boxId, {
			id: item.threadId,
			status: change.status,
		});
	if (change.kind === "assign")
		return mailService.threadState(item.boxId, {
			id: item.threadId,
			assignee: "me",
		});
	if (item.tags.includes(change.tag)) return;
	return mailCasesService.setTags(item.boxId, item.threadId, [
		...item.tags,
		change.tag,
	]);
}

/** One action for several letters at once: take, wait for the player, close or tag. */
export function MailBulkBar({
	selected,
	onClear,
}: {
	selected: MailTicket[];
	onClear: () => void;
}) {
	const client = useQueryClient();
	const notify = useActionToast();
	const [busy, setBusy] = useState(false);
	const tags = useQuery({
		queryKey: ["mail-cases", "tags"],
		queryFn: ({ signal }) => mailCasesService.tags(signal),
		staleTime: 60_000,
		retry: false,
	});
	const letters = lettersOf(selected);
	if (!selected.length) return null;
	const run = async (change: Change) => {
		setBusy(true);
		const results = await Promise.allSettled(
			letters.map((item) => apply(item, change)),
		);
		setBusy(false);
		void client.invalidateQueries({ queryKey: ["mail-cases"] });
		const failed = results.filter((result) => result.status === "rejected");
		if (failed.length)
			showErrorToast(
				t("Не удалось изменить писем: {count} из {total}", {
					count: failed.length,
					total: letters.length,
				}),
			);
		else {
			notify(t("Изменено писем: {count}", { count: letters.length }));
			onClear();
		}
	};
	return (
		<div
			className="mail-bulk-bar"
			role="toolbar"
			aria-label={t("Действия с выбранными письмами")}
		>
			<strong>{t("Выбрано писем: {count}", { count: letters.length })}</strong>
			<button
				type="button"
				disabled={busy}
				onClick={() => void run({ kind: "assign" })}
			>
				{t("Взять себе")}
			</button>
			<button
				type="button"
				disabled={busy}
				onClick={() => void run({ kind: "status", status: "pending" })}
			>
				{t("Ждём игрока")}
			</button>
			<button
				type="button"
				disabled={busy}
				onClick={() => void run({ kind: "status", status: "closed" })}
			>
				{t("Закрыть")}
			</button>
			{(tags.data?.tags.length ?? 0) > 0 && (
				<select
					aria-label={t("Поставить тег")}
					disabled={busy}
					value=""
					onChange={(event) =>
						event.target.value &&
						void run({ kind: "tag", tag: event.target.value })
					}
				>
					<option value="">{t("Поставить тег…")}</option>
					{tags.data?.tags.map((tag) => (
						<option key={tag.id} value={tag.id}>
							{tag.name}
						</option>
					))}
				</select>
			)}
			<button type="button" disabled={busy} onClick={onClear}>
				{t("Снять выбор")}
			</button>
		</div>
	);
}
