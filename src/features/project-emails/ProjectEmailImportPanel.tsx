import { CheckCircle2, FileSpreadsheet, Loader2, X } from "lucide-react";
import type {
	ProjectEmailImportMode,
	ProjectEmailImportPreview,
} from "@/services/project-email-import.service";
import { t } from "@/shared/i18n";

export function ProjectEmailImportPanel({
	committing,
	importing,
	mode,
	preview,
	sheetUrl,
	onCancel,
	onCommit,
	onLoadPreview,
	onModeChange,
	onSheetUrlChange,
}: {
	committing: boolean;
	importing: boolean;
	mode: ProjectEmailImportMode;
	preview?: ProjectEmailImportPreview;
	sheetUrl: string;
	onCancel: () => void;
	onCommit: () => void;
	onLoadPreview: () => void;
	onModeChange: (mode: ProjectEmailImportMode) => void;
	onSheetUrlChange: (value: string) => void;
}) {
	return (
		<section className="border-b border-border p-4">
			<div className="mb-4 flex items-center justify-between gap-3">
				<div>
					<div className="flex items-center gap-2 text-sm font-semibold">
						<FileSpreadsheet size={16} />
						{t("Импорт из Google-таблицы")}
					</div>
					<p className="mt-1 text-xs text-muted">
						{t("Столбец проекта и столбцы с типами почт.")}
					</p>
				</div>
				<button
					type="button"
					onClick={onCancel}
					className="ui-button ui-button--secondary ui-button--icon inline-flex items-center justify-center border border-border text-muted transition hover:bg-surface-elevated hover:text-foreground"
					aria-label={t("Закрыть импорт")}
				>
					<X size={16} />
				</button>
			</div>

			<div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto_auto]">
				<input
					value={sheetUrl}
					onChange={(event) => onSheetUrlChange(event.target.value)}
					className="ui-input border border-border bg-background outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/25"
					placeholder={t("Ссылка на доступную Google-таблицу")}
				/>

				<select
					value={mode}
					onChange={(event) =>
						onModeChange(event.target.value as ProjectEmailImportMode)
					}
					className="ui-input border border-border bg-background outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/25"
				>
					<option value="upsert">{t("Добавить и обновить")}</option>
					<option value="replace">{t("Заменить справочник")}</option>
				</select>

				<button
					type="button"
					onClick={onLoadPreview}
					disabled={importing || !sheetUrl.trim()}
					className="ui-button ui-button--primary inline-flex items-center justify-center gap-2 bg-accent font-semibold text-accent-foreground transition hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-60"
				>
					{importing ? (
						<Loader2 size={16} className="animate-spin" />
					) : (
						<FileSpreadsheet size={16} />
					)}
					{t("Предпросмотр")}
				</button>
			</div>

			{preview && (
				<div className="mt-4 rounded-lg bg-background p-3">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div className="inline-flex items-center gap-2 text-sm">
							<CheckCircle2 size={16} className="text-accent" />
							{t("Найдено проектов:")}
							<span className="font-semibold">{preview.records.length}</span>
						</div>

						<button
							type="button"
							onClick={onCommit}
							disabled={
								committing ||
								preview.records.length === 0 ||
								preview.errors.length > 0
							}
							className="ui-button ui-button--primary inline-flex items-center justify-center gap-2 bg-accent font-semibold text-accent-foreground transition hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-60"
						>
							{committing && <Loader2 size={15} className="animate-spin" />}
							{t("Применить импорт")}
						</button>
					</div>

					{preview.errors.length > 0 && (
						<div className="mt-3 space-y-1 text-sm text-red-300">
							{preview.errors.map((error) => (
								<div key={error}>{error}</div>
							))}
						</div>
					)}

					{preview.warnings.length > 0 && (
						<div className="supportos-scroll mt-3 max-h-24 overflow-auto text-xs text-amber-200">
							{preview.warnings.slice(0, 10).map((warning) => (
								<div key={warning}>{warning}</div>
							))}
						</div>
					)}
				</div>
			)}
		</section>
	);
}
