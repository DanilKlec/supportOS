import { useQuery } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button, Field, Select, Textarea } from "@/components/ui";
import {
	type BonusCatalogRecord,
	getBonusTemplates,
} from "@/services/bonus-catalog.service";
import type { BonusToolsData } from "@/services/bonus-tools.service";
import { t } from "@/shared/i18n";
import { copyToClipboard } from "@/shared/lib/clipboard";
import { projectCurrencyTable } from "./BonusCurrencyHint";
import { BonusDialog } from "./BonusDialog";
import {
	kindOf,
	renderTemplate,
	templateFits,
	templateValues,
} from "./bonus-template";

export const kindLabel = () => ({
	casino: t("Казино"),
	vip: t("VIP"),
	nodep: t("Бездеп"),
	sport: t("Спорт"),
});

/** «Сформировать»: a ready message for the player from a template, sums in the player's currency. */
export function BonusGenerateDialog({
	bonus,
	currencyData,
	tableName,
	onClose,
}: {
	bonus: BonusCatalogRecord;
	currencyData?: BonusToolsData;
	tableName?: string;
	onClose: () => void;
}) {
	const templates = useQuery({
		queryKey: ["bonus-catalog", "templates"],
		queryFn: ({ signal }) => getBonusTemplates(signal),
		staleTime: 60_000,
	});
	const table = projectCurrencyTable(bonus.project, currencyData, tableName);
	const currencies = [
		"EUR",
		...(table?.currencies.filter((code) => code !== "EUR") ?? []),
	];
	const [currency, setCurrency] = useState("EUR");
	const [chosen, setChosen] = useState("");
	const [text, setText] = useState("");
	const [copied, setCopied] = useState(false);
	const list = useMemo(
		() =>
			(templates.data ?? [])
				.filter((template) => templateFits(bonus, template))
				.sort(
					(a, b) =>
						Number(Boolean(b.project)) - Number(Boolean(a.project)) ||
						a.position - b.position ||
						a.name.localeCompare(b.name),
				),
		[templates.data, bonus],
	);
	const template = list.find((item) => item.id === chosen) ?? list[0];
	const built = useMemo(
		() =>
			template
				? renderTemplate(template.body, templateValues(bonus, table, currency))
				: "",
		[template, bonus, table, currency],
	);
	useEffect(() => {
		setText(built);
		setCopied(false);
	}, [built]);
	const kind = kindOf(bonus);
	return (
		<BonusDialog
			title={t("Сформировать сообщение: {name}", { name: bonus.name })}
			onClose={onClose}
			footer={
				<>
					<Button variant="ghost" onClick={onClose}>
						{t("Закрыть")}
					</Button>
					<Button
						disabled={!text}
						onClick={async () => setCopied(await copyToClipboard(text))}
					>
						{copied ? (
							<Check size={14} aria-hidden="true" />
						) : (
							<Copy size={14} aria-hidden="true" />
						)}
						{copied ? t("Скопировано") : t("Копировать")}
					</Button>
				</>
			}
		>
			<div className="grid gap-3">
				<div className="flex flex-wrap items-end gap-3">
					<p className="mr-auto text-sm text-muted">
						{bonus.project} · {t("Раздел")}: {kindLabel()[kind]}
					</p>
					<Field label={t("Валюта")}>
						<Select
							value={currency}
							onChange={(event) => setCurrency(event.target.value)}
						>
							{currencies.map((code) => (
								<option key={code}>{code}</option>
							))}
						</Select>
					</Field>
				</div>
				{templates.isPending ? (
					<p className="text-sm text-muted">{t("Загружаю шаблоны…")}</p>
				) : templates.isError ? (
					<p role="alert" className="text-sm text-red-400">
						{templates.error.message}
					</p>
				) : list.length === 0 ? (
					<p className="rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted">
						{t(
							"Для этого вида бонуса шаблонов пока нет. Добавьте их во вкладке «Шаблоны».",
						)}
					</p>
				) : (
					<>
						<div
							className="flex flex-wrap gap-1.5"
							role="radiogroup"
							aria-label={t("Шаблон")}
						>
							{list.map((item) => (
								<Button
									key={item.id}
									size="small"
									variant={item.id === template?.id ? "secondary" : "ghost"}
									role="radio"
									aria-checked={item.id === template?.id}
									onClick={() => setChosen(item.id)}
								>
									{item.name}
								</Button>
							))}
						</div>
						<Field label={t("Текст для игрока")}>
							<Textarea
								rows={12}
								value={text}
								onChange={(event) => {
									setText(event.target.value);
									setCopied(false);
								}}
							/>
						</Field>
						<p className="text-xs text-muted">
							{t("Текст можно поправить перед копированием.")}
						</p>
					</>
				)}
			</div>
		</BonusDialog>
	);
}
