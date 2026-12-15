import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Pencil, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
	Button,
	confirmAction,
	EmptyState,
	ErrorState,
	Field,
	Input,
	LoadingState,
	Select,
	Textarea,
} from "@/components/ui";
import {
	type BonusTemplate,
	deleteBonusTemplate,
	getBonusProjects,
	getBonusTemplates,
	saveBonusTemplate,
	type TemplateKind,
} from "@/services/bonus-catalog.service";
import { t } from "@/shared/i18n";
import { BonusDialog } from "./BonusDialog";
import { kindLabel } from "./BonusGenerateDialog";
import { placeholders, templateKinds } from "./bonus-template";

type Draft = Omit<BonusTemplate, "id"> & { id: string | null };

function TemplateForm({
	draft: initial,
	onClose,
	onSaved,
}: {
	draft: Draft;
	onClose: () => void;
	onSaved: () => void;
}) {
	const [draft, setDraft] = useState(initial);
	const projects = useQuery({
		queryKey: ["bonus-catalog", "projects"],
		queryFn: ({ signal }) => getBonusProjects(signal),
		staleTime: 60_000,
	});
	const save = useMutation({
		mutationFn: () =>
			saveBonusTemplate(draft.id, {
				kind: draft.kind,
				name: draft.name,
				body: draft.body,
				project: draft.project || null,
				position: draft.position,
			}),
		meta: { actionFeedback: { success: t("Шаблон сохранён") } },
		onSuccess: onSaved,
	});
	const submit = (event: FormEvent) => {
		event.preventDefault();
		save.mutate();
	};
	const set = <K extends keyof Draft>(field: K, value: Draft[K]) =>
		setDraft((current) => ({ ...current, [field]: value }));
	return (
		<BonusDialog
			title={draft.id ? t("Изменить шаблон") : t("Новый шаблон")}
			onClose={onClose}
			footer={
				<>
					<Button variant="ghost" onClick={onClose}>
						{t("Отмена")}
					</Button>
					<Button
						type="submit"
						form="bonus-template-form"
						disabled={
							save.isPending || !draft.name.trim() || !draft.body.trim()
						}
					>
						{save.isPending ? t("Сохраняю…") : t("Сохранить шаблон")}
					</Button>
				</>
			}
		>
			<form id="bonus-template-form" className="grid gap-3" onSubmit={submit}>
				<div className="grid gap-3 sm:grid-cols-3">
					<Field label={t("Раздел")}>
						<Select
							value={draft.kind}
							onChange={(event) =>
								set("kind", event.target.value as TemplateKind)
							}
						>
							{templateKinds.map((kind) => (
								<option key={kind} value={kind}>
									{kindLabel()[kind]}
								</option>
							))}
						</Select>
					</Field>
					<Field label={t("Название шаблона")}>
						<Input
							value={draft.name}
							maxLength={120}
							onChange={(event) => set("name", event.target.value)}
						/>
					</Field>
					<Field label={t("Проект")}>
						<Select
							value={draft.project ?? ""}
							onChange={(event) => set("project", event.target.value || null)}
						>
							<option value="">{t("Все проекты")}</option>
							{(projects.data ?? []).map((project) => (
								<option key={project.code} value={project.code}>
									{project.name
										? `${project.code} · ${project.name}`
										: project.code}
								</option>
							))}
						</Select>
					</Field>
				</div>
				<Field label={t("Текст")}>
					<Textarea
						rows={12}
						maxLength={8000}
						value={draft.body}
						onChange={(event) => set("body", event.target.value)}
					/>
				</Field>
				<details className="text-xs text-muted">
					<summary className="cursor-pointer">{t("Подстановки")}</summary>
					<ul className="mt-2 grid gap-1">
						{placeholders.map(({ key, help }) => (
							<li key={key}>
								<code className="text-foreground">{`{${key}}`}</code> —{" "}
								{t(help)}
							</li>
						))}
					</ul>
					<p className="mt-2">
						{t(
							"Кусок в [квадратных скобках] пропадает, если подстановка в нём пустая. Строка с пустой подстановкой без скобок убирается целиком.",
						)}
					</p>
				</details>
				{save.isError && (
					<p role="alert" className="text-sm text-red-400">
						{save.error.message}
					</p>
				)}
			</form>
		</BonusDialog>
	);
}

