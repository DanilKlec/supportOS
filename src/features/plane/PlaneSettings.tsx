import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Copy, KeyRound, Route, Webhook } from "lucide-react";
import { useState } from "react";
import { Button, ErrorState, Field, LoadingState } from "@/components/ui";
import { Panel } from "@/features/operations/OperationsWorkspace";
import { ticketsService } from "@/services/tickets.service";
import { useToast } from "@/shared/hooks/useToast";
import { t, tv } from "@/shared/i18n";
import { ago, PlaneMark } from "./PlaneTicketPanel";
import {
	defaultTeamProjects,
	planeProjects,
	planeWorkspace,
	recentDeliveries,
} from "./plane-mock";
import "./plane.css";
import "../tickets/tickets.css";

const stateRules = [
	{
		group: "Backlog, Todo",
		options: [t("Ничего не менять"), t("Поставить SLA тикета на паузу")],
	},
	{
		group: "In Progress, In Review",
		options: [t("Тикет «В работе»"), t("Ничего не менять")],
	},
	{
		group: "Done",
		options: [
			t("Напомнить отметить тикет решённым"),
			t("Сразу отметить тикет решённым"),
			t("Ничего не менять"),
		],
	},
	{
		group: "Cancelled",
		options: [
			t("Вернуть тикет в работу с комментарием"),
			t("Ничего не менять"),
		],
	},
];

/**
 * Plane settings PREVIEW: what an admin would fill in to connect a Plane
 * workspace. Nothing is saved or sent.
 */
