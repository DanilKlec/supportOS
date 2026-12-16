import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Button, Field } from "@/components/ui";
import { TagChip } from "@/features/mail-cases/MailCaseTags";
import { mailService } from "@/services/mail.service";
import type { MailQuickReply, MailTag } from "@/services/mail-cases.service";
import { mailCasesService } from "@/services/mail-cases.service";
import { ErrorToast } from "@/shared/errors/error-toasts";
import { t } from "@/shared/i18n";
import { mailCaseLabels } from "./MailTickets";

type Draft = Omit<MailQuickReply, "id" | "position"> & { id?: string };

/**
 * Answers in one click: a mail template, the tags it sets and the status the
 * letter takes once the answer is sent.
 */
export function MailQuickReplies({
	items,
	mailboxes,
	tags,
	canManage,
}: {
	items: MailQuickReply[];
	mailboxes: { id: string; address: string }[];
	tags: MailTag[];
	canManage: boolean;
}) {
	const client = useQueryClient();
	const [draft, setDraft] = useState<Draft>();
	const [box, setBox] = useState(mailboxes[0]?.id ?? "");
	const [search, setSearch] = useState("");
	const query = useDeferredValue(search.trim());
	const templates = useQuery({
		queryKey: ["mail-cases", "quick-templates", box, query],
		queryFn: ({ signal }) =>
			mailService.templates(box, "shared", query, 0, signal),
		enabled: Boolean(draft && box),
		staleTime: 60_000,
	});
	const refresh = () => client.invalidateQueries({ queryKey: ["mail-cases"] });
	const save = useMutation({
		mutationFn: (next: Draft) => mailCasesService.saveQuickReply(next),
		onSuccess: () => {
			setDraft(undefined);
			void refresh();
		},
	});
	const remove = useMutation({
		mutationFn: (id: string) => mailCasesService.deleteQuickReply(id),
		onSuccess: () => void refresh(),
	});
	const error = save.error ?? remove.error;
	return (
		<section aria-label={t("Быстрые ответы")}>
			<h3>{t("Быстрые ответы")}</h3>
			<p className="ticket-muted">
				{t(
					"Кнопка в карточке письма: вставляет шаблон в ответ, а после отправки ставит теги и меняет статус.",
				)}
			</p>
			{items.length === 0 ? (
				<p className="ticket-muted">{t("Быстрых ответов пока нет.")}</p>
			) : (
				<ul className="mail-automation-rules">
					{items.map((item) => (
						<li key={item.id}>
							<div>
								<strong>{item.name}</strong>
								<span className="mail-automation-effects">
									{item.tagIds
										.map((id) => tags.find((tag) => tag.id === id))
										.filter((tag) => tag !== undefined)
										.map((tag) => (
											<TagChip key={tag.id} tag={tag} />
										))}
									{item.statusAfter && (
										<span className="ticket-muted">
											{t("→ {status}", {
												status: mailCaseLabels[item.statusAfter],
											})}
										</span>
									)}
								</span>
							</div>
							{canManage && (
								<span className="mail-automation-actions">
									<button
										type="button"
										className="mail-button"
										onClick={() => setDraft(item)}
									>
										{t("Изменить")}
									</button>
									<button
										type="button"
										className="mail-button"
										aria-label={t("Удалить быстрый ответ {name}", {
											name: item.name,
										})}
										disabled={remove.isPending}
										onClick={() => remove.mutate(item.id)}
									>
										<Trash2 size={13} aria-hidden="true" />
									</button>
								</span>
							)}
						</li>
					))}
				</ul>
			)}
			{canManage && !draft && (
				<Button
					size="small"
					variant="secondary"
					onClick={() =>
						setDraft({
							name: "",
							templateId: "",
							tagIds: [],
							statusAfter: null,
						})
					}
				>
					<Plus size={14} aria-hidden="true" /> {t("Добавить быстрый ответ")}
				</Button>
			)}
			{draft && (
				<form
					className="mail-automation-rule"
					onSubmit={(event) => {
						event.preventDefault();
						save.mutate(draft);
					}}
				>
					<Field label={t("Название")}>
						<input
							className="ui-input"
							maxLength={60}
							required
							placeholder={t("Например: Вывод в обработке")}
							value={draft.name}
							onChange={(event) =>
								setDraft({ ...draft, name: event.target.value })
							}
						/>
					</Field>
					<div className="mail-automation-row">
						<Field label={t("Ящик шаблона")}>
							<select
								className="ui-input"
								value={box}
								onChange={(event) => setBox(event.target.value)}
							>
								{mailboxes.map((item) => (
									<option key={item.id} value={item.id}>
										{item.address}
									</option>
								))}
							</select>
						</Field>
						<Field label={t("Поиск шаблона")}>
							<input
								className="ui-input"
								value={search}
								onChange={(event) => setSearch(event.target.value)}
							/>
						</Field>
					</div>
					<Field label={t("Шаблон")}>
						<select
							className="ui-input"
							required
							value={draft.templateId}
							onChange={(event) =>
								setDraft({ ...draft, templateId: event.target.value })
							}
						>
							<option value="">{t("Выберите шаблон")}</option>
							{draft.templateId &&
								!templates.data?.templates.some(
									({ id }) => id === draft.templateId,
								) && (
									<option value={draft.templateId}>
										{t("Текущий шаблон")}
									</option>
								)}
							{templates.data?.templates.map((template) => (
								<option key={template.id} value={template.id}>
									{template.title}
								</option>
							))}
						</select>
					</Field>
					{tags.length > 0 && (
						<fieldset className="mail-automation-tags">
							<legend>{t("Поставить теги")}</legend>
							{tags.map((tag) => (
								<label key={tag.id}>
									<input
										type="checkbox"
										checked={draft.tagIds.includes(tag.id)}
										onChange={(event) =>
											setDraft({
												...draft,
												tagIds: event.target.checked
													? [...draft.tagIds, tag.id]
													: draft.tagIds.filter((id) => id !== tag.id),
											})
										}
									/>
									<TagChip tag={tag} />
								</label>
							))}
						</fieldset>
					)}
					<Field label={t("Статус после отправки")}>
						<select
							className="ui-input"
							value={draft.statusAfter ?? ""}
							onChange={(event) =>
								setDraft({
									...draft,
									statusAfter:
										(event.target.value as Draft["statusAfter"]) || null,
								})
							}
						>
							<option value="">{t("Не менять")}</option>
							<option value="pending">{mailCaseLabels.pending}</option>
							<option value="closed">{mailCaseLabels.closed}</option>
						</select>
					</Field>
					<div className="mail-automation-actions">
						<Button
							type="submit"
							size="small"
							variant="primary"
							loading={save.isPending}
						>
							{t("Сохранить быстрый ответ")}
						</Button>
						<Button
							size="small"
							variant="secondary"
							onClick={() => setDraft(undefined)}
						>
							{t("Отмена")}
						</Button>
					</div>
				</form>
			)}
			<ErrorToast message={error ? error.message : undefined} />
		</section>
	);
}
