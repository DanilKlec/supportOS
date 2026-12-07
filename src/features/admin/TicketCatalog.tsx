import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ListChecks, Plus, Ticket, Trash2, Zap } from "lucide-react";
import { useState } from "react";
import {
	Badge,
	Button,
	confirmAction,
	ErrorState,
	LoadingState,
} from "@/components/ui";
import { Panel } from "@/features/operations/OperationsWorkspace";
import { type TicketMeta, ticketsService } from "@/services/tickets.service";
import { t, tv } from "@/shared/i18n";
import type { TicketMacro } from "../../../shared/ticket-macros.js";
import {
	type TicketField,
	type TicketPriority,
	type TicketStatus,
	type TicketType,
	ticketPriorities,
	ticketStatuses,
} from "../../../shared/ticket-types.js";
import "./teams.css";

const metaKey = ["tickets", "meta"];

/**
 * Ticket types and where they go, the lists people choose from in their
 * fields, and macros. Statuses and priorities stay fixed: SLA and reports
 * depend on them.
 */
export function TicketCatalog() {
	const meta = useQuery({
		queryKey: metaKey,
		queryFn: ({ signal }) => ticketsService.meta(signal),
	});
	const [newType, setNewType] = useState(false);
	const [newMacro, setNewMacro] = useState(false);
	const data = meta.data;
	return (
		<Panel title={t("Справочник тикетов")}>
			<div className="team-directory">
				<p className="text-sm text-muted">
					{t(
						"Тип тикета решает, какая команда его получит. Поля со списком — это варианты, из которых выбирает автор тикета. Статусы и приоритеты не меняются: от них зависят SLA и отчёты.",
					)}
				</p>
				{meta.isPending ? (
					<LoadingState message={t("Загружаем справочник…")} />
				) : meta.error || !data ? (
					<ErrorState
						title={t("Не удалось загрузить справочник тикетов")}
						description={meta.error?.message ?? ""}
						onRetry={() => void meta.refetch()}
						retrying={meta.isFetching}
					/>
				) : (
					<>
						{!data.catalogStored && (
							<p role="status" className="team-warning">
								{t(
									"Справочник пока не создан в базе: показаны типы из кода, менять их нельзя. Выполните миграцию справочника тикетов.",
								)}
							</p>
						)}
						<div className="team-create">
							<h3 className="flex flex-1 items-center gap-1.5 text-sm font-semibold">
								<Ticket size={14} aria-hidden="true" /> {t("Типы тикетов")}
							</h3>
							<Button
								size="small"
								disabled={!data.catalogStored || newType}
								onClick={() => setNewType(true)}
							>
								<Plus size={14} aria-hidden="true" /> {t("Новый тип")}
							</Button>
						</div>
						<ul className="team-list" aria-label={t("Типы тикетов")}>
							{newType && (
								<TypeRow meta={data} open onDone={() => setNewType(false)} />
							)}
							{data.types.map((type) => (
								<TypeRow key={type.id} meta={data} type={type} />
							))}
						</ul>
						<div className="team-create">
							<h3 className="flex flex-1 items-center gap-1.5 text-sm font-semibold">
								<Zap size={14} aria-hidden="true" /> {t("Макросы")}
							</h3>
							<Button
								size="small"
								disabled={!data.catalogStored || newMacro}
								onClick={() => setNewMacro(true)}
							>
								<Plus size={14} aria-hidden="true" /> {t("Новый макрос")}
							</Button>
						</div>
						<ul className="team-list" aria-label={t("Макросы")}>
							{newMacro && (
								<MacroRow meta={data} open onDone={() => setNewMacro(false)} />
							)}
							{data.macros.map((macro) => (
								<MacroRow key={macro.id} meta={data} macro={macro} />
							))}
						</ul>
					</>
				)}
			</div>
		</Panel>
	);
}

type FieldDraft = TicketField & { optionsText: string };

