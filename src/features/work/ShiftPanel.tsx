import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Clock, LogOut, NotebookPen, Users } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button, Field, Select, Textarea } from "@/components/ui";
import { chatwootService } from "@/services/chatwoot.service";
import { mailService } from "@/services/mail.service";
import {
	type Handover,
	type HandoverItem,
	type PersonStatus,
	type WorkStatus,
	workService,
} from "@/services/work.service";
import { zammadService } from "@/services/zammad.service";
import { showErrorToast } from "@/shared/errors/error-toasts";
import { useModalFocus } from "@/shared/hooks/useModalFocus";
import { t } from "@/shared/i18n";
import type { WorkItem } from "./work-queue";

export const statusLabel: Record<WorkStatus, string> = {
	online: "На линии",
	break: "Перерыв",
	training: "Обучение",
	offline: "Не на смене",
};
const statuses = Object.keys(statusLabel) as WorkStatus[];

/** Where a hand-over item leads: the chat, the ticket or the letter. */
export function itemTarget(
	key: string,
): Pick<WorkItem, "chatId" | "ticketId" | "mail"> | null {
	const [kind, first, ...rest] = key.split(":");
	if (kind === "chat" && /^\d+$/.test(first ?? ""))
		return { chatId: Number(first) };
	if (kind === "ticket" && first) return { ticketId: first };
	if (kind === "mail" && first && rest.length)
		return { mail: { boxId: first, threadId: rest.join(":") } };
	return null;
}

/** "since 14:05" for a status, in the person's own clock. */
const sinceTime = (value: string | null) =>
	value
		? new Date(value).toLocaleTimeString([], {
				hour: "2-digit",
				minute: "2-digit",
			})
		: "";

export const workKeys = {
	status: ["work", "status"] as const,
	handovers: ["work", "handovers"] as const,
};

/**
 * Changes the person's status. Off the line, chats stop coming to them too, and
 * automatic assignment of letters skips them.
 */
export function useSetStatus(canChats: boolean) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: async (status: WorkStatus) => {
			await workService.setStatus(status);
			if (canChats)
				await chatwootService
					.presence(status === "online")
					.catch(() => undefined);
			return status;
		},
		onSuccess: () => {
			void client.invalidateQueries({ queryKey: ["work"] });
			void client.invalidateQueries({ queryKey: ["chatwoot", "presence"] });
		},
		onError: (error) => showErrorToast(error.message),
	});
}

export function StatusPicker({
	value,
	canChats,
}: {
	value: WorkStatus;
	canChats: boolean;
}) {
	const set = useSetStatus(canChats);
	return (
		<label className="work-status-picker" data-status={value}>
			<span className="work-dot" aria-hidden="true" />
			<span className="sr-only">{t("Мой статус")}</span>
			<Select
				value={set.isPending && set.variables ? set.variables : value}
				disabled={set.isPending}
				onChange={(event) => set.mutate(event.target.value as WorkStatus)}
			>
				{statuses.map((status) => (
					<option key={status} value={status}>
						{t(statusLabel[status])}
					</option>
				))}
			</Select>
		</label>
	);
}

/** Who of the team is on the line, on a break, in training or off shift. */
export function TeamStrip({ people }: { people: PersonStatus[] }) {
	if (!people.length) return null;
	const order: Record<string, number> = {
		online: 0,
		break: 1,
		training: 2,
		offline: 3,
	};
	const sorted = [...people].sort(
		(a, b) =>
			(order[a.status ?? "offline"] ?? 3) -
				(order[b.status ?? "offline"] ?? 3) || a.name.localeCompare(b.name),
	);
	const online = people.filter((person) => person.status === "online").length;
	return (
		<section className="work-team" aria-label={t("Команда сейчас")}>
			<h2>
				<Users size={15} aria-hidden="true" /> {t("Команда сейчас")}{" "}
				<span className="ticket-muted">{t("{n} на линии", { n: online })}</span>
			</h2>
			<ul>
				{sorted.map((person) => {
					const status = person.status ?? "offline";
					return (
						<li
							key={person.id}
							data-status={status}
							title={person.note || undefined}
						>
							<span className="work-dot" aria-hidden="true" />
							<span>{person.name}</span>
							<span className="ticket-muted">
								{t(statusLabel[status])}
								{person.status && person.status !== "online" && person.since
									? ` · ${t("с {time}", { time: sinceTime(person.since) })}`
									: ""}
							</span>
						</li>
					);
				})}
			</ul>
		</section>
	);
}

