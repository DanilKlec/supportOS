import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Field } from "@/components/ui";
import { TagChip } from "@/features/mail-cases/MailCaseTags";
import {
	type MailAutomationSettings,
	type MailRule,
	type MailRuleField,
	mailCasesService,
} from "@/services/mail-cases.service";
import { ErrorToast } from "@/shared/errors/error-toasts";
import { t } from "@/shared/i18n";
import { BaseModal } from "@/shared/modals/BaseModal";
import { allDay, type WorkingHours } from "../../../shared/working-hours.js";
import { MailQuickReplies } from "./MailQuickReplies";

const weekdays: [number, string][] = [
	[1, t("Пн")],
	[2, t("Вт")],
	[3, t("Ср")],
	[4, t("Чт")],
	[5, t("Пт")],
	[6, t("Сб")],
	[7, t("Вс")],
];
const zones = [
	"Europe/Bucharest",
	"Europe/Moscow",
	"Europe/Kyiv",
	"Europe/London",
	"UTC",
];

const fieldLabels: Record<MailRuleField, string> = {
	any: t("везде"),
	subject: t("в теме"),
	text: t("в тексте"),
	from: t("в отправителе"),
	to: t("в адресе получателя"),
};

type Draft = Omit<MailRule, "id" | "position"> & { id?: string };
const emptyRule: Draft = {
	name: "",
	enabled: true,
	field: "any",
	text: "",
	mailboxId: null,
	tagIds: [],
	teamId: null,
};

/**
 * What happens to a new letter by itself: rules that tag it and hand it to a
 * team, the time it may wait for the first answer, assignment and closing.
 */
