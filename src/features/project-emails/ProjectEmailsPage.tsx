import { ChevronRight, Copy, Mail, Pencil, Plus, Upload } from "lucide-react";
import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import { useSharedPublication } from "@/components/SharedPublication";
import type {
	ProjectEmailAddress,
	ProjectEmailRecord,
} from "@/entities/project-email";
import {
	type MaterialNode,
	MaterialWorkbench,
	useMaterialNavigation,
} from "@/features/qc/MaterialWorkbench";
import { useToast } from "@/shared/hooks/useToast";
import { useViewState } from "@/shared/hooks/useViewState";
import { localeTag, t } from "@/shared/i18n";
import { copyToClipboard } from "@/shared/lib/clipboard";
import { pluralRu } from "@/shared/lib/plural";
import { useProjectEmailStore } from "@/store/project-email.store";
import {
	emailAddresses,
	normalizeProjectEmail,
	projectEmailText,
} from "../../../shared/project-emails.js";
import {
	createId,
	EMPTY_DRAFT,
	type EmailDraft,
	filterEmailRecords,
	isEmail,
	toRecord,
} from "./email-draft";
import { DeleteConfirmDialog, EmptyState } from "./ProjectEmailDetails";
import { ProjectEmailEditor } from "./ProjectEmailEditor";
import { ProjectEmailImportPanel } from "./ProjectEmailImportPanel";
import { ProjectEmailList } from "./ProjectEmailList";
import { ProjectEmailRecordView } from "./ProjectEmailRecordView";
import { useProjectEmailImport } from "./useProjectEmailImport";

type WorkPanel = "closed" | "editor" | "import";