export function PlaneSettings() {
	const { showToast } = useToast();
	const meta = useQuery({
		queryKey: ["tickets", "meta"],
		queryFn: ({ signal }) => ticketsService.meta(signal),
	});
	const [cloud, setCloud] = useState(true);
	const [checking, setChecking] = useState(false);
	const [checkedAt, setCheckedAt] = useState(
		new Date(Date.now() - 3 * 60_000).toISOString(),
	);
	const webhookUrl = `${location.origin}/api/plane/webhook`;
	const notSaved = () => showToast(t("Это превью: настройки не сохраняются."));

	return (
		<Panel
			title={t("Plane — задачи для разработчиков")}
			aside={
				<span
					className="plane-preview-tag"
					title={t("Plane не подключён: задачи и ответы придуманы для показа")}
				>
					{t("Превью")}
				</span>
			}
		>
			<div className="plane-settings">
				<p className="text-sm text-muted">
					{t(
						"Сотрудник поддержки создаёт из тикета задачу в Plane или привязывает существующую. Статус задачи и ответы разработчиков приходят обратно в тикет, комментарии из тикета уходят в задачу.",
					)}
				</p>

				<section className="plane-card" aria-label={t("Подключение")}>
					<h4>
						<KeyRound size={16} aria-hidden="true" /> {t("Подключение")}
						<span className="plane-connected">
							<CheckCircle2 size={14} aria-hidden="true" />
							{t("Подключено как {bot}", { bot: planeWorkspace.bot })}
						</span>
					</h4>
					<div className="plane-grid">
						<Field label={t("Где Plane")}>
							<select
								className="ui-input w-full"
								value={cloud ? "cloud" : "self"}
								onChange={(event) => setCloud(event.target.value === "cloud")}
							>
								<option value="cloud">Plane Cloud · api.plane.so</option>
								<option value="self">{t("Свой сервер Plane")}</option>
							</select>
						</Field>
						{!cloud && (
							<Field label={t("Адрес сервера")}>
								<input
									className="ui-input w-full"
									placeholder="https://plane.example.com"
								/>
							</Field>
						)}
						<Field label={t("Workspace (slug из адреса)")}>
							<input
								className="ui-input w-full"
								defaultValue={planeWorkspace.slug}
							/>
						</Field>
						<Field label={t("API-ключ")}>
							<input
								className="ui-input w-full"
								type="password"
								defaultValue="plane_api_preview_0000000000003f9a"
								autoComplete="off"
							/>
						</Field>
					</div>
					<p className="ticket-muted">
						{t(
							"Ключ создаётся в Plane: Profile settings → Personal Access Tokens, лучше от отдельного пользователя-бота. Ключ хранится на сервере и в браузер не отдаётся.",
						)}
					</p>
					<div className="plane-actions">
						<Button
							size="small"
							variant="secondary"
							loading={checking}
							onClick={() => {
								setChecking(true);
								setTimeout(() => {
									setChecking(false);
									setCheckedAt(new Date().toISOString());
								}, 800);
							}}
						>
							{t("Проверить подключение")}
						</Button>
						<span className="ticket-muted">
							{t("{workspace} · проектов: {count} · проверено {when}", {
								workspace: planeWorkspace.name,
								count: planeProjects.length,
								when: ago(checkedAt),
							})}
						</span>
					</div>
				</section>

				<section className="plane-card" aria-label={t("Куда уходят задачи")}>
					<h4>
						<Route size={16} aria-hidden="true" /> {t("Куда уходят задачи")}
					</h4>
					<p className="ticket-muted">
						{t(
							"Проект Plane подставляется по команде тикета, сотрудник может выбрать другой.",
						)}
					</p>
					{meta.isPending ? (
						<LoadingState message={t("Загружаем команды…")} />
					) : meta.error || !meta.data ? (
						<ErrorState
							title={t("Не удалось загрузить команды")}
							description={meta.error?.message ?? ""}
							onRetry={() => void meta.refetch()}
							retrying={meta.isFetching}
						/>
					) : (
						<div className="plane-table-wrap">
							<table className="plane-table">
								<thead>
									<tr>
										<th>{t("Команда тикета")}</th>
										<th>{t("Проект Plane")}</th>
										<th>{t("Метки по умолчанию")}</th>
									</tr>
								</thead>
								<tbody>
									{meta.data.teams.map((team) => (
										<tr key={team.id}>
											<td>{tv(team.name)}</td>
											<td>
												<select
													className="ui-input"
													aria-label={t("Проект Plane для команды {team}", {
														team: tv(team.name),
													})}
													defaultValue={defaultTeamProjects[team.id] ?? "tech"}
												>
													{planeProjects.map((project) => (
														<option key={project.id} value={project.id}>
															{project.identifier} · {project.name}
														</option>
													))}
												</select>
											</td>
											<td>
												<span
													className="plane-label"
													style={
														{
															"--plane-state": "#38bdf8",
														} as React.CSSProperties
													}
												>
													из поддержки
												</span>
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</section>

				<section className="plane-card" aria-label={t("Статусы")}>
					<h4>
						<PlaneMark size={16} />{" "}
						{t("Что делать с тикетом, когда меняется задача")}
					</h4>
					<div className="plane-table-wrap">
						<table className="plane-table">
							<thead>
								<tr>
									<th>{t("Статус задачи в Plane")}</th>
									<th>{t("Тикет в SupportOS")}</th>
								</tr>
							</thead>
							<tbody>
								{stateRules.map((rule) => (
									<tr key={rule.group}>
										<td>{rule.group}</td>
										<td>
											<select className="ui-input" aria-label={rule.group}>
												{rule.options.map((option) => (
													<option key={option}>{option}</option>
												))}
											</select>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<p className="ticket-muted">
						{t(
							"Сопоставление идёт по группе статуса Plane, поэтому свои статусы проекта (например, «QA») тоже попадут в нужную строку.",
						)}
					</p>
				</section>

				<section className="plane-card" aria-label={t("Вебхук")}>
					<h4>
						<Webhook size={16} aria-hidden="true" /> {t("Вебхук из Plane")}
						<span className="ticket-muted">
							{t("последнее событие {when}", {
								when: ago(recentDeliveries[0].at),
							})}
						</span>
					</h4>
					<p className="ticket-muted">
						{t(
							"В Plane: Workspace settings → Webhooks → Add webhook. Вставьте адрес, отметьте события задач и комментариев, секрет из Plane вставьте сюда — по нему SupportOS проверяет подпись каждого события.",
						)}
					</p>
					<div className="plane-grid">
						<Field label={t("Адрес для Plane")}>
							<div className="plane-copy">
								<input className="ui-input" readOnly value={webhookUrl} />
								<Button
									size="small"
									variant="secondary"
									aria-label={t("Скопировать адрес")}
									onClick={() =>
										void navigator.clipboard?.writeText(webhookUrl)
									}
								>
									<Copy size={14} aria-hidden="true" />
								</Button>
							</div>
						</Field>
						<Field label={t("Секрет вебхука")}>
							<input
								className="ui-input w-full"
								type="password"
								defaultValue="plane_wh_preview_000000000000"
								autoComplete="off"
							/>
						</Field>
					</div>
					<div className="plane-events">
						{[
							t("Задачи: изменения статуса и исполнителя"),
							t("Комментарии к задачам"),
							t("Удаление и архив задач"),
						].map((name) => (
							<label key={name}>
								<input type="checkbox" defaultChecked />
								{name}
							</label>
						))}
					</div>
					<div className="plane-table-wrap">
						<table className="plane-table">
							<thead>
								<tr>
									<th>{t("Когда")}</th>
									<th>{t("Событие")}</th>
									<th>{t("Задача")}</th>
									<th>{t("Что сделал SupportOS")}</th>
								</tr>
							</thead>
							<tbody>
								{recentDeliveries.map((delivery) => (
									<tr key={delivery.id}>
										<td className="ticket-muted">{ago(delivery.at)}</td>
										<td>{delivery.event}</td>
										<td className="plane-key">{delivery.key}</td>
										<td
											className={
												delivery.ok ? undefined : "plane-delivery-fail"
											}
										>
											{delivery.result}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</section>

				<div className="plane-actions plane-actions-end">
					<Button variant="primary" onClick={notSaved}>
						{t("Сохранить")}
					</Button>
				</div>
			</div>
		</Panel>
	);
}
