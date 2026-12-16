import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Paperclip } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Field } from "@/components/ui";
import {
	type CreatedTicket,
	type TicketPlayer,
	type TicketQuote,
	type TicketSource,
	type TicketSourceKind,
	ticketsService,
} from "@/services/tickets.service";
import { zammadService } from "@/services/zammad.service";
import { useToast } from "@/shared/hooks/useToast";
import { BaseModal } from "@/shared/modals/BaseModal";
import type { TicketPriority } from "../../../shared/ticket-types.js";
import { ticketPriorities, ticketTypes } from "../../../shared/ticket-types.js";
import "./tickets.css";
import {
	quoteNote,
	readTicketDraft,
	saveTicketDraft,
	suggestType,
} from "./ticket-suggest";
import { localeTag, t, tv } from "@/shared/i18n";
import { ErrorToast } from "@/shared/errors/error-toasts";

const input = "ui-input w-full";

/** Private note left in the chat or letter so colleagues see the ticket. */
export function ticketNote(ticket: CreatedTicket, typeName: string) {
	return [
		// The note is read by the whole team in the chat, so it stays in Russian.
		`Создан тикет Zammad #${ticket.number} · ${typeName}`,
		ticket.title,
		ticket.url,
	].join("\n");
}

export type TicketFile = {
	name: string;
	/** A chat file by its link. */
	url?: string;
	/** A letter's file by the letter and file ids. */
	messageId?: string;
	fileId?: string;
};
export type TicketCandidate = TicketQuote & {
	/** The player wrote it; our own replies are offered too, unpicked. */
	incoming: boolean;
	/** Screenshots and documents of the message: attached with it. */
	files?: TicketFile[];
};

/** The player's last message is attached unless the agent picks others. */
export function defaultPicked(candidates: TicketCandidate[]) {
	const last = candidates.findLastIndex((item) => item.incoming);
	return last >= 0 ? [last] : [];
}

const maxQuotes = 10;
const maxFiles = 5;

const firstLine = (text: string) => text.trim().split("\n")[0].slice(0, 120);

function attachQuotes(
	source: TicketSource,
	candidates: TicketCandidate[],
	picked: Set<number>,
): TicketSource {
	const chosen = candidates
		.filter((_, index) => picked.has(index))
		.slice(-maxQuotes);
	const quotes = chosen.map(({ from, at, text }) => ({
		from,
		at,
		text: text.slice(0, 4000),
	}));
	const files = chosen.flatMap((item) => item.files ?? []).slice(0, maxFiles);
	return {
		...source,
		...(quotes.length ? { quotes } : {}),
		...(files.length ? { files } : {}),
	};
}

const quoteTime = (at: string | null) =>
	at
		? new Date(at).toLocaleString(localeTag(), {
				day: "2-digit",
				month: "2-digit",
				hour: "2-digit",
				minute: "2-digit",
			})
		: "";

function QuotePicker({
	candidates,
	picked,
	onChange,
}: {
	candidates: TicketCandidate[];
	picked: Set<number>;
	onChange: (next: Set<number>) => void;
}) {
	return (
		<fieldset className="ticket-quote-picker">
			<legend>
				{t("Сообщения игрока в тикете")}
				<span className="ticket-muted">
					{t("{count} из {total} · команда увидит их полностью", {
						count: picked.size,
						total: candidates.length,
					})}
				</span>
			</legend>
			<ul>
				{candidates.map((item, index) => (
					<li
						// biome-ignore lint/suspicious/noArrayIndexKey: candidates keep their order while the dialog is open
						key={index}
						data-incoming={item.incoming}
						data-picked={picked.has(index)}
					>
						<label>
							<input
								type="checkbox"
								checked={picked.has(index)}
								disabled={!picked.has(index) && picked.size >= maxQuotes}
								onChange={(event) => {
									const next = new Set(picked);
									if (event.target.checked) next.add(index);
									else next.delete(index);
									onChange(next);
								}}
							/>
							<span>
								<span className="ticket-quote-head">
									<strong>{item.from}</strong>
									<span className="ticket-muted">{quoteTime(item.at)}</span>
								</span>
								<span className="ticket-quote-text">{item.text}</span>
								{item.files?.length ? (
									<span className="ticket-quote-files">
										{item.files.map((file) => (
											<span key={file.url ?? file.fileId ?? file.name}>
												<Paperclip size={11} aria-hidden="true" />
												{file.name}
											</span>
										))}
									</span>
								) : null}
							</span>
						</label>
					</li>
				))}
			</ul>
		</fieldset>
	);
}

