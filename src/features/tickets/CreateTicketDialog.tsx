import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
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

export type TicketCandidate = TicketQuote & {
	/** The player wrote it; our own replies are offered too, unpicked. */
	incoming: boolean;
};

/** The player's last message is attached unless the agent picks others. */
export function defaultPicked(candidates: TicketCandidate[]) {
	const last = candidates.findLastIndex((item) => item.incoming);
	return last >= 0 ? [last] : [];
}

const maxQuotes = 10;

function attachQuotes(
	source: TicketSource,
	candidates: TicketCandidate[],
	picked: Set<number>,
): TicketSource {
	const quotes = candidates
		.filter((_, index) => picked.has(index))
		.slice(-maxQuotes)
		.map(({ from, at, text }) => ({ from, at, text: text.slice(0, 4000) }));
	return quotes.length ? { ...source, quotes } : source;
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
	const [typeId, setTypeId] = useState("");
	const type =
		types.find(({ id }) => id === typeId) ?? types[0] ?? ticketTypes[0];
	const [title, setTitle] = useState(initialTitle);
	const [details, setDetails] = useState("");
	// New messages may arrive while the dialog is open; the list stays as it was offered.
	const [candidates] = useState(offered);
	const [picked, setPicked] = useState<Set<number>>(
		() => new Set(initialPicked ?? defaultPicked(candidates)),
	);
	const [priority, setPriority] = useState<TicketPriority | "">("");
	const [fields, setFields] = useState<Record<string, string>>({});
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
			>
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
				{openTickets.length > 0 && (
					<p className="ticket-warning" role="status">
						{t("Открытых тикетов:")}{" "}
						{openTickets.map((ticket) => `#${ticket.number}`).join(", ")}
						{t(
							". Если это тот же запрос, допишите комментарий в нём на странице «Тикеты».",
						)}
					</p>
				)}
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
				{candidates.length > 0 && (
					<QuotePicker
						candidates={candidates}
						picked={picked}
						onChange={setPicked}
					/>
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
					<Button type="submit" variant="primary" disabled={create.isPending}>
						{create.isPending ? t("Создаём…") : t("Создать тикет")}
					</Button>
				</div>
			</form>
		</BaseModal>
	);
}
