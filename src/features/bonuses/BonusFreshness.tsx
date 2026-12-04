import { useEffect, useState } from "react";
import { t } from "@/shared/i18n";
import { bonusStatus, type Freshness, localDate } from "./bonus-freshness";
export function BonusFreshness({
	bonus,
	canEdit = false,
	onChange,
}: {
	bonus: Freshness;
	canEdit?: boolean;
	onChange?: (patch: Freshness) => void;
}) {
	const [today, setToday] = useState(localDate());
	const [open, setOpen] = useState(false);
	const [until, setUntil] = useState(""),
		[due, setDue] = useState(""),
		[responsible, setResponsible] = useState("");
	useEffect(() => {
		const timer = setInterval(() => setToday(localDate()), 60000);
		return () => clearInterval(timer);
	}, []);
	const status = bonusStatus(bonus, today);
	return (
		<div className="my-3 text-xs">
			<span
				className={`inline-block rounded-lg border px-2 py-1 ${status.warning ? "border-amber-400/25 bg-amber-400/5 text-amber-400" : "border-border bg-surface-elevated text-muted"}`}
			>
				{status.label}
			</span>
			<div className="mt-2 space-y-1 text-muted">
				{bonus.validUntil && (
					<p>
						{t("Действует по")} {bonus.validUntil} {t("включительно")}
					</p>
				)}
				{bonus.reviewDue && (
					<p>
						{t("Проверить:")} {bonus.reviewDue}
					</p>
				)}
				{bonus.checkedAt && (
					<p>
						{t("Проверено:")} {bonus.checkedAt.slice(0, 10)}
					</p>
				)}
				{bonus.responsible && (
					<p>
						{t("Ответственный:")} {bonus.responsible}
					</p>
				)}
			</div>
			{canEdit && (
				<button
					type="button"
					onClick={() => {
						setUntil(bonus.validUntil ?? "");
						setDue(bonus.reviewDue ?? "");
						setResponsible(bonus.responsible ?? "");
						setOpen(!open);
					}}
					className="mt-2 underline underline-offset-4"
				>
					{t("Настроить актуальность")}
				</button>
			)}
			{open && canEdit && (
				<form
					className="mt-3 space-y-3 rounded-xl border border-border p-3"
					onSubmit={(e) => {
						e.preventDefault();
						onChange?.({ validUntil: until, reviewDue: due, responsible });
						setOpen(false);
					}}
				>
					<label className="ui-field ">
						{t("Действует по")}
						<input
							aria-label={t("Действует по")}
							type="date"
							value={until}
							onChange={(e) => setUntil(e.target.value)}
							className="ui-input mt-1 block w-full border border-border bg-background"
						/>
					</label>
					<label className="ui-field ">
						{t("Следующая проверка")}
						<input
							aria-label={t("Следующая проверка")}
							type="date"
							value={due}
							onChange={(e) => setDue(e.target.value)}
							className="ui-input mt-1 block w-full border border-border bg-background"
						/>
					</label>
					<label className="ui-field ">
						{t("Ответственный")}
						<input
							aria-label={t("Ответственный")}
							maxLength={120}
							value={responsible}
							onChange={(e) => setResponsible(e.target.value)}
							className="ui-input mt-1 block w-full border border-border bg-background"
						/>
					</label>
					<div className="ui-actions items-center flex flex-wrap gap-2">
						<button
							type="submit"
							className="rounded-lg border border-border p-2"
						>
							{t("Применить")}
						</button>
						<button
							type="button"
							onClick={() => {
								onChange?.({
									validUntil: until,
									reviewDue: due,
									responsible,
									checkedAt: new Date().toISOString(),
								});
								setOpen(false);
							}}
							className="rounded-lg bg-accent p-2 text-accent-foreground"
						>
							{t("Условия проверены")}
						</button>
					</div>
					<p className="text-muted">
						{t("После применения сохраните изменения справочника.")}
					</p>
				</form>
			)}
		</div>
	);
}