const toDraft = (field: TicketField): FieldDraft => ({
	...field,
	optionsText: (field.options ?? []).join("\n"),
});

const fromDraft = ({ optionsText, ...field }: FieldDraft): TicketField => ({
	...field,
	options:
		field.kind === "select"
			? optionsText
					.split("\n")
					.map((line) => line.trim())
					.filter(Boolean)
			: [],
});

function TypeRow({
	meta,
	type,
	open,
	onDone,
}: {
	meta: TicketMeta;
	type?: TicketType;
	open?: boolean;
	onDone?: () => void;
}) {
	const client = useQueryClient();
	const [name, setName] = useState(type?.name ?? "");
	const [team, setTeam] = useState(type?.team ?? meta.teams[0]?.id ?? "");
	const [priority, setPriority] = useState<TicketPriority>(
		type?.priority ?? "normal",
	);
	const [fields, setFields] = useState<FieldDraft[]>(
		(type?.fields ?? []).map(toDraft),
	);
	const save = useMutation({
		mutationFn: (archived: boolean) =>
			ticketsService.saveType({
				...(type ? { id: type.id } : {}),
				name: name.trim(),
				team,
				priority,
				fields: fields.map(fromDraft),
				archived,
			}),
		onSuccess: () => {
			void client.invalidateQueries({ queryKey: ["tickets"] });
			void client.invalidateQueries({ queryKey: ["teams"] });
			onDone?.();
		},
	});
	const editable = meta.catalogStored;
	const teamName =
		meta.teams.find(({ id }) => id === (type?.team ?? team))?.name ??
		type?.team;
	const change = (index: number, patch: Partial<FieldDraft>) =>
		setFields((list) =>
			list.map((field, at) => (at === index ? { ...field, ...patch } : field)),
		);
	const archive = async () => {
		if (!type) return;
		if (!type.archived) {
			const ok = await confirmAction({
				title: t("Убрать тип «{name}» в архив?", { name: type.name }),
				description: t(
					"Новые тикеты этого типа создать будет нельзя. Старые тикеты останутся у команды.",
				),
				confirmLabel: t("В архив"),
				danger: true,
			});
			if (!ok) return;
		}
		save.mutate(!type.archived);
	};
	return (
		<li>
			<details open={open}>
				<summary>
					<Ticket size={16} aria-hidden="true" />
					<b>{type ? tv(type.name) : t("Новый тип тикета")}</b>
					{teamName && <Badge>{tv(teamName)}</Badge>}
					{type && type.priority !== "normal" && (
						<Badge>{tv(ticketPriorities[type.priority])}</Badge>
					)}
					{type && type.fields.length > 0 && (
						<Badge>
							<ListChecks size={12} aria-hidden="true" />{" "}
							{t("полей: {count}", { count: type.fields.length })}
						</Badge>
					)}
					{type?.archived && <Badge>{t("в архиве")}</Badge>}
				</summary>
				<div className="team-body">
					<form
						className="team-fields"
						onSubmit={(event) => {
							event.preventDefault();
							if (name.trim() && team) save.mutate(type?.archived ?? false);
						}}
					>
						<label>
							<span>{t("Название")}</span>
							<input
								className="ui-input"
								value={name}
								maxLength={80}
								disabled={!editable}
								onChange={(event) => setName(event.target.value)}
							/>
						</label>
						<label>
							<span>{t("Команда, которая получает тикет")}</span>
							<select
								className="ui-input"
								value={team}
								disabled={!editable}
								onChange={(event) => setTeam(event.target.value)}
							>
								{meta.teams.map((item) => (
									<option key={item.id} value={item.id}>
										{tv(item.name)}
									</option>
								))}
							</select>
						</label>
						<label>
							<span>{t("Приоритет по умолчанию")}</span>
							<select
								className="ui-input"
								value={priority}
								disabled={!editable}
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
						</label>
						<fieldset className="team-wide ticket-catalog-fields">
							<legend className="text-sm text-muted">
								{t("Поля, которые заполняет автор")}
							</legend>
							{fields.length === 0 && (
								<p className="text-sm text-muted">
									{t("Без дополнительных полей.")}
								</p>
							)}
							{fields.map((field, index) => (
								<div key={field.id || index} className="ticket-catalog-field">
									<input
										className="ui-input"
										aria-label={t("Название поля")}
										placeholder={t("Название поля")}
										value={field.label}
										maxLength={80}
										disabled={!editable}
										onChange={(event) =>
											change(index, { label: event.target.value })
										}
									/>
									<select
										className="ui-input"
										aria-label={t("Вид поля")}
										value={field.kind}
										disabled={!editable}
										onChange={(event) =>
											change(index, {
												kind: event.target.value as TicketField["kind"],
											})
										}
									>
										<option value="text">{t("Текст")}</option>
										<option value="select">{t("Список")}</option>
									</select>
									<label className="team-check">
										<input
											type="checkbox"
											checked={Boolean(field.required)}
											disabled={!editable}
											onChange={(event) =>
												change(index, { required: event.target.checked })
											}
										/>
										<span>{t("Обязательное")}</span>
									</label>
									<Button
										size="small"
										variant="ghost"
										aria-label={t("Удалить поле {name}", {
											name: field.label,
										})}
										disabled={!editable}
										onClick={() =>
											setFields((list) => list.filter((_, at) => at !== index))
										}
									>
										<Trash2 size={14} aria-hidden="true" />
									</Button>
									{field.kind === "select" && (
										<textarea
											className="ui-input team-wide"
											rows={Math.min(
												8,
												Math.max(3, field.optionsText.split("\n").length + 1),
											)}
											aria-label={t("Варианты списка {name}", {
												name: field.label,
											})}
											placeholder={t("Каждый вариант с новой строки")}
											value={field.optionsText}
											disabled={!editable}
											onChange={(event) =>
												change(index, { optionsText: event.target.value })
											}
										/>
									)}
								</div>
							))}
							<Button
								size="small"
								variant="secondary"
								disabled={!editable || fields.length >= 12}
								onClick={() =>
									setFields((list) => [
										...list,
										{
											id: "",
											label: "",
											kind: "select",
											required: false,
											options: [],
											optionsText: "",
										},
									])
								}
							>
								<Plus size={14} aria-hidden="true" /> {t("Добавить поле")}
							</Button>
						</fieldset>
						<div className="team-actions team-wide">
							<Button
								size="small"
								type="submit"
								variant="primary"
								disabled={!editable || !name.trim() || !team}
								loading={save.isPending}
							>
								{t("Сохранить")}
							</Button>
							{type ? (
								<Button
									size="small"
									variant="ghost"
									disabled={!editable || save.isPending}
									onClick={() => void archive()}
								>
									{type.archived ? t("Вернуть из архива") : t("В архив")}
								</Button>
							) : (
								<Button size="small" variant="ghost" onClick={onDone}>
									{t("Отмена")}
								</Button>
							)}
						</div>
					</form>
					{save.error && (
						<p role="alert" className="text-sm text-danger">
							{save.error.message}
						</p>
					)}
				</div>
			</details>
		</li>
	);
}