export function CreateTicketDialog({
	sourceKind,
	source,
	player: initialPlayer,
	title: initialTitle = "",
	candidates: offered = [],
	picked: initialPicked,
	onClose,
	onCreated,
}: {
	sourceKind: TicketSourceKind;
	source: TicketSource;
	player: TicketPlayer;
	title?: string;
	/** Messages from the chat or letter that can be attached to the ticket. */
	candidates?: TicketCandidate[];
	/** Indexes in candidates attached from the start. */
	picked?: number[];
	onClose: () => void;
	onCreated?: (ticket: CreatedTicket, typeName: string) => Promise<void> | void;
}) {
	const client = useQueryClient();
	const { showToast } = useToast();
	const [requestId] = useState(() => crypto.randomUUID());
	const meta = useQuery({
		queryKey: ["tickets", "meta"],
		queryFn: ({ signal }) => ticketsService.meta(signal),
		staleTime: 60_000,
	});
	// Types come from the admin directory; the built-in list covers the first load.
	const types = (
		meta.data?.types.length ? meta.data.types : ticketTypes
	).filter((item) => !item.archived);
	// What was typed for this chat or letter comes back if the window was closed by mistake.
	const draftKey =
		sourceKind === "chat" && source.conversationId
			? `chat:${source.conversationId}`
			: sourceKind === "mail" && source.threadId
				? `mail:${source.mailboxId}:${source.threadId}`
				: null;
	const [saved] = useState(() => readTicketDraft(draftKey));
	// New messages may arrive while the dialog is open; the list stays as it was offered.
	const [candidates] = useState(offered);
	const [picked, setPicked] = useState<Set<number>>(
		() => new Set(initialPicked ?? defaultPicked(candidates)),
	);
	const [typeId, setTypeId] = useState(saved?.typeId ?? "");
	const pickedText = candidates
		.filter((_, index) => picked.has(index))
		.map((item) => item.text)
		.join("\n");
	// Until the agent picks a type, it follows what the player wrote.
	const suggested = typeId ? null : suggestType(types, pickedText);
	const type =
		types.find(({ id }) => id === typeId) ??
		suggested ??
		types[0] ??
		ticketTypes[0];
	const [title, setTitle] = useState(
		() =>
			saved?.title ||
			initialTitle ||
			firstLine(candidates.findLast((item) => item.incoming)?.text ?? ""),
	);
	const [details, setDetails] = useState(saved?.details ?? "");
	const [priority, setPriority] = useState<TicketPriority | "">("");
	const [fields, setFields] = useState<Record<string, string>>(
		saved?.fields ?? {},
	);
	useEffect(() => {
		const timer = window.setTimeout(
			() => saveTicketDraft(draftKey, { title, details, typeId, fields }),
			300,
		);
		return () => window.clearTimeout(timer);
	}, [draftKey, title, details, typeId, fields]);
	const [editPlayer, setEditPlayer] = useState(
		() => !(initialPlayer.login || initialPlayer.email),
	);
	const [player, setPlayer] = useState<TicketPlayer>(initialPlayer);
	const [teamChoice, setTeamChoice] = useState("");
	const team = teamChoice || type.team;
	const [assignee, setAssignee] = useState("");
	const teams = meta.data?.teams ?? [];
	const members = useQuery({
		queryKey: ["tickets", "team", team],
		queryFn: ({ signal }) => ticketsService.team(team, signal),
		staleTime: 5 * 60_000,
	});
	const existing = useQuery({
		queryKey: ["zammad", "player", player.email?.trim().toLowerCase() ?? ""],
		queryFn: ({ signal }) => zammadService.player(player.email ?? "", signal),
		enabled: Boolean(player.email),
		retry: false,
		staleTime: 30_000,
	});
	const openTickets = existing.data?.tickets ?? [];
	// The same request may already have a ticket: the messages go there instead.
	const append = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: async (target: { id: string; number: string }) => {
			const quotes = attachQuotes(source, candidates, picked).quotes ?? [];
			const body = quoteNote(quotes, sourceKind, details);
			if (!body)
				throw new Error(
					t("Отметьте сообщения игрока или напишите подробности."),
				);
			await zammadService.article(target.id, body, true);
			return target;
		},
		onSuccess: (target) => {
			saveTicketDraft(draftKey, null);
			showToast(
				t("Сообщения добавлены в тикет {ticketNumber}", {
					ticketNumber: `#${target.number}`,
				}),
			);
			void client.invalidateQueries({ queryKey: ["zammad"] });
			onClose();
		},
	});
	const create = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: async () => {
			const { ticket } = await ticketsService.create({
				requestId,
				type: type.id,
				title,
				details,
				priority: priority || undefined,
				team,
				assignee: assignee || undefined,
				fields,
				player,
				sourceKind,
				source: attachQuotes(source, candidates, picked),
			});
			try {
				await onCreated?.(ticket, type.name);
			} catch {
				showToast(
					t("Тикет {ticketNumber} создан, но заметку оставить не удалось.", {
						ticketNumber: `#${ticket.number}`,
					}),
				);
			}
			return ticket;
		},
		onSuccess: (ticket) => {
			saveTicketDraft(draftKey, null);
			showToast(
				t("Создан тикет {ticketNumber} · {name}", {
					ticketNumber: `#${ticket.number}`,
					name: tv(type.name),
				}),
				{
					action: {
						label: t("Открыть тикет"),
						onClick: () =>
							window.open(ticket.url, "_blank", "noopener,noreferrer"),
					},
				},
			);
			void client.invalidateQueries({ queryKey: ["zammad"] });
			onClose();
		},
	});
	return (
		<BaseModal
			title={t("Новый тикет")}
			size="lg"
			onClose={onClose}
			closeDisabled={create.isPending}
		>
			<form
				className="ui-form ticket-form"
				onSubmit={(event) => {
					event.preventDefault();
					if (!create.isPending) create.mutate();
				}}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
						event.preventDefault();
						event.currentTarget.requestSubmit();
					}
				}}
			>
				{openTickets.length > 0 && (
					<section
						className="ticket-duplicates"
						aria-label={t("Открытые тикеты игрока")}
					>
						<p>
							<strong>{t("У игрока уже есть открытые тикеты.")}</strong>{" "}
							{t("Если это тот же запрос, добавьте сообщения туда.")}
						</p>
						<ul>
							{openTickets.map((ticket) => (
								<li key={ticket.id}>
									<span>
										#{ticket.number} · {ticket.title}
									</span>
									<Button
										type="button"
										size="small"
										variant="secondary"
										disabled={append.isPending || create.isPending}
										onClick={() => append.mutate(ticket)}
									>
										{t("Добавить в #{number}", { number: ticket.number })}
									</Button>
								</li>
							))}
						</ul>
					</section>
				)}
				{candidates.length > 0 && (
					<QuotePicker
						candidates={candidates}
						picked={picked}
						onChange={setPicked}
					/>
				)}
				<div className="ticket-form-row">
					<Field label={t("Тип")}>
						<select
							className={input}
							value={type.id}
							onChange={(event) => {
								setTypeId(event.target.value);
								setFields({});
								setTeamChoice("");
								setAssignee("");
							}}
						>
							{types.map(({ id, name }) => (
								<option key={id} value={id}>
									{tv(name)}
								</option>
							))}
						</select>
						{suggested && (
							<span className="ticket-hint">
								{t("Подобран по тексту игрока")}
							</span>
						)}
					</Field>
					<Field label={t("Приоритет")}>
						<select
							className={input}
							value={priority || type.priority}
							onChange={(event) =>
								setPriority(event.target.value as TicketPriority)
							}
						>
							{Object.entries(ticketPriorities).map(([id, label]) => (
								<option key={id} value={id}>
									{tv(label)}
								</option>
							))}
						</select>
					</Field>
				</div>
				<div className="ticket-form-row">
					<Field label={t("Команда")}>
						<select
							className={input}
							value={team}
							onChange={(event) => {
								setTeamChoice(event.target.value);
								setAssignee("");
							}}
						>
							{!teams.some(({ id }) => id === team) && (
								<option value={team}>{team}</option>
							)}
							{teams.map(({ id, name }) => (
								<option key={id} value={id}>
									{tv(name)}
									{id === type.team ? ` · ${t("по типу тикета")}` : ""}
								</option>
							))}
						</select>
					</Field>
					<Field label={t("Исполнитель")}>
						<select
							className={input}
							value={assignee}
							disabled={!members.data}
							onChange={(event) => setAssignee(event.target.value)}
						>
							<option value="">{t("Вся команда (возьмёт свободный)")}</option>
							{members.data?.members.map((member) => (
								<option key={member.id} value={member.id}>
									{member.name}
								</option>
							))}
						</select>
					</Field>
				</div>
				<Field label={t("Суть запроса")}>
					<input
						className={input}
						required
						maxLength={200}
						value={title}
						placeholder={t("Например: игрок просит закрыть аккаунт")}
						onChange={(event) => setTitle(event.target.value)}
					/>
				</Field>
				{type.fields.map((field) => (
					<Field key={`${type.id}-${field.id}`} label={tv(field.label)}>
						{field.kind === "select" ? (
							<select
								className={input}
								required={field.required}
								value={fields[field.id] ?? ""}
								onChange={(event) =>
									setFields({ ...fields, [field.id]: event.target.value })
								}
							>
								<option value="">{t("Не выбрано")}</option>
								{field.options?.map((option) => (
									<option key={option} value={option}>
										{tv(option)}
									</option>
								))}
							</select>
						) : (
							<input
								className={input}
								maxLength={500}
								value={fields[field.id] ?? ""}
								onChange={(event) =>
									setFields({ ...fields, [field.id]: event.target.value })
								}
							/>
						)}
					</Field>
				))}
				{editPlayer ? (
					<>
						<div className="ticket-form-row">
							<Field label={t("Логин игрока")}>
								<input
									className={input}
									maxLength={200}
									value={player.login ?? ""}
									onChange={(event) =>
										setPlayer({ ...player, login: event.target.value })
									}
								/>
							</Field>
							<Field label={t("Email игрока")}>
								<input
									className={input}
									type="email"
									maxLength={200}
									value={player.email ?? ""}
									onChange={(event) =>
										setPlayer({ ...player, email: event.target.value })
									}
								/>
							</Field>
						</div>
						<Field label={t("Проект")}>
							<input
								className={input}
								maxLength={200}
								value={player.project ?? ""}
								onChange={(event) =>
									setPlayer({ ...player, project: event.target.value })
								}
							/>
						</Field>
					</>
				) : (
					<p className="ticket-player-line">
						<span className="ticket-muted">{t("Игрок")}</span>
						<strong>
							{[player.name, player.login, player.email, player.project]
								.filter(Boolean)
								.join(" · ")}
						</strong>
						<button type="button" onClick={() => setEditPlayer(true)}>
							{t("Изменить")}
						</button>
					</p>
				)}
				<Field label={t("Подробности для команды")}>
					<textarea
						className={`${input} ticket-textarea`}
						maxLength={8000}
						rows={4}
						value={details}
						placeholder={t("Что именно хочет игрок, что уже уточнили")}
						onChange={(event) => setDetails(event.target.value)}
					/>
				</Field>
				<ErrorToast message={create.error ? create.error.message : undefined} />
				<div className="ui-actions">
					<Button
						type="button"
						variant="secondary"
						disabled={create.isPending}
						onClick={onClose}
					>
						{t("Отмена")}
					</Button>
					<Button
						type="submit"
						variant="primary"
						disabled={create.isPending}
						title="Ctrl+Enter"
					>
						{create.isPending ? t("Создаём…") : t("Создать тикет")}
					</Button>
				</div>
			</form>
		</BaseModal>
	);
}