/** Hand-overs from colleagues of the previous shift that the person has not read yet. */
export function HandoverBanner({
	handovers,
	onOpen,
}: {
	handovers: Handover[];
	onOpen: (target: Pick<WorkItem, "chatId" | "ticketId" | "mail">) => void;
}) {
	const client = useQueryClient();
	const read = useMutation({
		mutationFn: (id: string) => workService.readHandover(id),
		onSuccess: () =>
			void client.invalidateQueries({ queryKey: workKeys.handovers }),
		onError: (error) => showErrorToast(error.message),
	});
	const unread = handovers.filter((item) => !item.mine && !item.read);
	if (!unread.length) return null;
	return (
		<section className="work-handovers" aria-label={t("Передача смены")}>
			{unread.map((handover) => (
				<article key={handover.id} className="work-handover">
					<header>
						<NotebookPen size={16} aria-hidden="true" />
						<strong>
							{t("{name} передаёт смену", { name: handover.author.name })}
						</strong>
						<span className="ticket-muted">
							{sinceTime(handover.createdAt)}
						</span>
					</header>
					{handover.note && (
						<p className="work-handover-note">{handover.note}</p>
					)}
					{handover.items.length > 0 && (
						<ul>
							{handover.items.map((item) => {
								const target = itemTarget(item.key);
								return (
									<li key={item.key}>
										<button
											type="button"
											disabled={!target}
											onClick={() => target && onOpen(target)}
										>
											<strong>{item.who}</strong>
											<span className="ticket-muted">{item.title}</span>
											{item.released && (
												<span className="work-tag">{t("в очереди")}</span>
											)}
											{item.ours && (
												<span className="work-tag" data-ours="true">
													{t("Ждут ответа")}
												</span>
											)}
										</button>
									</li>
								);
							})}
						</ul>
					)}
					<div className="work-handover-actions">
						<Button
							size="small"
							variant="primary"
							disabled={read.isPending}
							onClick={() => read.mutate(handover.id)}
						>
							<Check size={14} aria-hidden="true" /> {t("Принял")}
						</Button>
					</div>
				</article>
			))}
		</section>
	);
}

/**
 * Ends the shift: a note for the next shift, the person's open items, optionally given
 * back to the team's queue, and the status set to "off shift".
 */
