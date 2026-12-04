import { Search } from "lucide-react";
import type { ProjectEmailRecord } from "@/entities/project-email";
import { t } from "@/shared/i18n";
import { emailAddresses } from "../../../shared/project-emails.js";
import { EmptyState } from "./ProjectEmailDetails";

/** Searchable list of projects in the email directory. */
export function ProjectEmailList({
	query,
	onQueryChange,
	filteredRecords,
	totalCount,
	selectedId,
	onSelect,
}: {
	query: string;
	onQueryChange: (query: string) => void;
	filteredRecords: ProjectEmailRecord[];
	totalCount: number;
	selectedId?: string;
	onSelect: (id: string) => void;
}) {
	return (
		<aside className="flex h-[min(24rem,45dvh)] min-h-[18rem] min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface lg:h-auto lg:min-h-0">
			<div className="shrink-0 border-b border-border p-3">
				<div className="relative">
					<Search
						size={16}
						className="absolute left-3 top-1/2 -translate-y-1/2 text-muted"
					/>
					<input
						value={query}
						onChange={(event) => onQueryChange(event.target.value)}
						className="ui-input w-full border border-border bg-background pl-10 pr-3 outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/25"
						placeholder={t("Поиск проекта или почты…")}
					/>
				</div>
				<div className="mt-2 text-xs text-muted">
					{filteredRecords.length} {t("из")} {totalCount} {t("проектов")}
				</div>
				{query && (
					<button
						type="button"
						className="ui-button ui-button--secondary ui-button--compact mt-2"
						onClick={() => onQueryChange("")}
					>
						{t("Сбросить поиск")}
					</button>
				)}
			</div>

			<div className="supportos-scroll min-h-0 flex-1 overflow-auto">
				{filteredRecords.length > 0 ? (
					<div className="divide-y divide-border">
						{filteredRecords.map((record) => {
							const active = record.id === selectedId;

							return (
								<button
									key={record.id}
									type="button"
									onClick={() => onSelect(record.id)}
									className={`flex w-full min-w-0 items-center justify-between gap-3 px-3 py-3 text-left transition ${
										active
											? "bg-accent/10 text-foreground"
											: "text-foreground hover:bg-surface-elevated"
									}`}
								>
									<span className="min-w-0">
										<span className="block truncate text-sm font-semibold">
											{record.projectName}
										</span>
										<span className="mt-0.5 block truncate text-xs text-muted">
											{emailAddresses(record)[0]?.email ||
												t("Почта не указана")}
										</span>
									</span>
									<span className="shrink-0 rounded-md bg-background px-2 py-1 text-xs text-muted">
										{emailAddresses(record).length}
									</span>
								</button>
							);
						})}
					</div>
				) : (
					<EmptyState
						title={totalCount ? t("Ничего не найдено") : t("Проектов пока нет")}
						description={
							totalCount
								? t("Попробуйте другое название или почту.")
								: t("Данные публикуются через общую базу команды.")
						}
					/>
				)}
			</div>
		</aside>
	);
}