export function ProjectEmailsPage({
	management = false,
	headerAction,
}: {
	management?: boolean;
	headerAction?: ReactNode;
} = {}) {
	const { showToast } = useToast();
	const records = useProjectEmailStore((state) => state.records);
	const upsertRecords = useProjectEmailStore((state) => state.upsertRecords);
	const replaceRecords = useProjectEmailStore((state) => state.replaceRecords);
	const removeRecord = useProjectEmailStore((state) => state.removeRecord);
	const publication = useSharedPublication(
		"emails",
		records,
		replaceRecords,
		management,
	);
	const canEdit = publication.canEdit;
	const [query, setQuery] = useViewState(`emails:${management}`, "query", "");
	const [draft, setDraft] = useState<EmailDraft>(EMPTY_DRAFT);
	const [editingId, setEditingId] = useState<string>();
	const [selectedId, setSelectedId] = useViewState<string | undefined>(
		`emails:${management}`,
		"selected",
		undefined,
	);
	const [deleteId, setDeleteId] = useState<string>();
	const [workPanel, setWorkPanel] = useState<WorkPanel>("closed");
	const [formError, setFormError] = useState("");
	const importer = useProjectEmailImport({
		canEdit,
		records,
		replaceRecords,
		upsertRecords,
		onCommitted: (firstId) => {
			setSelectedId(firstId);
			setWorkPanel("closed");
		},
	});
	const {
		sheetUrl,
		setSheetUrl,
		mode,
		setMode,
		preview,
		importing,
		committing,
		loadPreview,
		commitPreview,
	} = importer;
	const [selectedAddressId, setSelectedAddressId] = useState<string>();
	const [draftBase, setDraftBase] = useState(JSON.stringify(EMPTY_DRAFT));
	const navigation = useMaterialNavigation(
		management && workPanel === "editor" && JSON.stringify(draft) !== draftBase,
	);
	const [deleteAddress, setDeleteAddress] = useState<{
		record: ProjectEmailRecord;
		address: ProjectEmailAddress;
	} | null>(null);

	const filteredRecords = useMemo(
		() => filterEmailRecords(records, query),
		[query, records],
	);

	const selectedRecord =
		filteredRecords.find((record) => record.id === selectedId) ??
		filteredRecords[0];
	const deleteTarget = records.find((record) => record.id === deleteId);

	const resetForm = () => {
		setDraft(EMPTY_DRAFT);
		setDraftBase(JSON.stringify(EMPTY_DRAFT));
		setEditingId(undefined);
		setFormError("");
	};

	const closePanel = () => {
		resetForm();
		setWorkPanel("closed");
	};

	const openCreate = () => {
		if (!canEdit) return;
		resetForm();
		setWorkPanel("editor");
	};

	const submit = (event: FormEvent) => {
		event.preventDefault();
		if (!canEdit) return;
		setFormError("");

		const existing = editingId
			? records.find((record) => record.id === editingId)
			: undefined;
		const projectName = draft.projectName.trim();

		if (!projectName) {
			setFormError(t("Укажите название проекта"));
			return;
		}

		for (const row of draft.addresses) {
			if (!row.type.trim() || !row.email.trim() || !isEmail(row.email)) {
				setFormError(t("Проверьте формат почты"));
				return;
			}
		}

		if (draft.addresses.length === 0) {
			setFormError(t("Укажите хотя бы одну почту"));
			return;
		}

		const nextRecord = normalizeProjectEmail(toRecord(draft, existing));

		upsertRecords([nextRecord]);
		setSelectedId(nextRecord.id);
		setSelectedAddressId(undefined);
		if (management) setQuery("");
		showToast(
			editingId
				? t("Изменения применены. Сохраните справочник для публикации.")
				: t("Проект добавлен в черновик справочника"),
		);
		closePanel();
	};

	const editRecord = (record: ProjectEmailRecord) => {
		if (!canEdit) return;
		setSelectedId(record.id);
		setEditingId(record.id);
		const nextDraft = {
			projectName: record.projectName,
			addresses: emailAddresses(record).map((row) => ({ ...row })),
		};
		setDraft(nextDraft);
		setDraftBase(JSON.stringify(nextDraft));
		setFormError("");
		setWorkPanel("editor");
	};

	const copyText = async (text: string, successMessage: string) => {
		if (!text.trim()) return;

		const copied = await copyToClipboard(text);
		showToast(copied ? successMessage : t("Не удалось скопировать"), { variant: copied ? "success" : "error" });
	};

	const confirmDelete = () => {
		if (!canEdit) return;
		if (!deleteTarget) return;

		removeRecord(deleteTarget.id);
		if (selectedId === deleteTarget.id) {
			setSelectedId(undefined);
		}
		setDeleteId(undefined);
		showToast(t("Проект удалён из черновика справочника"));
	};

	if (!publication.ready) return publication.banner;
	if (management) {
		const nodes: MaterialNode[] = filteredRecords.map((record) => ({
			id: JSON.stringify([record.id, null]),
			label: record.projectName,
			children: emailAddresses(record).map((address) => ({
				id: JSON.stringify([record.id, address.id]),
				label: address.type,
				detail: address.email,
				icon: Mail,
				actions: canEdit
					? [
							{
								label: t("Редактировать адрес"),
								onClick: () => navigation.guard(() => editRecord(record)),
							},
							{
								label:
									emailAddresses(record).length === 1
										? t("Удалить проект")
										: t("Удалить адрес"),
								danger: true,
								onClick: () =>
									navigation.guard(() =>
										emailAddresses(record).length === 1
											? setDeleteId(record.id)
											: setDeleteAddress({ record, address }),
									),
							},
						]
					: [],
			})),
			actions: canEdit
				? [
						{
							label: t("Редактировать проект"),
							onClick: () => navigation.guard(() => editRecord(record)),
						},
						{
							label: t("Добавить адрес"),
							onClick: () =>
								navigation.guard(() => {
									editRecord(record);
									setDraft({
										projectName: record.projectName,
										addresses: [
											...emailAddresses(record),
											{
												id: createId("email"),
												type: "",
												email: "",
												order: emailAddresses(record).length,
											},
										],
									});
								}),
						},
						{
							label: t("Удалить проект"),
							danger: true,
							onClick: () => navigation.guard(() => setDeleteId(record.id)),
						},
					]
				: [],
		}));
		const currentAddresses = selectedRecord
			? emailAddresses(selectedRecord)
			: [];
		const address = currentAddresses.find(
			(row) => row.id === selectedAddressId,
		);
		const selectProject = () =>
			navigation.guard(() => {
				closePanel();
				setSelectedAddressId(undefined);
			});
		return (
			<MaterialWorkbench
				title={t("Почты проектов")}
				icon={Mail}
				summary={`${pluralRu(records.length, "проект", "проекта", "проектов")} · ${pluralRu(
					records.reduce((sum, r) => sum + emailAddresses(r).length, 0),
					"адрес",
					"адреса",
					"адресов",
				)}`}
				nodes={nodes}
				selected={JSON.stringify([
					selectedRecord?.id,
					selectedAddressId ?? null,
				])}
				onSelect={(node) =>
					navigation.guard(() => {
						const [id, addressId] = JSON.parse(node.id);
						closePanel();
						setSelectedId(id);
						setSelectedAddressId(addressId ?? undefined);
					})
				}
				query={query}
				onSearch={(value) =>
					navigation.guard(() => {
						closePanel();
						setSelectedAddressId(undefined);
						setQuery(value);
					})
				}
				searchPlaceholder={t("Поиск проекта или почты…")}
				actions={
					<>
						<button
							type="button"
							className="ui-button ui-button--secondary border border-border"
							disabled={!canEdit}
							onClick={() =>
								navigation.guard(() => {
									resetForm();
									setWorkPanel(workPanel === "import" ? "closed" : "import");
								})
							}
						>
							<Upload size={15} />
							{t("Импорт")}
						</button>
						<button
							type="button"
							className="ui-button ui-button--primary"
							disabled={!canEdit}
							onClick={() => navigation.guard(openCreate)}
						>
							<Plus size={15} />
							{t("Добавить проект")}
						</button>
					</>
				}
				banner={publication.banner}
				breadcrumb={
					<>
						<span>{t("Общая база")}</span>
						<ChevronRight size={12} />
						<span>{t("Почты")}</span>
						{selectedRecord && (
							<>
								<ChevronRight size={12} />
								<button type="button" onClick={selectProject}>
									{selectedRecord.projectName}
								</button>
							</>
						)}
						{address && (
							<>
								<ChevronRight size={12} />
								<span>{address.type}</span>
							</>
						)}
					</>
				}
			>
				{workPanel === "editor" && canEdit ? (
					<ProjectEmailEditor
						draft={draft}
						editing={Boolean(editingId)}
						error={formError}
						onCancel={() => navigation.guard(closePanel)}
						onChange={setDraft}
						onSubmit={submit}
					/>
				) : workPanel === "import" && canEdit ? (
					<ProjectEmailImportPanel
						committing={committing}
						importing={importing}
						mode={mode}
						preview={preview}
						sheetUrl={sheetUrl}
						onCancel={() => setWorkPanel("closed")}
						onCommit={commitPreview}
						onLoadPreview={loadPreview}
						onModeChange={setMode}
						onSheetUrlChange={setSheetUrl}
					/>
				) : selectedRecord ? (
					<>
						<div className="qc-material-heading">
							<div>
								<div className="qc-material-eyebrow">
									{address ? t("Адрес проекта") : t("Почты проекта")}
								</div>
								<h2>{address?.type ?? selectedRecord.projectName}</h2>
								<p>
									{pluralRu(
										currentAddresses.length,
										"адрес",
										"адреса",
										"адресов",
									)}{" "}
									{t("· Обновлено")}{" "}
									{new Date(selectedRecord.updatedAt).toLocaleDateString(
										localeTag(),
									)}
								</p>
							</div>
							<div className="ui-actions flex gap-2">
								<button
									type="button"
									className="ui-button ui-button--secondary border border-border"
									onClick={() =>
										void copyText(
											projectEmailText(selectedRecord),
											t("Почты проекта скопированы"),
										)
									}
								>
									<Copy size={15} />
									{t("Копировать всё")}
								</button>
								{canEdit && (
									<button
										type="button"
										className="ui-button ui-button--primary"
										aria-label={t("Редактировать почты проекта")}
										onClick={() => editRecord(selectedRecord)}
									>
										<Pencil size={15} />
										{t("Редактировать")}
									</button>
								)}
							</div>
						</div>
						<div className="qc-material-email-grid">
							{(address ? [address] : currentAddresses).map((row) => (
								<article key={row.id} className="qc-material-email">
									<header>
										<strong>{row.type}</strong>
										<button
											type="button"
											className="ui-button ui-button--secondary border border-border"
											aria-label={t("Копировать {type}", { type: row.type })}
											onClick={() =>
												void copyText(row.email, t("Почта скопирована"))
											}
										>
											<Copy size={14} />
											{t("Копировать")}
										</button>
									</header>
									<div className="qc-material-email-address">{row.email}</div>
									{row.note && <p>{row.note}</p>}
								</article>
							))}
						</div>
					</>
				) : (
					<EmptyState
						title={query ? t("Ничего не найдено") : t("Справочник почт пуст")}
						description={t("Добавьте проект или импортируйте справочник.")}
					/>
				)}
				<div className="mt-4 text-xs text-muted">
					{filteredRecords.length} {t("из")} {records.length} {t("проектов")}
				</div>
				{navigation.dialog}
				<DeleteConfirmDialog
					open={Boolean(deleteTarget)}
					title={t("Удалить почты проекта?")}
					description={
						deleteTarget
							? t("{projectName} будет удалён из черновика справочника.", {
									projectName: deleteTarget.projectName,
								})
							: ""
					}
					onCancel={() => setDeleteId(undefined)}
					onConfirm={confirmDelete}
				/>
				<DeleteConfirmDialog
					open={Boolean(deleteAddress)}
					title={t("Удалить адрес?")}
					description={
						deleteAddress
							? `${deleteAddress.address.type}: ${deleteAddress.address.email}`
							: ""
					}
					onCancel={() => setDeleteAddress(null)}
					onConfirm={() => {
						if (!canEdit || !deleteAddress) return;
						const record = records.find(
							(r) => r.id === deleteAddress.record.id,
						);
						if (record && emailAddresses(record).length <= 1) {
							showToast(t("Это последний адрес. Удалите проект целиком."));
							setDeleteAddress(null);
							return;
						}
						if (record)
							upsertRecords([
								{
									...record,
									addresses: emailAddresses(record).filter(
										(a) => a.id !== deleteAddress.address.id,
									),
									updatedAt: new Date().toISOString(),
								},
							]);
						setSelectedAddressId(undefined);
						setDeleteAddress(null);
						showToast(t("Адрес удалён из черновика справочника"));
					}}
				/>
			</MaterialWorkbench>
		);
	}
	return (
		<div className="supportos-page-scroll min-h-0 min-w-0 flex-1 overflow-y-auto bg-background">
			{publication.banner}
			<div className="grid min-h-full min-w-0 w-full grid-rows-[auto_1fr] gap-4 py-4 sm:py-6 lg:h-full lg:min-h-0 lg:grid-rows-[auto_minmax(0,1fr)]">
				<header className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
					<div className="min-w-0">
						<div className="flex items-center gap-2 text-xs font-semibold uppercase text-muted">
							<Mail size={14} />
							{t("Справочник")}
						</div>
						<h1 className="page-title mt-1">{t("Почты проектов")}</h1>
					</div>

					<div className="ui-actions items-center flex flex-wrap  gap-2">
						<button
							type="button"
							style={!management ? { display: "none" } : undefined}
							disabled={!canEdit}
							onClick={openCreate}
							className="ui-button ui-button--primary inline-flex items-center justify-center gap-2 bg-accent font-semibold text-accent-foreground transition hover:bg-accent/90"
						>
							<Plus size={16} />
							{t("Добавить проект")}
						</button>
						<button
							type="button"
							style={!management ? { display: "none" } : undefined}
							disabled={!canEdit}
							onClick={() =>
								setWorkPanel((current) =>
									current === "import" ? "closed" : "import",
								)
							}
							className="ui-button ui-button--secondary inline-flex items-center justify-center gap-2 border border-border bg-surface font-medium text-muted transition hover:bg-surface-elevated hover:text-foreground"
						>
							<Upload size={16} />
							{t("Импорт")}
						</button>
						{headerAction}
					</div>
				</header>

				<div className="grid min-h-0 min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(16rem,21rem)_minmax(0,1fr)]">
					<ProjectEmailList
						query={query}
						onQueryChange={setQuery}
						filteredRecords={filteredRecords}
						totalCount={records.length}
						selectedId={selectedRecord?.id}
						onSelect={setSelectedId}
					/>

					<main className="min-h-0 min-w-0 rounded-xl border border-border bg-surface lg:overflow-y-auto">
						{canEdit && workPanel === "editor" && (
							<ProjectEmailEditor
								draft={draft}
								editing={Boolean(editingId)}
								error={formError}
								onCancel={closePanel}
								onChange={setDraft}
								onSubmit={submit}
							/>
						)}

						{canEdit && workPanel === "import" && (
							<ProjectEmailImportPanel
								committing={committing}
								importing={importing}
								mode={mode}
								preview={preview}
								sheetUrl={sheetUrl}
								onCancel={() => setWorkPanel("closed")}
								onCommit={commitPreview}
								onLoadPreview={loadPreview}
								onModeChange={setMode}
								onSheetUrlChange={setSheetUrl}
							/>
						)}

						{selectedRecord ? (
							<ProjectEmailRecordView
								record={selectedRecord}
								showManagement={management}
								canEdit={canEdit}
								onCopy={(text, message) => void copyText(text, message)}
								onEdit={() => editRecord(selectedRecord)}
								onDelete={() => setDeleteId(selectedRecord.id)}
								onAddAddress={() => {
									editRecord(selectedRecord);
									setDraft({
										projectName: selectedRecord.projectName,
										addresses: [
											...emailAddresses(selectedRecord),
											{
												id: createId("email"),
												type: "",
												email: "",
												order: emailAddresses(selectedRecord).length,
											},
										],
									});
								}}
							/>
						) : (
							<EmptyState
								title={
									records.length
										? t("Ничего не найдено")
										: t("Справочник почт пуст")
								}
								description={
									records.length
										? t("Попробуйте другое название или почту.")
										: t(
												"После публикации в общей базе здесь появятся почты проектов.",
											)
								}
							/>
						)}
					</main>
				</div>
			</div>

			<DeleteConfirmDialog
				open={Boolean(deleteTarget)}
				title={t("Удалить почты проекта?")}
				description={
					deleteTarget
						? t("{projectName} будет удалён из черновика справочника.", {
								projectName: deleteTarget.projectName,
							})
						: ""
				}
				onCancel={() => setDeleteId(undefined)}
				onConfirm={confirmDelete}
			/>
		</div>
	);
}
