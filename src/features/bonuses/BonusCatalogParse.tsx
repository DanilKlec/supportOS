import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Badge, Button, Field, Textarea } from "@/components/ui";
import {
	type BonusDraft,
	parseBonusText,
	saveBonus,
} from "@/services/bonus-catalog.service";
import { showActionToast } from "@/shared/errors/error-toasts";
import { t } from "@/shared/i18n";
import { BonusDialog } from "./BonusDialog";
import { displayPeriod } from "./bonus-catalog-format";

function summary(bonus: BonusDraft) {
	const f = bonus.fields;
	return [
		displayPeriod(bonus.date_start, bonus.date_end),
		f.bonus_pct && `${f.bonus_pct}%`,
		f.free_spins && `${f.free_spins} FS`,
		f.min_deposit && t("от {amount}", { amount: f.min_deposit }),
		f.wager_bonus && t("вейджер {value}", { value: f.wager_bonus }),
		bonus.segment,
	]
		.filter(Boolean)
		.join(" · ");
}

/** «Из текста»: the same parsing as #бонус in Slack; a person checks the result before it is stored. */
export function BonusCatalogParse({
	onClose,
	onSaved,
}: {
	onClose: () => void;
	onSaved: () => void;
}) {
	const [text, setText] = useState("");
	const [items, setItemsState] = useState<
		{ id: number; bonus: BonusDraft }[] | null
	>(null);
	const nextId = useRef(0);
	const setItems = (list: BonusDraft[] | null) =>
		setItemsState(
			list?.map((bonus) => ({ id: nextId.current++, bonus })) ?? null,
		);
	const [picked, setPicked] = useState<boolean[]>([]);
	const [warnings, setWarnings] = useState<string[]>([]);
	const [problems, setProblems] = useState<string[]>([]);

	const parse = useMutation({
		mutationFn: () => parseBonusText(text),
		meta: { actionFeedback: "error" },
		onMutate: () => {
			setItems(null);
			setProblems([]);
		},
		onSuccess: (result) => {
			setItems(result.bonuses);
			setPicked(result.bonuses.map(() => true));
			setWarnings(result.warnings);
		},
	});

	const add = useMutation({
		meta: { actionFeedback: false },
		mutationFn: async () => {
			const chosen = (items ?? [])
				.filter((_, i) => picked[i])
				.map((item) => item.bonus);
			const failed: { bonus: BonusDraft; error: string }[] = [];
			let added = 0;
			// One by one, so a duplicate does not stop the rest.
			for (const bonus of chosen) {
				try {
					await saveBonus(null, bonus);
					added++;
				} catch (error) {
					failed.push({ bonus, error: (error as Error).message });
				}
			}
			return { added, failed };
		},
		onSuccess: ({ added, failed }) => {
			if (added) onSaved();
			if (added)
				showActionToast(t("Добавлено бонусов: {count}", { count: added }));
			if (!failed.length) return onClose();
			setItems(failed.map((f) => f.bonus));
			setPicked(failed.map(() => true));
			setProblems(
				failed.map((f) => `${f.bonus.project} — ${f.bonus.name}: ${f.error}`),
			);
		},
	});

	const count = picked.filter(Boolean).length;
	const busy = parse.isPending || add.isPending;
	return (
		<BonusDialog
			title={t("Бонусы из текста")}
			onClose={onClose}
			footer={
				<>
					<Button variant="secondary" onClick={onClose}>
						{t("Отмена")}
					</Button>
					{items?.length ? (
						<Button
							variant="primary"
							disabled={busy || count === 0}
							onClick={() => add.mutate()}
						>
							{add.isPending
								? t("Добавляю…")
								: t("Добавить {count}", { count })}
						</Button>
					) : (
						<Button
							variant="primary"
							disabled={busy || !text.trim()}
							onClick={() => parse.mutate()}
						>
							{parse.isPending ? t("Разбираю…") : t("Разобрать")}
						</Button>
					)}
				</>
			}
		>
			<div className="grid gap-3 text-sm">
				<p className="text-muted">
					{t(
						"Вставьте то же, что отправляете боту в Slack: текст анонса или ссылку на Google-таблицу. Бот разберёт условия, а вы проверите их перед добавлением.",
					)}
				</p>
				<Field label={t("Текст анонса или ссылка на таблицу")}>
					<Textarea
						rows={8}
						value={text}
						disabled={busy}
						onChange={(event) => {
							setText(event.target.value);
							setItems(null);
						}}
					/>
				</Field>
				{parse.isPending && (
					<p className="text-muted">
						{t("Разбор занимает до минуты, для таблиц дольше.")}
					</p>
				)}
				{parse.error && (
					<p role="alert" className="bonus-parse-note" data-tone="danger">
						{parse.error.message}
					</p>
				)}
				{items && items.length === 0 && (
					<p className="bonus-parse-note">{t("Бонусы не найдены.")}</p>
				)}
				{items && items.length > 0 && (
					<div className="grid gap-2">
						<div className="flex items-center justify-between gap-3 text-xs text-muted">
							<span>
								{t("Найдено: {count}. Снимите отметки с лишнего.", {
									count: items.length,
								})}
							</span>
							<span className="flex gap-3">
								<button
									type="button"
									className="underline-offset-2 hover:underline"
									onClick={() => setPicked(items.map(() => true))}
								>
									{t("Все")}
								</button>
								<button
									type="button"
									className="underline-offset-2 hover:underline"
									onClick={() => setPicked(items.map(() => false))}
								>
									{t("Ни одного")}
								</button>
							</span>
						</div>
						<ul className="bonus-parse-list">
							{items.map(({ id, bonus }, i) => (
								<li key={id}>
									<label className="flex cursor-pointer items-start gap-3 px-3 py-2">
										<input
											type="checkbox"
											className="mt-1 size-4"
											checked={picked[i] ?? false}
											onChange={(event) =>
												setPicked((list) =>
													list.map((v, k) =>
														k === i ? event.target.checked : v,
													),
												)
											}
										/>
										<span className="min-w-0">
											<span className="flex flex-wrap items-center gap-2">
												<span className="font-semibold">{bonus.project}</span>
												<span>{bonus.name}</span>
												<Badge>{bonus.bonus_type}</Badge>
												{bonus.vip && <Badge>VIP</Badge>}
											</span>
											<span className="block text-xs text-muted">
												{summary(bonus)}
											</span>
											{bonus.fields.review_warning && (
												<span className="block text-xs" data-tone="warning">
													{t("Не хватает: {fields}", {
														fields: bonus.fields.review_warning,
													})}
												</span>
											)}
										</span>
									</label>
								</li>
							))}
						</ul>
					</div>
				)}
				{problems.length > 0 && (
					<div role="alert" className="bonus-parse-note" data-tone="danger">
						<p className="font-medium">{t("Не добавлены:")}</p>
						<ul className="list-disc pl-5">
							{problems.map((p) => (
								<li key={p}>{p}</li>
							))}
						</ul>
					</div>
				)}
				{items && warnings.length > 0 && (
					<div className="bonus-parse-note" data-tone="warning">
						<p className="font-medium">{t("Проверьте:")}</p>
						<ul className="list-disc pl-5">
							{warnings.map((w) => (
								<li key={w}>{w}</li>
							))}
						</ul>
					</div>
				)}
			</div>
		</BonusDialog>
	);
}