/** Message templates for «Сформировать», grouped by section; editors can change them. */
export function BonusTemplatesTab({ canWrite }: { canWrite: boolean }) {
	const client = useQueryClient();
	const query = useQuery({
		queryKey: ["bonus-catalog", "templates"],
		queryFn: ({ signal }) => getBonusTemplates(signal),
		staleTime: 60_000,
	});
	const [editing, setEditing] = useState<Draft | null>(null);
	const refresh = () =>
		void client.invalidateQueries({ queryKey: ["bonus-catalog", "templates"] });
	const remove = useMutation({
		mutationFn: (id: string) => deleteBonusTemplate(id),
		meta: { actionFeedback: { success: t("Шаблон удалён") } },
		onSuccess: refresh,
	});
	if (query.isPending) return <LoadingState message={t("Загружаю шаблоны…")} />;
	if (query.isError)
		return (
			<ErrorState
				title={query.error.message}
				onRetry={() => void query.refetch()}
			/>
		);
	const labels = kindLabel();
	return (
		<div className="grid gap-4">
			<div className="flex flex-wrap items-center gap-3">
				<p className="mr-auto text-sm text-muted">
					{t(
						"По этим шаблонам кнопка «Сформировать» у бонуса собирает готовый текст для игрока.",
					)}
				</p>
				{canWrite && (
					<Button
						onClick={() =>
							setEditing({
								id: null,
								kind: "casino",
								name: "",
								body: "",
								project: null,
								position: query.data.length,
							})
						}
					>
						<Plus size={16} aria-hidden="true" />
						{t("Добавить шаблон")}
					</Button>
				)}
			</div>
			{query.data.length === 0 ? (
				<EmptyState
					icon={<FileText size={20} aria-hidden="true" />}
					title={t("Шаблонов пока нет")}
				/>
			) : (
				templateKinds.map((kind) => {
					const items = query.data.filter((item) => item.kind === kind);
					if (!items.length) return null;
					return (
						<section key={kind} className="grid gap-2">
							<h2 className="text-sm font-semibold text-foreground">
								{labels[kind]}
							</h2>
							<ul className="grid gap-2">
								{items.map((item) => (
									<li
										key={item.id}
										className="rounded-xl border border-border bg-surface-elevated"
									>
										<details>
											<summary className="flex cursor-pointer flex-wrap items-center gap-2 px-4 py-3 text-sm">
												<span className="mr-auto font-medium text-foreground">
													{item.name}
												</span>
												<span className="text-xs text-muted">
													{item.project ?? t("Все проекты")}
												</span>
											</summary>
											<div className="grid gap-3 border-t border-border px-4 py-3">
												<p className="whitespace-pre-wrap break-words text-sm text-foreground">
													{item.body}
												</p>
												{canWrite && (
													<div className="flex flex-wrap justify-end gap-2">
														<Button
															size="small"
															variant="secondary"
															onClick={() => setEditing({ ...item })}
														>
															<Pencil size={14} aria-hidden="true" />
															{t("Изменить")}
														</Button>
														<Button
															size="small"
															variant="danger-quiet"
															disabled={remove.isPending}
															onClick={async () => {
																if (
																	await confirmAction({
																		title: t("Удалить шаблон «{name}»?", {
																			name: item.name,
																		}),
																		description: t("Вернуть его будет нельзя."),
																		confirmLabel: t("Удалить шаблон"),
																		danger: true,
																	})
																)
																	remove.mutate(item.id);
															}}
														>
															<Trash2 size={14} aria-hidden="true" />
															{t("Удалить")}
														</Button>
													</div>
												)}
											</div>
										</details>
									</li>
								))}
							</ul>
						</section>
					);
				})
			)}
			{editing && (
				<TemplateForm
					draft={editing}
					onClose={() => setEditing(null)}
					onSaved={() => {
						setEditing(null);
						refresh();
					}}
				/>
			)}
		</div>
	);
}
