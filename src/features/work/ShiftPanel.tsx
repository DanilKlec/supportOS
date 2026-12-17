import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Check,
	Clock,
	LogOut,
	Mail,
	MessageCircle,
	NotebookPen,
	Play,
	Users,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button, Field, Select, Textarea } from "@/components/ui";
import { chatwootService } from "@/services/chatwoot.service";
import { mailService } from "@/services/mail.service";
import {
	type Handover,
	type HandoverItem,
	type PersonStatus,
	type StatusChange,
	type TeamStatus,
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

/** Puts the new status and channels into the cache at once, before the server answers. */
function patchMe(
	client: ReturnType<typeof useQueryClient>,
	change: StatusChange,
	userId?: string,
) {
	client.setQueryData<TeamStatus>(workKeys.status, (current) => {
		if (!current) return current;
		const { user, ...fields } = change;
		const mine = !user || user === userId;
		return {
			...current,
			me: mine
				? {
						status: "online",
						note: "",
						since: new Date().toISOString(),
						...current.me,
						...fields,
					}
				: current.me,
			people: current.people.map((person) =>
				person.id === (user ?? userId) ? { ...person, ...fields } : person,
			),
		};
	});
}

/**
 * Changes the person's status and channels together with the chat switch: chats come
 * only while on the line with the chat channel on. Automatic assignment of letters
 * picks only people on the line with the mail channel on.
 */
export function useSetShift(canChats: boolean, userId?: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: async ({
			change,
			chats,
		}: {
			change: StatusChange;
			/** Whether chats should come after the change; undefined leaves the switch alone. */
			chats?: boolean;
		}) => {
			await workService.setStatus(change);
			if (canChats && chats !== undefined)
				await chatwootService.presence(chats).catch(() => undefined);
			return change;
		},
		onMutate: ({ change }) => patchMe(client, change, userId),
		onSettled: () => {
			void client.invalidateQueries({ queryKey: ["work"] });
			void client.invalidateQueries({ queryKey: ["chatwoot", "presence"] });
		},
		onError: (error) => showErrorToast(error.message),
	});
}

