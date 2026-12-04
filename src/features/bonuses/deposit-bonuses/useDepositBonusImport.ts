import { useState } from "react";
import type { BonusProject } from "@/entities/bonus";
import {
	type DepositBonusImportMode,
	type DepositBonusImportPreview,
	depositBonusImportService,
} from "@/services/deposit-bonus-import.service";
import { useToast } from "@/shared/hooks/useToast";
import { t } from "@/shared/i18n";

/**
 * Google Sheets import for deposit bonuses: preview a sheet, then merge or
 * replace the draft projects with it. `onCommitted` runs after a successful
 * commit so the page can close its import panel.
 */
export function useDepositBonusImport({
	canEdit,
	replaceProjects,
	upsertProjects,
	onCommitted,
}: {
	canEdit: boolean;
	replaceProjects: (projects: BonusProject[]) => void;
	upsertProjects: (projects: BonusProject[]) => void;
	onCommitted: () => void;
}) {
	const { showToast } = useToast();
	const [sheetUrl, setSheetUrl] = useState("");
	const [mode, setMode] = useState<DepositBonusImportMode>("upsert");
	const [preview, setPreview] = useState<DepositBonusImportPreview>();
	const [importing, setImporting] = useState(false);
	const [committing, setCommitting] = useState(false);

	const loadPreview = async () => {
		setImporting(true);

		try {
			const nextPreview = await depositBonusImportService.preview(sheetUrl);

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
		if (!preview || preview.projects.length === 0) return;

		setCommitting(true);

		try {
			if (mode === "replace") {
				replaceProjects(preview.projects);
			} else {
				upsertProjects(preview.projects);
			}

			showToast(
				t("Добавлено в черновик проектов: {length}", {
					length: preview.projects.length,
				}),
			);
			setPreview(undefined);
			setSheetUrl("");
			onCommitted();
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
