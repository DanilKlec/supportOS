import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Bind, BindTranslation } from "@/entities/bind";
import { googleSheetsService } from "@/services/google-sheets.service";
import { sharedBindsService } from "@/services/shared-binds.service";
import { contentApi } from "@/services/shared-content.service";
import { t as tr } from "@/shared/i18n";
import { pluralRu } from "@/shared/lib/plural";
import { BindDiff } from "./BindDiff";
import { bindChange } from "./bind-diff";

interface ImportTranslation {
	language?: unknown;
	title?: unknown;
	content?: unknown;
}
interface ImportBind {
	id?: unknown;
	slug?: unknown;
	tags?: unknown;
	translations?: (ImportTranslation | null)[];
}
type ImportPayload = {
	knowledge?: { binds?: ImportBind[] };
	binds?: ImportBind[];
};
function isFilledTranslation(
	value: ImportTranslation,
): value is { language: string; title: string; content: string } {
	return (
		typeof value.language === "string" &&
		typeof value.title === "string" &&
		Boolean(value.title.trim()) &&
		typeof value.content === "string"
	);
}

export function CommonBindImport() {
	const client = useQueryClient();
	const [originals, setOriginals] = useState<Bind[]>([]);
	const [expanded, setExpanded] = useState<string | null>(null);
	const [url, setUrl] = useState(""),
		[rows, setRows] = useState<
			{
				id: string;
				slug: string;
				expected: string | null;
				translations: BindTranslation[];
				tags: string[];
			}[]
		>([]);
	const [busy, setBusy] = useState(false),
		[error, setError] = useState(""),
		[message, setMessage] = useState("");
	const preview = async (input: unknown) => {
		const value = input as ImportPayload | ImportBind[] | null;
		const source = Array.isArray(value)
			? value
			: (value?.knowledge?.binds ?? value?.binds);
		if (!Array.isArray(source) || !source.length || source.length > 1000)
			throw new Error(
				tr(
					"Нужен массив binds: от 1 до 1000 биндов. Поддерживается полный экспорт SupportOS.",
				),
			);
		const existing = await sharedBindsService.list();
		let skippedTranslations = 0;
		let skippedBinds = 0;
		const prepared = source.flatMap((r: ImportBind, i: number) => {
			if (!r || !Array.isArray(r.translations))
				throw new Error(
					tr("Бинд {value}: нужен массив переводов translations", {
						value: i + 1,
					}),
				);
			const translations = r.translations.filter(
				(t): t is ImportTranslation => {
					// An empty language slot may still contain a copied title.
					const absent =
						!t ||
						t.language == null ||
						(typeof t.language === "string" && !t.language.trim()) ||
						t.content == null ||
						(typeof t.content === "string" && !t.content.trim());
					if (absent) skippedTranslations++;
					return !absent;
				},
			);
			if (!translations.length) {
				skippedBinds++;
				return [];
			}
			if (!translations.every(isFilledTranslation))
				throw new Error(
					tr("Бинд {value}: заполните язык и название непустого перевода", {
						value: i + 1,
					}),
				);
			if (
				new Set(translations.map((t) => t.language.trim())).size !==
				translations.length
			)
				throw new Error(
					tr("Бинд {value}: повторяются языки", { value: i + 1 }),
				);
			const slug =
				typeof r.slug === "string" && r.slug.trim()
					? r.slug.trim()
					: translations[0].title.trim().toLowerCase();
			const matches = existing.filter((b) => b.id === r.id || b.slug === slug);
			if (matches.length > 1)
				throw new Error(
					tr("Неоднозначное совпадение: {slug}. Уточните slug в файле.", {
						slug,
					}),
				);
			const original = matches[0];
			return {
				id: original?.id ?? `shared-${crypto.randomUUID()}`,
				slug,
				expected: original?.updatedAt ?? null,
				translations: translations.map((t) => ({
					language: t.language.trim(),
					title: t.title.trim(),
					content: t.content.trim(),
					updatedAt: new Date().toISOString(),
				})),
				tags: Array.isArray(r.tags)
					? r.tags.filter((t: unknown) => typeof t === "string")
					: [],
			};
		});
		if (
			new Set(prepared.map((r) => r.slug)).size !== prepared.length ||
			new Set(prepared.map((r) => r.id)).size !== prepared.length
		)
			throw new Error(
				tr("В файле повторяются бинды или slug. Уберите дубликаты."),
			);
		setOriginals(existing);
		setRows(prepared);
		if (skippedTranslations || skippedBinds)
			setMessage(
				tr(
					"Пропущено пустых переводов: {skippedTranslations}; биндов без переводов: {skippedBinds}.",
					{ skippedTranslations, skippedBinds },
				),
			);
		if (!prepared.length)
			setMessage(
				tr(
					"Нет заполненных переводов для импорта. Все пустые бинды пропущены.",
				),
			);
	};
	const run = async (action: () => Promise<void>) => {
		setBusy(true);
		setError("");
		setMessage("");
		setRows([]);
		try {
			await action();
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setBusy(false);
		}
	};
	const publish = async () => {
		setBusy(true);
		setError("");
		try {
			await contentApi("binds", changedRows);
			setMessage(
				tr("Опубликовано биндов: {length}", { length: changedRows.length }),
			);
			setRows([]);
			await client.invalidateQueries({ queryKey: ["shared-binds"] });
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setBusy(false);
		}
	};
	const status = (row: (typeof rows)[number]) =>
		bindChange(
			originals.find((b) => b.id === row.id),
			row,
		);
	const changedRows = rows.filter((r) => status(r) !== "unchanged");
	return (
		<details className="mb-5 rounded-2xl border border-border bg-surface p-4">
			<summary className="cursor-pointer font-semibold">
				{tr("Загрузить базовые бинды для всей команды")}
			</summary>
			<p className="my-3 text-sm text-muted">
				{tr(
					"JSON из SupportOS или Google Sheets: название, RU, EN, DE, PT, EL. Совпадения по ID или slug обновят общие оригиналы. Личные версии сохраняются. Отсутствующие языки и пустые переводы пропускаются.",
				)}
			</p>
			<div className="ui-actions items-end flex flex-wrap gap-3">
				<label className="rounded-xl border border-border p-3 text-sm">
					{tr("JSON-файл")}
					<input
						aria-label={tr("JSON с общими биндами")}
						type="file"
						accept=".json,application/json"
						disabled={busy}
						className="ml-3 max-w-60"
						onChange={(e) => {
							const file = e.target.files?.[0];
							e.target.value = "";
							if (file)
								void run(async () => {
									if (file.size > 3000000)
										throw new Error(tr("Файл не должен превышать 3 МБ"));
									await preview(JSON.parse(await file.text()));
								});
						}}
					/>
				</label>
				<input
					aria-label={tr("Ссылка Google Sheets")}
					placeholder="https://docs.google.com/spreadsheets/…"
					value={url}
					disabled={busy}
					onChange={(e) => {
						setUrl(e.target.value);
						setRows([]);
					}}
					className="ui-input min-w-48 flex-1 border border-border bg-background"
				/>
				<button
					type="button"
					disabled={busy || !url.trim()}
					onClick={() =>
						void run(async () => {
							const sheet = await googleSheetsService.preview(url);
							const errors = [
								...sheet.errors,
								...sheet.rows.flatMap((r) => r.errors),
							];
							if (errors.length) throw new Error(errors.slice(0, 4).join("; "));
							await preview(sheet.rows);
						})
					}
					className="rounded-xl border border-border px-4 py-3 disabled:opacity-40"
				>
					{tr("Предпросмотр таблицы")}
				</button>
			</div>
			{busy && <output className="mt-3 text-muted">{tr("Обработка…")}</output>}
			{error && (
				<p role="alert" className="mt-3 text-red-400">
					{error}
				</p>
			)}
			{message && <output className="mt-3 text-emerald-400">{message}</output>}
			{!!rows.length && (
				<div className="mt-4">
					<p className="mb-2 text-sm">
						{tr("Новых:")} {rows.filter((r) => status(r) === "added").length}{" "}
						{tr("· Изменённых:")}{" "}
						{rows.filter((r) => status(r) === "changed").length}{" "}
						{tr("· Без изменений:")}{" "}
						{rows.filter((r) => status(r) === "unchanged").length}
					</p>
					<p className="mb-3 text-xs text-muted">
						{tr(
							"Отсутствующие в файле бинды не удаляются. В обновляемом бинде список переводов заменяется: удаляемые языки показаны в сравнении.",
						)}
					</p>
					<div className="max-h-64 overflow-auto rounded-xl border border-border">
						<table className="w-full text-left text-sm">
							<thead>
								<tr>
									<th className="p-3">{tr("Название")}</th>
									<th>{tr("Языки")}</th>
									<th>{tr("Действие")}</th>
								</tr>
							</thead>
							<tbody>
								{rows.map((r) => (
									<tr key={r.id} className="border-t border-border">
										<td className="p-3">
											<details
												onToggle={(e) => {
													if (e.currentTarget.open) setExpanded(r.id);
												}}
											>
												<summary className="cursor-pointer">
													{r.translations[0].title}
												</summary>
												{expanded === r.id &&
													(status(r) === "unchanged" ? (
														<p className="p-3 text-xs text-muted">
															{tr(
																"Содержимое совпадает. Повторная запись не нужна.",
															)}
														</p>
													) : (
														<BindDiff
															before={originals.find((b) => b.id === r.id)}
															after={r}
														/>
													))}
											</details>
										</td>
										<td>{r.translations.map((t) => t.language).join(", ")}</td>
										<td>
											{
												{
													added: tr("Добавить"),
													changed: tr("Обновить"),
													unchanged: tr("Без изменений"),
												}[status(r)]
											}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<button
						type="button"
						disabled={busy || !changedRows.length}
						onClick={() => void publish()}
						className="mt-3 rounded-xl bg-accent px-4 py-3 font-semibold text-accent-foreground disabled:opacity-40"
					>
						{tr("Опубликовать")}{" "}
						{pluralRu(
							changedRows.length,
							"изменение",
							"изменения",
							"изменений",
						)}
					</button>
				</div>
			)}
		</details>
	);
}