export function HandoverDialog({
	items,
	canChats,
	onClose,
}: {
	items: WorkItem[];
	canChats: boolean;
	onClose: () => void;
}) {
	const client = useQueryClient();
	const [note, setNote] = useState("");
	const [release, setRelease] = useState(true);
	const [picked, setPicked] = useState(
		() => new Set(items.map((item) => item.key)),
	);
	const dialog = useRef<HTMLDivElement>(null);
	const titleId = useId();
	const releasable = (item: WorkItem) =>
		item.kind === "ticket" || item.kind === "mail";
	const save = useMutation({
		mutationFn: async () => {
			const chosen = items.filter((item) => picked.has(item.key));
			const released = new Set<string>();
			if (release)
				for (const item of chosen.filter(releasable)) {
					try {
						if (item.ticketId)
							await zammadService.update(item.ticketId, { owner: null });
						else if (item.mail)
							await mailService.threadState(item.mail.boxId, {
								id: item.mail.threadId,
								assignee: null,
							});
						released.add(item.key);
					} catch {
						// A ticket that could not be given back stays with the person and is still handed over.
					}
				}
			const handed: HandoverItem[] = chosen.map((item) => ({
				kind: item.kind,
				key: item.key,
				title: item.title,
				who: item.who,
				ours: item.ours,
				released: released.has(item.key),
			}));
			await workService.saveHandover(note, handed);
			await workService.setStatus("offline");
			if (canChats)
				await chatwootService.presence(false).catch(() => undefined);
		},
		onSuccess: () => {
			void client.invalidateQueries({ queryKey: ["work"] });
			void client.invalidateQueries({ queryKey: ["zammad", "list"] });
			void client.invalidateQueries({ queryKey: ["mail-cases"] });
			void client.invalidateQueries({ queryKey: ["chatwoot", "presence"] });
			onClose();
		},
		onError: (error) => showErrorToast(error.message),
	});
	useModalFocus(dialog, { onEscape: onClose, escapeDisabled: save.isPending });
	const toggle = (key: string) =>
		setPicked((current) => {
			const next = new Set(current);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	const empty = !note.trim() && picked.size === 0;
	return (
		<div
			className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4"
			ref={dialog}
			tabIndex={-1}
			role="dialog"
			aria-modal="true"
			aria-labelledby={titleId}
			onMouseDown={(event) => {
				if (event.currentTarget === event.target && !save.isPending) onClose();
			}}
		>
			<form
				className="work-handover-dialog"
				onSubmit={(event) => {
					event.preventDefault();
					if (!empty) save.mutate();
				}}
			>
				<h2 id={titleId}>
					<LogOut size={17} aria-hidden="true" /> {t("Сдать смену")}
				</h2>
				<Field
					label={t("Заметка для следующей смены")}
					description={t(
						"Что важно знать: обещания игрокам, что проверить, что ждёт ответа других команд.",
					)}
				>
					<Textarea
						data-autofocus
						rows={4}
						maxLength={4000}
						value={note}
						onChange={(event) => setNote(event.target.value)}
					/>
				</Field>
				<fieldset>
					<legend>
						{t("Открытые дела")}{" "}
						<span className="ticket-muted">
							{picked.size}/{items.length}
						</span>
					</legend>
					{items.length === 0 ? (
						<p className="ticket-muted">{t("На вас ничего не висит.")}</p>
					) : (
						<ul className="work-handover-pick">
							{items.map((item) => (
								<li key={item.key}>
									<label>
										<input
											type="checkbox"
											checked={picked.has(item.key)}
											onChange={() => toggle(item.key)}
										/>
										<strong>{item.who}</strong>
										<span className="ticket-muted">{item.title}</span>
									</label>
								</li>
							))}
						</ul>
					)}
				</fieldset>
				{items.some(releasable) && (
					<label className="work-handover-release">
						<input
							type="checkbox"
							checked={release}
							onChange={(event) => setRelease(event.target.checked)}
						/>
						{t("Вернуть мои тикеты и письма в очередь команды")}
					</label>
				)}
				<p className="ticket-muted work-handover-hint">
					<Clock size={13} aria-hidden="true" />{" "}
					{t(
						"Статус сменится на «Не на смене», новые чаты и письма к вам приходить не будут.",
					)}
				</p>
				<div className="ui-actions flex items-center justify-end gap-2">
					<Button type="button" onClick={onClose} disabled={save.isPending}>
						{t("Отмена")}
					</Button>
					<Button
						type="submit"
						variant="primary"
						disabled={empty || save.isPending}
					>
						{save.isPending ? t("Сдаём…") : t("Сдать смену")}
					</Button>
				</div>
			</form>
		</div>
	);
}

/** The status and hand-overs for "My work". */
export function useShift() {
	const status = useQuery({
		queryKey: workKeys.status,
		queryFn: ({ signal }) => workService.status(signal),
		refetchInterval: 120_000,
		retry: false,
	});
	const handovers = useQuery({
		queryKey: workKeys.handovers,
		queryFn: ({ signal }) => workService.handovers(signal),
		refetchInterval: 120_000,
		retry: false,
	});
	const ready = status.data?.ready !== false && handovers.data?.ready !== false;
	return {
		ready: ready && status.isSuccess,
		me: (status.data?.me?.status ?? "online") as WorkStatus,
		people: status.data?.people ?? [],
		handovers: handovers.data?.handovers ?? [],
	};
}