function MacroRow({
	meta,
	macro,
	open,
	onDone,
}: {
	meta: TicketMeta;
	macro?: TicketMacro;
	open?: boolean;
	onDone?: () => void;
}) {
	const client = useQueryClient();
	const [name, setName] = useState(macro?.name ?? "");
	const [status, setStatus] = useState<TicketStatus>(
		macro?.status ?? "in_progress",
	);
	const [comment, setComment] = useState(macro?.comment ?? "");
	const [teams, setTeams] = useState<string[]>(macro?.teams ?? []);
	const refresh = () => {
		void client.invalidateQueries({ queryKey: ["tickets"] });
		onDone?.();
	};
	const save = useMutation({
		mutationFn: () =>
			ticketsService.saveMacro({
				...(macro ? { id: macro.id } : {}),
				name: name.trim(),
				status,
				comment,
				teams,
			}),
		onSuccess: refresh,
	});
	const remove = useMutation({
		mutationFn: () => ticketsService.removeMacro(macro?.id ?? ""),
		onSuccess: refresh,
	});
	const editable = meta.catalogStored;
	const askRemove = async () => {
		if (!macro) return;
		const ok = await confirmAction({
			title: t("Удалить макрос «{name}»?", { name: macro.name }),
			description: t("Тикеты, где его уже применили, не изменятся."),
			confirmLabel: t("Удалить"),
			danger: true,
		});
		if (ok) remove.mutate();
	};
	const error = save.error ?? remove.error;
	return (
		<li>
			<details open={open}>
				<summary>
					<Zap size={16} aria-hidden="true" />
					<b>{macro ? tv(macro.name) : t("Новый макрос")}</b>
					{macro && <Badge>{tv(ticketStatuses[macro.status])}</Badge>}
					{macro && (
						<Badge>
							{macro.teams?.length
								? macro.teams
										.map(
											(id) =>
												tv(meta.teams.find((item) => item.id === id)?.name) ??
												id,
										)
										.join(", ")
								: t("все команды")}
						</Badge>
					)}
				</summary>
				<div className="team-body">
					<form
						className="team-fields"
						onSubmit={(event) => {
							event.preventDefault();
							if (name.trim()) save.mutate();
						}}
					>
						<label>
							<span>{t("Название")}</span>
							<input
								className="ui-input"
								value={name}
								maxLength={80}
								disabled={!editable}
								onChange={(event) => setName(event.target.value)}
							/>
						</label>
						<label>
							<span>{t("Статус после макроса")}</span>
							<select
								className="ui-input"
								value={status}
								disabled={!editable}
								onChange={(event) =>
									setStatus(event.target.value as TicketStatus)
								}
							>
								{Object.entries(ticketStatuses).map(([id, label]) => (
									<option key={id} value={id}>
										{tv(label)}
									</option>
								))}
							</select>
						</label>
						<label className="team-wide">
							<span>{t("Комментарий")}</span>
							<textarea
								className="ui-input"
								rows={3}
								value={comment}
								maxLength={2000}
								disabled={!editable}
								onChange={(event) => setComment(event.target.value)}
							/>
						</label>
						<fieldset className="team-wide ticket-catalog-teams">
							<legend className="text-sm text-muted">
								{t("Каким командам доступен (никто не отмечен — всем)")}
							</legend>
							{meta.teams.map((item) => (
								<label key={item.id} className="team-check">
									<input
										type="checkbox"
										checked={teams.includes(item.id)}
										disabled={!editable}
										onChange={(event) =>
											setTeams((list) =>
												event.target.checked
													? [...list, item.id]
													: list.filter((id) => id !== item.id),
											)
										}
									/>
									<span>{tv(item.name)}</span>
								</label>
							))}
						</fieldset>
						<div className="team-actions team-wide">
							<Button
								size="small"
								type="submit"
								variant="primary"
								disabled={!editable || !name.trim()}
								loading={save.isPending}
							>
								{t("Сохранить")}
							</Button>
							{macro ? (
								<Button
									size="small"
									variant="ghost"
									disabled={!editable}
									loading={remove.isPending}
									onClick={() => void askRemove()}
								>
									<Trash2 size={14} aria-hidden="true" /> {t("Удалить")}
								</Button>
							) : (
								<Button size="small" variant="ghost" onClick={onDone}>
									{t("Отмена")}
								</Button>
							)}
						</div>
					</form>
					{error && (
						<p role="alert" className="text-sm text-danger">
							{error.message}
						</p>
					)}
				</div>
			</details>
		</li>
	);
}
