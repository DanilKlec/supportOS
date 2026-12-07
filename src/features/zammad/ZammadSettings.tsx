import { useQuery } from "@tanstack/react-query";
import {
	ArrowDownLeft,
	ArrowUpRight,
	CheckCircle2,
	Copy,
	KeyRound,
	RefreshCcw,
	UsersRound,
	Webhook,
} from "lucide-react";
import { useState } from "react";
import { Button, ErrorState, Field, LoadingState } from "@/components/ui";
import { Panel } from "@/features/operations/OperationsWorkspace";
import { ticketsService } from "@/services/tickets.service";
import { useToast } from "@/shared/hooks/useToast";
import { t, tv } from "@/shared/i18n";
import { ago } from "./ZammadPage";
import { syncLog, zammadGroups, zammadInstance } from "./zammad-mock";
import "../tickets/tickets.css";
import "./zammad.css";

const defaultGroup: Record<string, string> = {
	finance: "Финансы",
	vip: "VIP",
	kyc: "KYC",
	risk: "Тех. отдел",
};

/**
 * Zammad settings PREVIEW: what an admin would fill in to connect a Zammad
 * instance. Nothing is saved or sent.
 */
export function ZammadSettings() {
	const { showToast } = useToast();
	const meta = useQuery({
		queryKey: ["tickets", "meta"],
		queryFn: ({ signal }) => ticketsService.meta(signal),
	});
	const [checking, setChecking] = useState(false);
	const [checkedAt, setCheckedAt] = useState(
		new Date(Date.now() - 4 * 60_000).toISOString(),
	);
	const webhookUrl = `${location.origin}/api/zammad/webhook`;
	return (
		<Panel
			title={t("Zammad — тикеты и почта поддержки")}
			aside={
				<span
					className="zammad-preview-tag"
					title={t(
						"Zammad не подключён: тикеты и сообщения придуманы для показа",
					)}
				>
					{t("Превью")}
				</span>
			}
		>
			<div className="zammad-settings">
				<p className="text-sm text-muted">
					{t(
						"Тикеты Zammad открываются в разделе «Zammad»: доска и список, переписка с клиентом, заметки, статусы. Клиент Zammad связывается с игроком SupportOS по email, изменения из Zammad приходят по вебхуку.",
					)}
				</p>

				<section className="zammad-card-panel" aria-label={t("Подключение")}>
					<h4>
						<KeyRound size={16} aria-hidden="true" /> {t("Подключение")}
						<span className="zammad-ok">
							<CheckCircle2 size={14} aria-hidden="true" />
							{t("Подключено как {agent}", { agent: zammadInstance.agent })}
						</span>
					</h4>
					<div className="zammad-fields">
						<Field label={t("Адрес Zammad")}>
							<input
								className="ui-input w-full"
								defaultValue={zammadInstance.url}
							/>
						</Field>
						<Field label={t("Токен доступа")}>
							<input
								className="ui-input w-full"
								type="password"
								defaultValue="zammad-preview-token-000000"
								autoComplete="off"
							/>
						</Field>
					</div>
					<p className="ticket-muted">
						{t(
							"Токен создаётся в Zammad: Профиль → Токен доступа, у отдельного пользователя-агента с правами ticket.agent на нужные группы. Токен хранится на сервере и в браузер не отдаётся.",
						)}
					</p>
					<div
						className="zammad-actions-end"
						style={{ justifyContent: "flex-start", alignItems: "center" }}
					>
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
							{t("Zammad {version} · групп: {groups} · проверено {when}", {
								version: zammadInstance.version,
								groups: zammadGroups.length,
								when: ago(checkedAt),
							})}
						</span>
					</div>
				</section>

				<section
					className="zammad-card-panel"
					aria-label={t("Группы и команды")}
				>
					<h4>
						<UsersRound size={16} aria-hidden="true" /> {t("Группы и команды")}
					</h4>
					<p className="ticket-muted">
						{t(
							"Сотрудник видит тикеты тех групп Zammad, которые связаны с его командами в SupportOS.",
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
						<div className="zammad-table-wrap">
							<table className="zammad-table">
								<thead>
									<tr>
										<th>{t("Команда SupportOS")}</th>
										<th>{t("Группа Zammad")}</th>
									</tr>
								</thead>
								<tbody>
									{meta.data.teams.map((team) => (
										<tr key={team.id}>
											<td>{tv(team.name)}</td>
											<td>
												<select
													className="ui-input"
													aria-label={t("Группа Zammad для команды {team}", {
														team: tv(team.name),
													})}
													defaultValue={defaultGroup[team.id] ?? "Поддержка L1"}
												>
													<option value="">{t("Не связывать")}</option>
													{zammadGroups.map((group) => (
														<option key={group}>{group}</option>
													))}
												</select>
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</section>

				<section className="zammad-card-panel" aria-label={t("Синхронизация")}>
					<h4>
						<RefreshCcw size={16} aria-hidden="true" />{" "}
						{t("Что синхронизировать")}
					</h4>
					<div className="zammad-checks">
						{[
							t("Тикеты, статусы, приоритеты и владельцы"),
							t("Сообщения клиентов и ответы агентов"),
							t("Внутренние заметки"),
							t("Теги"),
							t("Искать игрока SupportOS по email клиента"),
							t("Уведомлять о новых и эскалированных тикетах"),
						].map((name) => (
							<label key={name}>
								<input type="checkbox" defaultChecked />
								{name}
							</label>
						))}
					</div>
				</section>

				<section className="zammad-card-panel" aria-label={t("Вебхук")}>
					<h4>
						<Webhook size={16} aria-hidden="true" /> {t("Вебхук из Zammad")}
						<span className="ticket-muted">
							{t("последнее событие {when}", { when: ago(syncLog[0].at) })}
						</span>
					</h4>
					<p className="ticket-muted">
						{t(
							"В Zammad: Управление → Вебхук — вставьте адрес и секрет подписи. Затем Управление → Триггеры: триггер «при создании и изменении тикета» с действием «Вебхук». SupportOS проверяет подпись X-Hub-Signature каждого события.",
						)}
					</p>
					<div className="zammad-fields">
						<Field label={t("Адрес для Zammad")}>
							<div className="zammad-copy">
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
						<Field label={t("Секрет подписи")}>
							<input
								className="ui-input w-full"
								type="password"
								defaultValue="zammad-preview-secret"
								autoComplete="off"
							/>
						</Field>
					</div>
					<div className="zammad-table-wrap">
						<table className="zammad-table">
							<thead>
								<tr>
									<th>{t("Когда")}</th>
									<th>{t("Куда")}</th>
									<th>{t("Событие")}</th>
								</tr>
							</thead>
							<tbody>
								{syncLog.map((event) => (
									<tr key={event.id}>
										<td>
											<span className="ticket-muted">{ago(event.at)}</span>
										</td>
										<td>
											<span className="zammad-direction">
												{event.direction === "in" ? (
													<>
														<ArrowDownLeft size={13} aria-hidden="true" />{" "}
														{t("из Zammad")}
													</>
												) : (
													<>
														<ArrowUpRight size={13} aria-hidden="true" />{" "}
														{t("в Zammad")}
													</>
												)}
											</span>
										</td>
										<td className={event.ok ? undefined : "zammad-fail"}>
											{event.what}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</section>

				<div className="zammad-actions-end">
					<Button
						variant="primary"
						onClick={() =>
							showToast(t("Это превью: настройки не сохраняются."))
						}
					>
						{t("Сохранить")}
					</Button>
				</div>
			</div>
		</Panel>
	);
}
