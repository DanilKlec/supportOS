import { Copy, Pencil, Trash2 } from "lucide-react";
import type { ProjectEmailRecord } from "@/entities/project-email";
import { localeTag, t } from "@/shared/i18n";
import {
	emailAddresses,
	projectEmailText,
} from "../../../shared/project-emails.js";
import { EmailRow } from "./ProjectEmailDetails";

/** One project's addresses with copy, edit and delete actions. */
export function ProjectEmailRecordView({
	record,
	showManagement,
	canEdit,
	onCopy,
	onEdit,
	onDelete,
	onAddAddress,
}: {
	record: ProjectEmailRecord;
	showManagement: boolean;
	canEdit: boolean;
	onCopy: (text: string, successMessage: string) => void;
	onEdit: () => void;
	onDelete: () => void;
	onAddAddress: () => void;
}) {
	return (
		<section>
			<div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-start sm:justify-between">
				<div className="min-w-0 sm:flex-1">
					<div className="text-xs font-semibold uppercase text-muted">
						{t("Выбранный проект")}
					</div>
					<h2 className="mt-1 truncate text-xl font-semibold">
						{record.projectName}
					</h2>
					<div className="mt-1 text-xs text-muted">
						{t("Обновлено")}{" "}
						{new Date(record.updatedAt).toLocaleDateString(localeTag())}
					</div>
				</div>

				<div className="ui-actions items-center flex flex-wrap shrink-0 gap-2">
					<button
						type="button"
						onClick={() =>
							onCopy(projectEmailText(record), t("Почты проекта скопированы"))
						}
						className="ui-button ui-button--primary inline-flex items-center justify-center gap-2 bg-accent font-semibold text-accent-foreground transition hover:bg-accent/90"
					>
						<Copy size={16} />
						{t("Копировать всё")}
					</button>
					<button
						type="button"
						style={!showManagement ? { display: "none" } : undefined}
						disabled={!canEdit}
						onClick={onEdit}
						className="ui-button ui-button--secondary ui-button--icon inline-flex items-center justify-center border border-border text-muted transition hover:bg-surface-elevated hover:text-foreground"
						aria-label={t("Редактировать почты проекта")}
					>
						<Pencil size={16} />
					</button>
					<button
						type="button"
						style={!showManagement ? { display: "none" } : undefined}
						disabled={!canEdit}
						onClick={onDelete}
						className="ui-button ui-button--danger-quiet ui-button--icon inline-flex items-center justify-center border border-border text-muted transition hover:bg-surface-elevated hover:text-red-400"
						aria-label={t("Удалить почты проекта")}
					>
						<Trash2 size={16} />
					</button>
				</div>
			</div>

			<div className="p-4">
				<div className="grid min-w-0 grid-cols-1 gap-2">
					{emailAddresses(record).map((row) => (
						<EmailRow
							key={row.id}
							label={row.type}
							email={row.email}
							note={row.note}
							onCopy={(email) => onCopy(email, t("Почта скопирована"))}
						/>
					))}
					{canEdit && (
						<button type="button" className="ui-button" onClick={onAddAddress}>
							{t("+ Добавить адрес")}
						</button>
					)}
				</div>

				<div className="mt-4 rounded-lg bg-background p-3 text-xs text-muted">
					<pre className="whitespace-pre-wrap break-all font-sans leading-5">
						{projectEmailText(record)}
					</pre>
				</div>
			</div>
		</section>
	);
}
