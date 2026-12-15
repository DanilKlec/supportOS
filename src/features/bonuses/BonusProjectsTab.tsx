import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderKanban, Pencil, Plus } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import {
	Badge,
	Button,
	EmptyState,
	ErrorState,
	Field,
	IconButton,
	Input,
	LoadingState,
	Select,
} from "@/components/ui";
import { BONUS_PROJECT_ALIASES } from "@/entities/bonus/project-aliases";
import {
	type BonusCatalogProject,
	getBonusProjectCounts,
	saveBonusProject,
} from "@/services/bonus-catalog.service";
import type { BonusToolsData } from "@/services/bonus-tools.service";
import { t } from "@/shared/i18n";
import { projectCurrencyTable } from "./BonusCurrencyHint";
import { BonusDialog } from "./BonusDialog";

const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Full names and B2C/B2B group of a project code, from the aliases and the calculator's rules. */
export function projectInfo(code: string, data?: BonusToolsData) {
	const names: string[] = BONUS_PROJECT_ALIASES[code] ?? [];
	const groups = new Set(
		names.flatMap((name) =>
			(data?.rules ?? [])
				.filter((rule) => key(rule.site) === key(name))
				.map((rule) => rule.group.toUpperCase()),
		),
	);
	return { names, group: groups.size === 1 ? [...groups][0] : "" };
}

/** Projects of the catalogue: code, names, group, currency table and running bonuses. */
export function BonusProjectsTab({
	currencyData,
	canWrite,
	onOpen,
}: {
	currencyData?: BonusToolsData;
	canWrite: boolean;
	onOpen: (code: string) => void;
}) {
	const client = useQueryClient();
	const query = useQuery({
		queryKey: ["bonus-catalog", "project-counts"],
		queryFn: ({ signal }) => getBonusProjectCounts(signal),
		staleTime: 60_000,
	});
	const [search, setSearch] = useState("");
	const [group, setGroup] = useState("");
	const [showArchived, setShowArchived] = useState(false);
	const [editing, setEditing] = useState<BonusCatalogProject | null>(null);
	const rows = useMemo(() => {
		const needle = search.trim().toLowerCase();
		return (query.data ?? [])
			.map((project) => {
				const info = projectInfo(project.code, currencyData);
				const names = project.name ? [project.name] : info.names;
				return {
					...project,
					names,
					group: project.group || info.group,
					table:
						projectCurrencyTable(
							project.code,
							currencyData,
							project.currency_table,
						)?.name ?? "",
				};
			})
			.filter(
				(row) =>
					(showArchived || !row.archived) &&
					(!group || row.group === group) &&
					(!needle ||
						`${row.code} ${row.names.join(" ")}`
							.toLowerCase()
							.includes(needle)),
			)
			.sort((a, b) => b.active - a.active || a.code.localeCompare(b.code));
	}, [query.data, currencyData, search, group, showArchived]);

	if (query.isPending) return <LoadingState message={t("Загружаю проекты…")} />;
	if (query.isError)
		return (
			<ErrorState
				title={query.error.message}
				onRetry={() => void query.refetch()}
			/>
		);
	return (
		<div className="grid gap-4">
			<div className="flex flex-wrap gap-2">
				<Input
					className="min-w-56 flex-1"
					aria-label={t("Поиск проекта")}
					placeholder={t("Код или название…")}
					value={search}
					onChange={(event) => setSearch(event.target.value)}
				/>
				<Select
					className="w-auto"
					aria-label={t("Группа")}
					value={group}
					onChange={(event) => setGroup(event.target.value)}
				>
					<option value="">{t("Все группы")}</option>
					<option value="B2C">B2C</option>
					<option value="B2B">B2B</option>
				</Select>
				<label className="flex items-center gap-2 text-sm text-muted">
					<input
						type="checkbox"
						checked={showArchived}
						onChange={(event) => setShowArchived(event.target.checked)}
					/>
					{t("Показать архивные")}
				</label>
				{canWrite && (
					<Button
						onClick={() =>
							setEditing({
								code: "",
								name: "",
								group: "B2C",
								currency_table: "",
							})
						}
					>
						<Plus size={16} aria-hidden="true" />
						{t("Добавить проект")}
					</Button>
				)}
			</div>
			{rows.length === 0 ? (
				<EmptyState
					icon={<FolderKanban size={20} aria-hidden="true" />}
					title={t("Проекты не найдены")}
				/>
			) : (
				<ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-3">
					{rows.map((row) => (
						<li key={row.code} className="relative">
							{canWrite && (
								<IconButton
									className="absolute right-2 bottom-2"
									label={t("Изменить проект {code}", { code: row.code })}
									onClick={() =>
										setEditing({
											code: row.code,
											name: row.name || row.names[0] || "",
											group: row.group as BonusCatalogProject["group"],
											currency_table: row.currency_table || row.table,
											archived: row.archived,
										})
									}
								>
									<Pencil size={14} aria-hidden="true" />
								</IconButton>
							)}
							<button
								type="button"
								onClick={() => onOpen(row.code)}
								className="grid h-full w-full gap-1 rounded-xl border border-border bg-surface-elevated p-4 text-left transition-colors hover:border-accent focus-visible:outline-2 focus-visible:outline-accent"
							>
								<span className="flex items-center justify-between gap-2">
									<span className="text-xs font-semibold text-muted">
										{row.code}
									</span>
									<span className="flex gap-1">
										{row.archived && (
											<Badge className="py-0">{t("Архив")}</Badge>
										)}
										{row.group && <Badge className="py-0">{row.group}</Badge>}
									</span>
								</span>
								<span className="font-semibold text-foreground">
									{row.names.join(", ") || row.code}
								</span>
								<span className="text-xs text-muted">
									{row.table || t("Таблица валют не найдена")}
								</span>
								<span
									className={
										row.active ? "text-xs text-success" : "text-xs text-muted"
									}
								>
									{row.active
										? t("Действующих бонусов: {count}", { count: row.active })
										: t("Нет действующих бонусов")}
								</span>
							</button>
						</li>
					))}
				</ul>
			)}
			{editing && (
				<ProjectForm
					project={editing}
					tables={(currencyData?.currencyTables ?? []).map(
						(table) => table.name,
					)}
					onClose={() => setEditing(null)}
					onSaved={() => {
						setEditing(null);
						void client.invalidateQueries({ queryKey: ["bonus-catalog"] });
					}}
				/>
			)}
		</div>
	);
}

