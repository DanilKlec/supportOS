import { useState } from "react";
import type { ProjectEmailRecord } from "@/entities/project-email";
import {
	type ProjectEmailImportMode,
	type ProjectEmailImportPreview,
	projectEmailImportService,
} from "@/services/project-email-import.service";
import { useToast } from "@/shared/hooks/useToast";
import { t } from "@/shared/i18n";
import { mergeEmailImport } from "../../../shared/project-emails.js";

/**
 * Google Sheets import for project emails: preview a sheet, then merge it
 * into the draft directory or replace it. `onCommitted` gets the first
 * imported record's id so the page can select it.
 */
export function useProjectEmailImport({
	canEdit,
	records,
	replaceRecords,
	upsertRecords,
	onCommitted,
}: {
	canEdit: boolean;
	records: ProjectEmailRecord[];
	replaceRecords: (records: ProjectEmailRecord[]) => void;
	upsertRecords: (records: ProjectEmailRecord[]) => void;
	onCommitted: (firstId: string | undefined) => void;
}) {
	const { showToast } = useToast();
	const [sheetUrl, setSheetUrl] = useState("");
	const [mode, setMode] = useState<ProjectEmailImportMode>("upsert");
	const [preview, setPreview] = useState<ProjectEmailImportPreview>();
	const [importing, setImporting] = useState(false);
	const [committing, setCommitting] = useState(false);

	const loadPreview = async () => {
		if (!canEdit) return;
		setImporting(true);

		try {
			const nextPreview = await projectEmailImportService.preview(sheetUrl);

			setPreview(nextPreview);
			showToast(t("Предпросмотр готов"));
		} catch (error) {
			showToast(
				error instanceof Error
					? error.message
					: t("Не удалось загрузить данные"),
			);
		} finally {
			setImporting(false);
		}
	};

	const commitPreview = () => {
		if (!canEdit) return;
		if (!preview || preview.records.length === 0) return;

		setCommitting(true);

		try {
			if (mode === "replace") {
				replaceRecords(preview.records);
			} else {
				upsertRecords(
					preview.records.map((row) =>
						mergeEmailImport(
							records.find((old) => old.slug === row.slug),
							row,
						),
					),
				);
			}

			showToast(
				t(
					"Добавлено в черновик проектов: {length}. Сохраните для публикации.",
					{ length: preview.records.length },
				),
			);
			onCommitted(preview.records[0]?.id);
			setPreview(undefined);
			setSheetUrl("");
		} finally {
			setCommitting(false);
		}
	};

	return {
		sheetUrl,
		setSheetUrl,
		mode,
		setMode,
		preview,
		importing,
		committing,
		loadPreview,
		commitPreview,
	};
}
