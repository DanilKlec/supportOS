import { useMutation, useQuery } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import {
	type BonusCatalogRecord,
	type BonusDraft,
	getBonusProjects,
	saveBonus,
} from "@/services/bonus-catalog.service";
import { t } from "@/shared/i18n";
import { BonusDialog } from "./BonusDialog";
import {
	accrualOptions,
	bonusTypes,
	conditionFields,
	gridKeys,
} from "./bonus-catalog-fields";

export type BonusFormMode =
	| { kind: "create" }
	| { kind: "edit"; record: BonusCatalogRecord }
	| { kind: "duplicate"; record: BonusCatalogRecord };

function initialDraft(mode: BonusFormMode): BonusDraft {
	if (mode.kind === "create")
		return {
			project: "",
			name: "",
			bonus_type: "",
			segment: "",
			vip: false,
			date_start: null,
			date_end: null,
			fields: { accrual: "Автобонус" },
			details: {},
		};
	const r = mode.record;
	const { review_warning: _, ...fields } = r.fields;
	return {
		project: r.project,
		name: mode.kind === "duplicate" ? `${r.name} (${t("копия")})` : r.name,
		bonus_type: r.bonus_type,
		segment: r.segment,
		vip: Boolean(r.vip),
		date_start: r.date_start,
		date_end: r.date_end,
		// Saving from the form means someone has checked the conditions.
		fields,
		details: r.details ?? {},
	};
}

export function BonusCatalogForm({
	mode,
	types,
	onClose,
	onSaved,
}: {
	mode: BonusFormMode;
	types: string[];
	onClose: () => void;
	onSaved: (record: BonusCatalogRecord) => void;
}) {
	const [draft, setDraft] = useState<BonusDraft>(() => initialDraft(mode));
	const [error, setError] = useState("");
	const formId = useId();
	const labels = conditionFields();
	const projects = useQuery({
		queryKey: ["bonus-catalog", "projects"],
		queryFn: ({ signal }) => getBonusProjects(signal),
		staleTime: 5 * 60_000,
	});
	const save = useMutation({
		mutationFn: () =>
			saveBonus(mode.kind === "edit" ? mode.record.id : null, {
				...draft,
				date_start: draft.date_start || null,
				date_end: draft.date_end || null,
			}),
		meta: {
			actionFeedback: {
				success:
					mode.kind === "edit" ? t("Бонус сохранён") : t("Бонус добавлен"),
			},
		},
		onSuccess: ({ bonus }) => onSaved(bonus),
	});
	const set = <K extends keyof BonusDraft>(key: K, value: BonusDraft[K]) =>
		setDraft((current) => ({ ...current, [key]: value }));
	const setField = (key: string, value: string) =>
		setDraft((current) => ({
			...current,
			fields: { ...current.fields, [key]: value },
		}));
	const submit = (event: FormEvent) => {
		event.preventDefault();
		setError("");
		if (Boolean(draft.date_start) !== Boolean(draft.date_end))
			return setError(t("Укажите обе даты или оставьте обе пустыми."));
		if (draft.date_start && draft.date_end && draft.date_start > draft.date_end)
			return setError(t("Дата окончания раньше даты начала."));
		save.mutate();
	};
	const knownTypes = [...new Set([...bonusTypes, ...types])];
	const projectOptions = projects.data ?? [];
	const title =
		mode.kind === "edit"
			? t("Изменить бонус")
			: mode.kind === "duplicate"
				? t("Дублировать бонус")
				: t("Новый бонус");
	return (
		<BonusDialog
			title={title}
			onClose={onClose}
			footer={
				<>
					<Button type="button" variant="secondary" onClick={onClose}>
						{t("Отмена")}
					</Button>
					<Button
						type="submit"
						form={formId}
						variant="primary"
						disabled={save.isPending}
					>
						{mode.kind === "edit" ? t("Сохранить бонус") : t("Добавить бонус")}
					</Button>
				</>
			}
		>
			<form id={formId} onSubmit={submit} className="grid gap-4">
				<div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
					<Field label={t("Проект")}>
						<Select
							required
							value={draft.project}
							onChange={(event) => set("project", event.target.value)}
						>
							<option value="">{t("Выберите проект")}</option>
							{draft.project &&
								!projectOptions.some((p) => p.code === draft.project) && (
									<option value={draft.project}>{draft.project}</option>
								)}
							{projectOptions.map((p) => (
								<option key={p.code} value={p.code}>
									{p.name ? `${p.code} · ${p.name}` : p.code}
								</option>
							))}
						</Select>
					</Field>
					<Field label={t("Название")}>
						<Input
							required
							maxLength={180}
							value={draft.name}
							onChange={(event) => set("name", event.target.value)}
						/>
					</Field>
				</div>
				<div className="grid gap-3 sm:grid-cols-2">
					<Field label={t("Тип бонуса")}>
						<Input
							list={`${formId}-types`}
							maxLength={80}
							value={draft.bonus_type}
							onChange={(event) => set("bonus_type", event.target.value)}
						/>
					</Field>
					<datalist id={`${formId}-types`}>
						{knownTypes.map((type) => (
							<option key={type} value={type} />
						))}
					</datalist>
					<Field label={t("Сегмент")}>
						<Input
							maxLength={180}
							value={draft.segment}
							onChange={(event) => set("segment", event.target.value)}
						/>
					</Field>
				</div>
				<div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
					<Field label={t("Начало")}>
						<Input
							type="date"
							value={draft.date_start ?? ""}
							onChange={(event) =>
								set("date_start", event.target.value || null)
							}
						/>
					</Field>
					<Field label={t("Окончание")}>
						<Input
							type="date"
							value={draft.date_end ?? ""}
							onChange={(event) => set("date_end", event.target.value || null)}
						/>
					</Field>
					<label className="flex h-10 items-center gap-2 text-sm">
						<input
							type="checkbox"
							checked={draft.vip}
							onChange={(event) => set("vip", event.target.checked)}
						/>
						VIP
					</label>
				</div>
				<fieldset className="grid gap-3 sm:grid-cols-3">
					<legend className="mb-2 text-xs font-medium text-muted">
						{t("Условия")}
					</legend>
					{gridKeys.map((key) => (
						<Field key={key} label={labels[key]}>
							<Input
								maxLength={2000}
								list={key === "accrual" ? `${formId}-accrual` : undefined}
								value={draft.fields[key] ?? ""}
								onChange={(event) => setField(key, event.target.value)}
							/>
						</Field>
					))}
					<datalist id={`${formId}-accrual`}>
						{accrualOptions.map((value) => (
							<option key={value} value={value} />
						))}
					</datalist>
				</fieldset>
				<Field label={labels.extra}>
					<Textarea
						rows={2}
						maxLength={2000}
						value={draft.fields.extra ?? ""}
						onChange={(event) => setField("extra", event.target.value)}
					/>
				</Field>
				<Field label={labels.notes}>
					<Textarea
						rows={3}
						maxLength={2000}
						value={draft.fields.notes ?? ""}
						onChange={(event) => setField("notes", event.target.value)}
					/>
				</Field>
				{error && (
					<p role="alert" className="text-sm text-red-400">
						{error}
					</p>
				)}
			</form>
		</BonusDialog>
	);
}