/** A project card: the code is fixed once saved; the group is only B2C or B2B. */
function ProjectForm({
	project,
	tables,
	onClose,
	onSaved,
}: {
	project: BonusCatalogProject;
	tables: string[];
	onClose: () => void;
	onSaved: () => void;
}) {
	const isNew = !project.code;
	const [draft, setDraft] = useState<BonusCatalogProject>({
		...project,
		group: project.group || "B2C",
		currency_table: project.currency_table ?? "",
		archived: project.archived ?? false,
	});
	const save = useMutation({
		mutationFn: () => saveBonusProject(draft),
		meta: { actionFeedback: { success: t("Проект сохранён") } },
		onSuccess: onSaved,
	});
	const options = [...new Set([...tables, draft.currency_table ?? ""])].filter(
		Boolean,
	);
	return (
		<BonusDialog
			title={
				isNew ? t("Новый проект") : t("Проект {code}", { code: project.code })
			}
			onClose={onClose}
			footer={
				<>
					<Button variant="ghost" onClick={onClose}>
						{t("Отмена")}
					</Button>
					<Button
						type="submit"
						form="bonus-project-form"
						disabled={
							save.isPending || !draft.code.trim() || !draft.name.trim()
						}
					>
						{save.isPending ? t("Сохраняю…") : t("Сохранить проект")}
					</Button>
				</>
			}
		>
			<form
				id="bonus-project-form"
				className="grid gap-3 sm:grid-cols-2"
				onSubmit={(event: FormEvent) => {
					event.preventDefault();
					save.mutate();
				}}
			>
				<Field label={t("Код")}>
					<Input
						value={draft.code}
						readOnly={!isNew}
						maxLength={30}
						onChange={(event) =>
							setDraft({ ...draft, code: event.target.value.toUpperCase() })
						}
					/>
				</Field>
				<Field label={t("Название")}>
					<Input
						value={draft.name}
						maxLength={120}
						onChange={(event) =>
							setDraft({ ...draft, name: event.target.value })
						}
					/>
				</Field>
				<Field label={t("Группа")}>
					<Select
						value={draft.group}
						onChange={(event) =>
							setDraft({ ...draft, group: event.target.value as "B2C" | "B2B" })
						}
					>
						<option value="B2C">B2C</option>
						<option value="B2B">B2B</option>
					</Select>
				</Field>
				<Field label={t("Таблица валют")}>
					<Select
						value={draft.currency_table}
						onChange={(event) =>
							setDraft({ ...draft, currency_table: event.target.value })
						}
					>
						<option value="">{t("Не выбрана")}</option>
						{options.map((name) => (
							<option key={name} value={name}>
								{name}
							</option>
						))}
					</Select>
				</Field>
				<label className="flex items-center gap-2 text-sm sm:col-span-2">
					<input
						type="checkbox"
						checked={draft.archived}
						onChange={(event) =>
							setDraft({ ...draft, archived: event.target.checked })
						}
					/>
					{t(
						"В архиве: код остаётся для старых бонусов, но в списках проекта нет",
					)}
				</label>
				{save.isError && (
					<p role="alert" className="text-sm text-red-400 sm:col-span-2">
						{save.error.message}
					</p>
				)}
			</form>
		</BonusDialog>
	);
}