export function MailAutomation({ onClose }: { onClose: () => void }) {
	const client = useQueryClient();
	const data = useQuery({
		queryKey: ["mail-cases", "automation"],
		queryFn: ({ signal }) => mailCasesService.automation(signal),
	});
	const tags = useQuery({
		queryKey: ["mail-cases", "tags"],
		queryFn: ({ signal }) => mailCasesService.tags(signal),
		staleTime: 60_000,
	});
	const [settings, setSettings] = useState<MailAutomationSettings>();
	const [rule, setRule] = useState<Draft>();
	useEffect(() => {
		if (data.data?.settings && !settings) setSettings(data.data.settings);
	}, [data.data, settings]);
	const refresh = () => client.invalidateQueries({ queryKey: ["mail-cases"] });
	const saveSettings = useMutation({
		mutationFn: (next: MailAutomationSettings) =>
			mailCasesService.saveSettings(next),
		onSuccess: (saved) => {
			setSettings(saved);
			void refresh();
		},
	});
	const saveRule = useMutation({
		mutationFn: (next: Draft) => mailCasesService.saveRule(next),
		onSuccess: () => {
			setRule(undefined);
			void refresh();
		},
	});
	const removeRule = useMutation({
		mutationFn: (id: string) => mailCasesService.deleteRule(id),
		onSuccess: () => void refresh(),
	});
	const allTags = tags.data?.tags ?? [];
	const teams = data.data?.teams ?? [];
	const mailboxes = data.data?.mailboxes ?? [];
	const canManage = Boolean(data.data?.canManage);
	const error = saveSettings.error ?? saveRule.error ?? removeRule.error;
	const hours = settings?.workingHours ?? allDay;
	const setHours = (change: Partial<WorkingHours>) =>
		settings &&
		setSettings({ ...settings, workingHours: { ...hours, ...change } });
	const teamName = (id: string | null) =>
		teams.find((team) => team.id === id)?.name ?? id;

	return (
		<BaseModal title={t("Автоматизация писем")} onClose={onClose} size="lg">
			{data.data?.ready === false ? (
				<p className="ticket-muted">{data.data.error}</p>
			) : (
				<div className="mail-automation">
					<section aria-label={t("Общие настройки")}>
						<h3>{t("Общие настройки")}</h3>
						{settings && (
							<form
								className="mail-automation-settings"
								onSubmit={(event) => {
									event.preventDefault();
									saveSettings.mutate(settings);
								}}
							>
								<Field
									label={t("Время на первый ответ, минут (0 — без таймера)")}
								>
									<input
										className="ui-input"
										type="number"
										min={0}
										max={10080}
										disabled={!canManage}
										value={settings.slaMinutes}
										onChange={(event) =>
											setSettings({
												...settings,
												slaMinutes: Number(event.target.value),
											})
										}
									/>
								</Field>
								<Field
									label={t(
										"Закрывать «Ждём игрока» после, дней (0 — не закрывать)",
									)}
								>
									<input
										className="ui-input"
										type="number"
										min={0}
										max={60}
										disabled={!canManage}
										value={settings.autocloseDays}
										onChange={(event) =>
											setSettings({
												...settings,
												autocloseDays: Number(event.target.value),
											})
										}
									/>
								</Field>
								<fieldset className="mail-automation-hours">
									<legend>{t("Рабочее время для таймера")}</legend>
									<div className="mail-automation-days">
										{weekdays.map(([day, label]) => (
											<label key={day}>
												<input
													type="checkbox"
													disabled={!canManage}
													checked={hours.days.includes(day)}
													onChange={(event) =>
														setHours({
															days: event.target.checked
																? [...hours.days, day].sort()
																: hours.days.filter((item) => item !== day),
														})
													}
												/>
												{label}
											</label>
										))}
									</div>
									<div className="mail-automation-row">
										<Field label={t("С, час")}>
											<input
												className="ui-input"
												type="number"
												min={0}
												max={23}
												disabled={!canManage}
												value={hours.from}
												onChange={(event) =>
													setHours({ from: Number(event.target.value) })
												}
											/>
										</Field>
										<Field label={t("До, час")}>
											<input
												className="ui-input"
												type="number"
												min={1}
												max={24}
												disabled={!canManage}
												value={hours.to}
												onChange={(event) =>
													setHours({ to: Number(event.target.value) })
												}
											/>
										</Field>
										<Field label={t("Часовой пояс")}>
											<input
												className="ui-input"
												list="mail-automation-zones"
												disabled={!canManage}
												value={hours.timeZone}
												onChange={(event) =>
													setHours({ timeZone: event.target.value.trim() })
												}
											/>
											<datalist id="mail-automation-zones">
												{zones.map((zone) => (
													<option key={zone} value={zone} />
												))}
											</datalist>
										</Field>
									</div>
									<p className="ticket-muted">
										{t(
											"Вне рабочего времени таймер стоит: письмо, пришедшее ночью, начинает отсчёт утром.",
										)}
									</p>
								</fieldset>
								<label className="mail-automation-check">
									<input
										type="checkbox"
										disabled={!canManage}
										checked={settings.csat}
										onChange={(event) =>
											setSettings({ ...settings, csat: event.target.checked })
										}
									/>
									{t(
										"Добавлять в ответы игроку ссылку «Оцените ответ» (оценки видны в статистике)",
									)}
								</label>
								<label className="mail-automation-check">
									<input
										type="checkbox"
										disabled={!canManage}
										checked={settings.autoassign}
										onChange={(event) =>
											setSettings({
												...settings,
												autoassign: event.target.checked,
											})
										}
									/>
									{t(
										"Назначать новое письмо сотруднику с наименьшим числом открытых писем (из команды правила или из тех, у кого есть доступ к ящику)",
									)}
								</label>
								{canManage && (
									<Button
										type="submit"
										size="small"
										variant="primary"
										loading={saveSettings.isPending}
									>
										{t("Сохранить настройки")}
									</Button>
								)}
							</form>
						)}
					</section>
					<section aria-label={t("Правила")}>
						<h3>{t("Правила")}</h3>
						<p className="ticket-muted">
							{t(
								"Правило проверяет каждое новое письмо: если текст найден, письмо получает теги и уходит команде. Срабатывают все подходящие правила, команду задаёт первое.",
							)}
						</p>
						<ul className="mail-automation-rules">
							{(data.data?.rules ?? []).map((item) => (
								<li key={item.id} data-enabled={item.enabled}>
									<div>
										<strong>{item.name}</strong>
										<span className="ticket-muted">
											{t("«{text}» {where}", {
												text: item.text,
												where: fieldLabels[item.field],
											})}
											{item.mailboxId &&
												` · ${mailboxes.find((box) => box.id === item.mailboxId)?.address ?? ""}`}
										</span>
										<span className="mail-automation-effects">
											{item.tagIds
												.map((id) => allTags.find((tag) => tag.id === id))
												.filter((tag) => tag !== undefined)
												.map((tag) => (
													<TagChip key={tag.id} tag={tag} />
												))}
											{item.teamId && (
												<span className="ticket-muted">
													{t("→ команда {team}", {
														team: teamName(item.teamId) ?? "",
													})}
												</span>
											)}
											{!item.enabled && (
												<span className="ticket-muted">{t("выключено")}</span>
											)}
										</span>
									</div>
									{canManage && (
										<span className="mail-automation-actions">
											<button
												type="button"
												className="mail-button"
												onClick={() => setRule(item)}
											>
												{t("Изменить")}
											</button>
											<button
												type="button"
												className="mail-button"
												aria-label={t("Удалить правило {name}", {
													name: item.name,
												})}
												disabled={removeRule.isPending}
												onClick={() => removeRule.mutate(item.id)}
											>
												<Trash2 size={13} aria-hidden="true" />
											</button>
										</span>
									)}
								</li>
							))}
							{!data.isPending && !data.data?.rules.length && (
								<li className="ticket-muted">{t("Правил пока нет.")}</li>
							)}
						</ul>
						{canManage && !rule && (
							<Button
								size="small"
								variant="secondary"
								onClick={() => setRule(emptyRule)}
							>
								<Plus size={14} aria-hidden="true" /> {t("Добавить правило")}
							</Button>
						)}
						{rule && (
							<form
								className="mail-automation-rule"
								onSubmit={(event) => {
									event.preventDefault();
									saveRule.mutate(rule);
								}}
							>
								<Field label={t("Название")}>
									<input
										className="ui-input"
										maxLength={80}
										value={rule.name}
										placeholder={t("Например: Вывод средств")}
										onChange={(event) =>
											setRule({ ...rule, name: event.target.value })
										}
									/>
								</Field>
								<div className="mail-automation-row">
									<Field label={t("Если найдено")}>
										<input
											className="ui-input"
											maxLength={200}
											value={rule.text}
											placeholder={t("вывод")}
											onChange={(event) =>
												setRule({ ...rule, text: event.target.value })
											}
										/>
									</Field>
									<Field label={t("Где искать")}>
										<select
											className="ui-input"
											value={rule.field}
											onChange={(event) =>
												setRule({
													...rule,
													field: event.target.value as MailRuleField,
												})
											}
										>
											{(Object.keys(fieldLabels) as MailRuleField[]).map(
												(field) => (
													<option key={field} value={field}>
														{fieldLabels[field]}
													</option>
												),
											)}
										</select>
									</Field>
									<Field label={t("Ящик")}>
										<select
											className="ui-input"
											value={rule.mailboxId ?? ""}
											onChange={(event) =>
												setRule({
													...rule,
													mailboxId: event.target.value || null,
												})
											}
										>
											<option value="">{t("Все ящики")}</option>
											{mailboxes.map((box) => (
												<option key={box.id} value={box.id}>
													{box.address}
												</option>
											))}
										</select>
									</Field>
								</div>
								<fieldset className="mail-automation-tags">
									<legend>{t("Поставить теги")}</legend>
									{allTags.length ? (
										allTags.map((tag) => (
											<label key={tag.id}>
												<input
													type="checkbox"
													checked={rule.tagIds.includes(tag.id)}
													onChange={(event) =>
														setRule({
															...rule,
															tagIds: event.target.checked
																? [...rule.tagIds, tag.id]
																: rule.tagIds.filter((id) => id !== tag.id),
														})
													}
												/>
												<TagChip tag={tag} />
											</label>
										))
									) : (
										<span className="ticket-muted">
											{t("Сначала создайте теги в карточке письма.")}
										</span>
									)}
								</fieldset>
								<Field label={t("Передать команде")}>
									<select
										className="ui-input"
										value={rule.teamId ?? ""}
										onChange={(event) =>
											setRule({ ...rule, teamId: event.target.value || null })
										}
									>
										<option value="">{t("Не передавать")}</option>
										{teams.map((team) => (
											<option key={team.id} value={team.id}>
												{team.name}
											</option>
										))}
									</select>
								</Field>
								<label className="mail-automation-check">
									<input
										type="checkbox"
										checked={rule.enabled}
										onChange={(event) =>
											setRule({ ...rule, enabled: event.target.checked })
										}
									/>
									{t("Правило включено")}
								</label>
								<div className="mail-automation-actions">
									<Button
										type="submit"
										size="small"
										variant="primary"
										loading={saveRule.isPending}
									>
										{t("Сохранить правило")}
									</Button>
									<Button
										size="small"
										variant="secondary"
										onClick={() => setRule(undefined)}
									>
										{t("Отмена")}
									</Button>
								</div>
							</form>
						)}
					</section>
					<MailQuickReplies
						items={data.data?.quickReplies ?? []}
						mailboxes={mailboxes}
						tags={allTags}
						canManage={canManage}
					/>
					<ErrorToast message={error ? error.message : undefined} />
				</div>
			)}
		</BaseModal>
	);
}