export function StatusPicker({
	value,
	chats,
	canChats,
	userId,
}: {
	value: WorkStatus;
	chats: boolean;
	canChats: boolean;
	userId?: string;
}) {
	const set = useSetShift(canChats, userId);
	return (
		<label className="work-status-picker" data-status={value}>
			<span className="work-dot" aria-hidden="true" />
			<span className="sr-only">{t("Мой статус")}</span>
			<Select
				value={value}
				disabled={set.isPending}
				onChange={(event) => {
					const status = event.target.value as WorkStatus;
					set.mutate({
						change: { status },
						chats: status === "online" && chats,
					});
				}}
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

/**
 * The person's channels: chats and mail. On mail only two people may work while five
 * take chats, so each person says what comes to them.
 */
export function ChannelSwitches({
	online,
	chats,
	mail,
	canChats,
	canMail,
	userId,
}: {
	online: boolean;
	chats: boolean;
	mail: boolean;
	canChats: boolean;
	canMail: boolean;
	userId?: string;
}) {
	const set = useSetShift(canChats, userId);
	if (!canChats && !canMail) return null;
	return (
		<div
			className="work-channels"
			role="group"
			aria-label={t("Что ко мне приходит")}
		>
			{canChats && (
				<button
					type="button"
					className="work-channel"
					aria-pressed={chats}
					disabled={set.isPending}
					title={t("Новые чаты приходят вам, пока вы на линии")}
					onClick={() =>
						set.mutate({
							change: { chats: !chats },
							chats: online && !chats,
						})
					}
				>
					<MessageCircle size={14} aria-hidden="true" /> {t("Чаты")}
				</button>
			)}
			{canMail && (
				<button
					type="button"
					className="work-channel"
					aria-pressed={mail}
					disabled={set.isPending}
					title={t("Новые письма распределяются на вас, пока вы на линии")}
					onClick={() => set.mutate({ change: { mail: !mail } })}
				>
					<Mail size={14} aria-hidden="true" /> {t("Почта")}
				</button>
			)}
		</div>
	);
}

/** Off shift: one button puts the person on the line with the channels they chose before. */
export function StartShift({
	chats,
	canChats,
	userId,
}: {
	chats: boolean;
	canChats: boolean;
	userId?: string;
}) {
	const set = useSetShift(canChats, userId);
	return (
		<Button
			variant="primary"
			disabled={set.isPending}
			onClick={() => set.mutate({ change: { status: "online" }, chats })}
		>
			<Play size={15} aria-hidden="true" />
			{set.isPending ? t("Начинаем…") : t("Начать смену")}
		</Button>
	);
}

/** Who of the team is on the line and on which channel; a shift lead switches mail here. */
export function TeamStrip({
	people,
	manager = false,
	userId,
}: {
	people: PersonStatus[];
	manager?: boolean;
	userId?: string;
}) {
	const set = useSetShift(false, userId);
	if (!people.length) return null;
	const order: Record<string, number> = {
		online: 0,
		break: 1,
		training: 2,
		offline: 3,
	};
	const sorted = [...people].sort(
		(a, b) =>
			(order[a.status ?? "online"] ?? 3) - (order[b.status ?? "online"] ?? 3) ||
			a.name.localeCompare(b.name),
	);
	// Without a status a person counts as on the line: that is how letters are assigned too.
	const onLine = (person: PersonStatus) =>
		(person.status ?? "online") === "online";
	const inChats = people.filter((person) => person.inChats).length;
	const onMail = people.filter(
		(person) => onLine(person) && person.mail,
	).length;
	return (
		<section className="work-team" aria-label={t("Команда сейчас")}>
			<h2>
				<Users size={15} aria-hidden="true" /> {t("Команда сейчас")}{" "}
				<span className="ticket-muted">
					{t("{n} на линии", { n: people.filter(onLine).length })} ·{" "}
					{t("в чатах {n}", { n: inChats })} ·{" "}
					{t("на почте {n}", { n: onMail })}
				</span>
			</h2>
			{manager && (
				<p className="ticket-muted work-team-hint">
					{t(
						"Нажмите «Почта» у сотрудника, чтобы включить или выключить ему письма.",
					)}
				</p>
			)}
			<ul>
				{sorted.map((person) => {
					const status = person.status ?? "online";
					const mailOn = onLine(person) && person.mail;
					return (
						<li
							key={person.id}
							data-status={status}
							title={person.note || undefined}
						>
							<span className="work-dot" aria-hidden="true" />
							<span className="work-team-name">{person.name}</span>
							<span className="ticket-muted">
								{t(statusLabel[status])}
								{status !== "online" && person.since
									? ` · ${t("с {time}", { time: sinceTime(person.since) })}`
									: ""}
							</span>
							<span className="work-team-channels">
								<span
									className="work-channel-tag"
									data-on={person.inChats || undefined}
									title={
										person.inChats
											? t("Принимает чаты")
											: t("Чаты не принимает")
									}
								>
									<MessageCircle size={12} aria-hidden="true" />
									<span className="sr-only">
										{person.inChats
											? t("Принимает чаты")
											: t("Чаты не принимает")}
									</span>
								</span>
								{manager ? (
									<button
										type="button"
										className="work-channel-tag"
										data-on={mailOn || undefined}
										aria-pressed={person.mail}
										disabled={set.isPending}
										aria-label={
											person.mail
												? t("Выключить письма для {name}", {
														name: person.name,
													})
												: t("Включить письма для {name}", { name: person.name })
										}
										onClick={() =>
											set.mutate({
												change:
													person.id === userId
														? { mail: !person.mail }
														: { user: person.id, mail: !person.mail },
											})
										}
									>
										<Mail size={12} aria-hidden="true" /> {t("Почта")}
									</button>
								) : (
									<span
										className="work-channel-tag"
										data-on={mailOn || undefined}
										title={
											mailOn ? t("Получает письма") : t("Письма не получает")
										}
									>
										<Mail size={12} aria-hidden="true" />
										<span className="sr-only">
											{mailOn ? t("Получает письма") : t("Письма не получает")}
										</span>
									</span>
								)}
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
			await workService.setStatus({ status: "offline" });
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
						"Статус сменится на «Не на смене», новые чаты и письма к вам приходить не будут. Каналы сохранятся до следующей смены.",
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
		chats: status.data?.me?.chats ?? true,
		mail: status.data?.me?.mail ?? true,
		manager: status.data?.manager === true,
		people: status.data?.people ?? [],
		handovers: handovers.data?.handovers ?? [],
	};
}
