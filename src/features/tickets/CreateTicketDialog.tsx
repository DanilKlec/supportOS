import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Field } from "@/components/ui";
import {
	type Ticket,
	type TicketPlayer,
	type TicketSource,
	type TicketSourceKind,
	ticketsService,
} from "@/services/tickets.service";
import { useToast } from "@/shared/hooks/useToast";
import { BaseModal } from "@/shared/modals/BaseModal";
import type { TicketPriority } from "../../../shared/ticket-types.js";
import {
	ticketNumber,
	ticketPriorities,
	ticketStatuses,
	ticketTypes,
} from "../../../shared/ticket-types.js";
import "./tickets.css";
import { zammadService } from "@/services/zammad.service";
import { ErrorToast } from "@/shared/errors/error-toasts";
import { t, tv } from "@/shared/i18n";

const input = "ui-input w-full";

/** Zammad tickets go by their own number, built-in ones by T-number. */
function shownNumber(ticket: Ticket) {
	return (ticket as Ticket & { zammad?: boolean }).zammad
		? `#${ticket.number}`
		: ticketNumber(ticket.number);
}

/** Private note left in the chat or letter so colleagues see the ticket. */
export function ticketNote(ticket: Ticket, typeName: string) {
	return [
		// The note is read by the whole team in the chat, so it stays in Russian.
		`Создан тикет ${shownNumber(ticket)} · ${typeName}`,
		ticket.title,
	].join("\n");
}

export function CreateTicketDialog({
	sourceKind,
	source,
	player: initialPlayer,
	title: initialTitle = "",
	onClose,
	onCreated,
}: {
	sourceKind: TicketSourceKind;
	source: TicketSource;
	player: TicketPlayer;
	title?: string;
	onClose: () => void;
	onCreated?: (ticket: Ticket, typeName: string) => Promise<void> | void;
}) {
	const client = useQueryClient();
	const { showToast } = useToast();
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
		queryKey: ["tickets", "player", player.login ?? "", player.email ?? ""],
		queryFn: ({ signal }) => ticketsService.player(player, signal),
		enabled: Boolean(player.login || player.email),
		staleTime: 30_000,
	});
	const sameType = (existing.data?.tickets ?? []).filter(
		(ticket) => ticket.type === type.id,
	);
	// Once Zammad is connected, tickets live there.
	const zammad = useQuery({
		queryKey: ["zammad", "meta"],
		queryFn: ({ signal }) => zammadService.meta(signal),
		staleTime: 60_000,
	});
	const create = useMutation({
		mutationFn: async () => {
			const { ticket } = zammad.data?.connected
				? ((await zammadService.createFrom({
						typeName: type.name,
						title,
						details,
						priority: priority || type.priority,
						team,
						assignee: assignee || undefined,
						fields,
						fieldLabels: Object.fromEntries(
							type.fields.map((field) => [field.id, field.label]),
						),
						player,
						sourceKind,
						source,
					})) as unknown as { ticket: Ticket })
				: await ticketsService.create({
						type: type.id,
						title,
						details,
						priority: priority || undefined,
						team,
						assignee: assignee || undefined,
						fields,
						player,
						sourceKind,
						source,
					});
			try {
				await onCreated?.(ticket, type.name);
			} catch {
				showToast(
					t("Тикет {ticketNumber} создан, но заметку оставить не удалось.", {
						ticketNumber: shownNumber(ticket),
					}),
				);
			}
			return ticket;
		},
		onSuccess: (ticket) => {
			showToast(
				t("Создан тикет {ticketNumber} · {name}", {
					ticketNumber: shownNumber(ticket),
					name: tv(type.name),
				}),
			);
			void client.invalidateQueries({ queryKey: ["tickets"] });
			void client.invalidateQueries({ queryKey: ["zammad", "list"] });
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
				{sameType.length > 0 && (
					<p className="ticket-warning" role="status">
						{t("У игрока уже есть открытый тикет этого типа:")}{" "}
						{sameType
							.map(
								(ticket) =>
									`${ticketNumber(ticket.number)} (${ticketStatuses[ticket.status]})`,
							)
							.join(", ")}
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
