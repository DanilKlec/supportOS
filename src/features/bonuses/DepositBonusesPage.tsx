import {
	ChevronRight,
	Copy,
	Gift,
	Loader2,
	Plus,
	RefreshCw,
	Settings2,
	Upload,
} from "lucide-react";
import {
	type FormEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { useSharedPublication } from "@/components/SharedPublication";
import type { BonusProject, DepositBonus } from "@/entities/bonus";
import {
	type MaterialNode,
	MaterialWorkbench,
	useMaterialNavigation,
} from "@/features/qc/MaterialWorkbench";
import { bonusCurrencyRegistryService } from "@/services/bonus-currency-registry.service";
import { useProjectCatalog } from "@/services/project-catalog.service";
import { useToast } from "@/shared/hooks/useToast";
import { t } from "@/shared/i18n";
import { copyToClipboard } from "@/shared/lib/clipboard";
import { pluralRu } from "@/shared/lib/plural";
import { useBonusStore } from "@/store/bonus.store";
import { BonusEditor } from "./deposit-bonuses/BonusEditor";
import { BonusList } from "./deposit-bonuses/BonusList";
import {
	BONUS_LANGUAGES,
	type BonusDraft,
	buildBonusBind,
	buildBonusSearchText,
	buildDraftTranslations,
	buildPackageBind,
	buildProjectSearchText,
	createEmptyBonusDraft,
	isEmptyBonusDraft,
	matchesTokens,
	parseAmount,
	pickPrimaryDraftContent,
	toDraft,
} from "./deposit-bonuses/bonus-presentation";
import {
	hasBonusContentChanged,
	mergeCatalogProjects,
} from "./deposit-bonuses/bonus-projects";
import { ConfirmDialog } from "./deposit-bonuses/ConfirmDialog";
import { DepositBonusesHeader } from "./deposit-bonuses/DepositBonusesHeader";
import { DepositBonusNotices } from "./deposit-bonuses/DepositBonusNotices";
import { ImportSourcePanel } from "./deposit-bonuses/ImportSourcePanel";
import { ProjectSelector } from "./deposit-bonuses/ProjectSelector";
import { useCurrencyRates } from "./deposit-bonuses/useCurrencyRates";
import { useDepositBonusCatalog } from "./deposit-bonuses/useDepositBonusCatalog";
import { useDepositBonusImport } from "./deposit-bonuses/useDepositBonusImport";
import { useBonusToolsLoad } from "./useBonusToolsData";
import { ErrorToast } from "@/shared/errors/error-toasts";

export function DepositBonusesPage({
	management = false,
	headerAction,
}: {
	management?: boolean;
	headerAction?: ReactNode;
} = {}) {
	const { showToast } = useToast();
	const bonusDataProjects = useBonusStore((state) => state.projects);
	const projectCatalog = useProjectCatalog();
	// Currency tables for the EUR → player-currency swap; nothing else loads them on this page.
	const { data: bonusToolsData, settled: bonusToolsSettled } =
		useBonusToolsLoad();
	const projects = useMemo(() => {
		// QC manages entries in this directory; empty catalog projects are added explicitly.
		if (management) return bonusDataProjects;
		return mergeCatalogProjects(bonusDataProjects, projectCatalog.data ?? []);
	}, [bonusDataProjects, projectCatalog.data, management]);
	const activeProjectId = useBonusStore((state) => state.activeProjectId);
	const selectedCurrency = useBonusStore((state) => state.selectedCurrency);
	const selectedLanguage = useBonusStore((state) => state.depositBonusLanguage);
	const query = useBonusStore((state) => state.depositBonusQuery);
	const projectCurrencyGroups = useBonusStore(
		(state) => state.projectCurrencyGroups,
	);
	const addProject = useBonusStore((state) => state.addProject);
	const renameProject = useBonusStore((state) => state.renameProject);
	const upsertProjects = useBonusStore((state) => state.upsertProjects);
	const replaceProjects = useBonusStore((state) => state.replaceProjects);
	const catalogProjects = projectCatalog.data;
	const showCatalog = useCallback(
		(rows: BonusProject[]) => mergeCatalogProjects(rows, catalogProjects ?? []),
		[catalogProjects],
	);
	const publication = useSharedPublication(
		"bonuses",
		projects,
		replaceProjects,
		management,
		management ? undefined : showCatalog,
	);
	// The personal view lists catalog projects the bonus data does not hold
	// yet. Edits go to the store, so put the shown list there first.
	const adoptShownProjects = () => {
		if (!management && projects !== bonusDataProjects)
			replaceProjects(projects);
	};
	const canEdit = publication.canEdit;
	const removeProject = useBonusStore((state) => state.removeProject);
	const setActiveProject = useBonusStore((state) => state.setActiveProject);
	const addBonus = useBonusStore((state) => state.addBonus);
	const updateBonus = useBonusStore((state) => state.updateBonus);
	const removeBonus = useBonusStore((state) => state.removeBonus);
	const setSelectedCurrency = useBonusStore(
		(state) => state.setSelectedCurrency,
	);
	const setSelectedLanguage = useBonusStore(
		(state) => state.setDepositBonusLanguage,
	);
	const setQuery = useBonusStore((state) => state.setDepositBonusQuery);
	const setProjectCurrencyGroup = useBonusStore(
		(state) => state.setProjectCurrencyGroup,
	);
	const [newProjectName, setNewProjectName] = useState("");
	const [newProjectCurrencyGroup, setNewProjectCurrencyGroup] = useState("");
	const [renameValue, setRenameValue] = useState("");
	const [bonusDraft, setBonusDraft] = useState<BonusDraft>(() =>
		createEmptyBonusDraft(),
	);
	const [editingBonusId, setEditingBonusId] = useState<string>();
	const [formError, setFormError] = useState("");
	const { rates, ratesLoading, ratesError, loadRates } = useCurrencyRates();
	const [importOpen, setImportOpen] = useState(false);
	const importer = useDepositBonusImport({
		canEdit,
		replaceProjects,
		upsertProjects,
		onCommitted: () => setImportOpen(false),
	});
	const { preview, commitPreview } = importer;
	const [deleteProjectId, setDeleteProjectId] = useState<string>();
	const [deleteBonusId, setDeleteBonusId] = useState<string>();
	const [managementView, setManagementView] = useState<
		"view" | "editor" | "project" | "create" | "import"
	>("view");
	const [selectedBonusId, setSelectedBonusId] = useState<string>();
	const [draftBase, setDraftBase] = useState("");

	const {
		searchTokens,
		filteredProjects,
		activeProject,
		activeProjectCurrencyGroup,
		currencyGroupOptions,
		activeCurrencyContext,
		defaultBonusCurrency,
		currencies,
		visibleBonuses,
		totalBonuses,
	} = useDepositBonusCatalog({
		projects,
		query,
		activeProjectId,
		projectCurrencyGroups,
		bonusToolsData,
		selectedCurrency,
		rates,
	});
	const editingBonus = activeProject?.bonuses.find(
		(bonus) => bonus.id === editingBonusId,
	);
	const deleteProjectTarget = projects.find(
		(project) => project.id === deleteProjectId,
	);
	const deleteBonusTarget = activeProject?.bonuses.find(
		(bonus) => bonus.id === deleteBonusId,
	);

	useEffect(() => {
		if (activeProject && activeProject.id !== activeProjectId) {
			setActiveProject(activeProject.id);
		}
	}, [activeProject, activeProjectId, setActiveProject]);

	useEffect(() => {
		setRenameValue(activeProject?.name ?? "");
	}, [activeProject?.name]);

	useEffect(() => {
		if (editingBonusId) return;

		setBonusDraft((current) => {
			if (!isEmptyBonusDraft(current)) return current;
			if (current.minDepositCurrency === defaultBonusCurrency) return current;

			return createEmptyBonusDraft(defaultBonusCurrency);
		});
	}, [defaultBonusCurrency, editingBonusId]);

	const createProject = (event: FormEvent) => {
		if (!canEdit) {
			event.preventDefault();
			return;
		}
		event.preventDefault();
		const project = addProject(newProjectName);

		if (!project) {
			showToast(t("Укажите название проекта"));
			return;
		}

		if (newProjectCurrencyGroup) {
			setProjectCurrencyGroup(project.id, newProjectCurrencyGroup);
			const nextCurrency = bonusCurrencyRegistryService.getDefaultCurrency(
				project,
				undefined,
				newProjectCurrencyGroup,
			);

			if (nextCurrency) {
				setSelectedCurrency(nextCurrency);
			}
		}

		setNewProjectName("");
		setNewProjectCurrencyGroup("");
		if (management) {
			setManagementView("project");
			setSelectedBonusId(undefined);
		}
		showToast(
			newProjectCurrencyGroup
				? t("Проект добавлен в группу валют")
				: t("Проект добавлен в черновик"),
		);
	};

	const saveProjectName = () => {
		if (!canEdit) return;
		if (!activeProject) return;

		adoptShownProjects();
		renameProject(activeProject.id, renameValue);
		showToast(t("Название изменено. Сохраните справочник."));
	};

	const updateActiveProjectCurrencyGroup = (tableName: string) => {
		if (!canEdit) return;
		if (!activeProject) return;

		setProjectCurrencyGroup(activeProject.id, tableName);

		const nextCurrency = bonusCurrencyRegistryService.getDefaultCurrency(
			activeProject,
			undefined,
			tableName,
		);

		if (nextCurrency) {
			setSelectedCurrency(nextCurrency);
		}

		showToast(
			tableName
				? t("Группа валют выбрана")
				: t("Включён автоматический выбор группы валют"),
		);
	};

	const resetBonusForm = () => {
		setBonusDraft(createEmptyBonusDraft(defaultBonusCurrency));
		setEditingBonusId(undefined);
		setFormError("");
		if (management) setManagementView("view");
	};

	const submitBonus = (event: FormEvent) => {
		if (!canEdit) {
			event.preventDefault();
			return;
		}
		event.preventDefault();
		setFormError("");

		if (!activeProject) {
			setFormError(t("Сначала создайте проект"));
			return;
		}
		if (editingBonusId && !editingBonus) {
			setFormError(t("Бонус больше недоступен. Обновите проект."));
			return;
		}

		const name = bonusDraft.name.trim();
		const translations = buildDraftTranslations(bonusDraft);
		const content = pickPrimaryDraftContent(bonusDraft, selectedLanguage);

		if (!name) {
			setFormError(t("Укажите название бонуса"));
			return;
		}

		if (translations.length === 0) {
			setFormError(t("Заполните условия хотя бы на одном языке"));
			return;
		}

		const amount = parseAmount(bonusDraft.minDepositAmount);
		const currency =
			bonusDraft.minDepositCurrency.trim().toUpperCase() || "USD";

		if (editingBonus) {
			adoptShownProjects();
			updateBonus(activeProject.id, editingBonus.id, {
				checkedAt: hasBonusContentChanged(editingBonus, {
					name,
					content,
					translations,
					minDepositAmount: amount,
					minDepositCurrency: currency,
				})
					? ""
					: editingBonus.checkedAt,
				name,
				content,
				translations,
				minDepositAmount: amount,
				minDepositCurrency: currency,
			});
			showToast(t("Правки применены. Сохраните справочник."));
		} else {
			adoptShownProjects();
			addBonus(activeProject.id, {
				name,
				content,
				translations,
				minDepositAmount: amount,
				minDepositCurrency: currency,
			});
			showToast(t("Бонус добавлен в черновик справочника"));
		}

		resetBonusForm();
		if (management) setSelectedBonusId(editingBonusId);
	};

	const editBonus = (bonus: DepositBonus) => {
		setEditingBonusId(bonus.id);
		setBonusDraft(toDraft(bonus));
		setFormError("");
		if (management) {
			setSelectedBonusId(bonus.id);
			setDraftBase(JSON.stringify(toDraft(bonus)));
			setManagementView("editor");
		}
	};

	const copyBonus = async (bonus: DepositBonus) => {
		const copied = await copyToClipboard(
			buildBonusBind({
				bonus,
				project: activeProject,
				language: selectedLanguage,
				selectedCurrency,
				currencyTableName: activeProjectCurrencyGroup,
			}),
		);

		showToast(
			copied ? t("Условия бонуса скопированы") : t("Не удалось скопировать"),
		);
	};

	const copyPackage = async (project: BonusProject) => {
		const copied = await copyToClipboard(
			buildPackageBind({
				project,
				language: selectedLanguage,
				selectedCurrency,
				rates,
				currencyTableName: projectCurrencyGroups[project.id] ?? "",
			}),
		);

		showToast(
			copied ? t("Пакет условий скопирован") : t("Не удалось скопировать"),
		);
	};

	const confirmDeleteProject = () => {
		if (!canEdit) return;
		if (!deleteProjectTarget) return;

		adoptShownProjects();
		removeProject(deleteProjectTarget.id);
		setDeleteProjectId(undefined);
		showToast(t("Проект удалён из черновика"));
	};

	const confirmDeleteBonus = () => {
		if (!canEdit) return;
		if (!activeProject || !deleteBonusTarget) return;

		adoptShownProjects();
		removeBonus(activeProject.id, deleteBonusTarget.id);
		if (selectedBonusId === deleteBonusTarget.id) setSelectedBonusId(undefined);
		setDeleteBonusId(undefined);
		showToast(t("Бонус удалён из черновика"));
	};

	const navigation = useMaterialNavigation(
		management &&
			((managementView === "editor" &&
				JSON.stringify(bonusDraft) !== draftBase) ||
				(managementView === "create" && !!newProjectName.trim()) ||
				(managementView === "project" && renameValue !== activeProject?.name)),
	);
	if (!publication.ready) return publication.banner;
	if (management) {
		function newBonus(project = activeProject) {
			if (!project || !canEdit) return;
			setActiveProject(project.id);
			setSelectedBonusId(undefined);
			setEditingBonusId(undefined);
			setFormError("");
			const draft = createEmptyBonusDraft(
				bonusCurrencyRegistryService.getDefaultCurrency(
					project,
					undefined,
					projectCurrencyGroups[project.id] ?? "",
				) ?? "USD",
			);
			setBonusDraft(draft);
			setDraftBase(JSON.stringify(draft));
			setManagementView("editor");
		}
		const nodes: MaterialNode[] = filteredProjects.map((project) => ({
			id: JSON.stringify([project.id, null]),
			label: project.name,
			children: project.bonuses
				.filter(
					(bonus) =>
						!searchTokens.length ||
						matchesTokens(buildProjectSearchText(project), searchTokens) ||
						matchesTokens(buildBonusSearchText(bonus), searchTokens),
				)
				.sort((a, b) => a.order - b.order)
				.map((bonus) => ({
					id: JSON.stringify([project.id, bonus.id]),
					label: bonus.name,
					icon: Gift,
					actions: canEdit
						? [
								{
									label: t("Редактировать бонус"),
									onClick: () =>
										navigation.guard(() => {
											setActiveProject(project.id);
											editBonus(bonus);
										}),
								},
								{
									label: t("Удалить бонус"),
									danger: true,
									onClick: () =>
										navigation.guard(() => {
											setActiveProject(project.id);
											setDeleteBonusId(bonus.id);
										}),
								},
							]
						: [],
				})),
			actions: canEdit
				? [
						{
							label: t("Новый бонус"),
							onClick: () => navigation.guard(() => newBonus(project)),
						},
						{
							label: t("Настройки проекта"),
							onClick: () =>
								navigation.guard(() => {
									setActiveProject(project.id);
									setSelectedBonusId(undefined);
									setManagementView("project");
								}),
						},
						{
							label: t("Удалить проект"),
							danger: true,
							onClick: () =>
								navigation.guard(() => setDeleteProjectId(project.id)),
						},
					]
				: [],
		}));
		const selectedBonus = visibleBonuses.find((b) => b.id === selectedBonusId);
		const editor = (mode: "bonus" | "project") =>
			activeProject && (
				<div className="qc-material-editor">
					<BonusEditor
						mode={mode}
						activeProject={activeProject}
						renameValue={renameValue}
						setRenameValue={setRenameValue}
						canEdit={canEdit}
						saveProjectName={saveProjectName}
						activeProjectCurrencyGroup={activeProjectCurrencyGroup}
						updateActiveProjectCurrencyGroup={updateActiveProjectCurrencyGroup}
						currencyGroupOptions={currencyGroupOptions}
						activeCurrencyContext={activeCurrencyContext}
						setDeleteProjectId={setDeleteProjectId}
						submitBonus={submitBonus}
						bonusDraft={bonusDraft}
						setBonusDraft={setBonusDraft}
						selectedLanguage={selectedLanguage}
						formError={formError}
						editingBonusId={editingBonusId}
						resetBonusForm={() => navigation.guard(resetBonusForm)}
					/>
				</div>
			);
		return (
			<MaterialWorkbench
				title={t("Welcome-бонусы")}
				icon={Gift}
				summary={`${pluralRu(projects.length, "проект", "проекта", "проектов")} · ${pluralRu(totalBonuses, "бонус", "бонуса", "бонусов")}`}
				nodes={nodes}
				selected={JSON.stringify([activeProject?.id, selectedBonusId ?? null])}
				onSelect={(node) =>
					navigation.guard(() => {
						const [id, bonusId] = JSON.parse(node.id);
						setActiveProject(id);
						setSelectedBonusId(bonusId ?? undefined);
						setManagementView("view");
						setEditingBonusId(undefined);
						setFormError("");
					})
				}
				query={query}
				onSearch={(value) =>
					navigation.guard(() => {
						setQuery(value);
						setSelectedBonusId(undefined);
						setManagementView("view");
					})
				}
				searchPlaceholder={t("Поиск проектов или бонусов…")}
				actions={
					<>
						<button
							type="button"
							disabled={!canEdit}
							className="ui-button ui-button--secondary border border-border"
							onClick={() =>
								navigation.guard(() =>
									setManagementView(
										managementView === "import" ? "view" : "import",
									),
								)
							}
						>
							<Upload size={15} />
							{t("Импорт")}
						</button>
						<button
							type="button"
							disabled={!canEdit}
							className="ui-button ui-button--secondary border border-border"
							onClick={() =>
								navigation.guard(() => setManagementView("create"))
							}
						>
							<Plus size={15} />
							{t("Новый проект")}
						</button>
						<button
							type="button"
							disabled={!canEdit || !activeProject}
							className="ui-button ui-button--primary"
							onClick={() => navigation.guard(() => newBonus())}
						>
							<Plus size={15} />
							{t("Новый бонус")}
						</button>
					</>
				}
				banner={publication.banner}
				breadcrumb={
					<>
						<span>{t("Общая база")}</span>
						<ChevronRight size={12} />
						<span>{t("Welcome-бонусы")}</span>
						{activeProject && (
							<>
								<ChevronRight size={12} />
								<button
									type="button"
									onClick={() =>
										navigation.guard(() => {
											setSelectedBonusId(undefined);
											setManagementView("view");
										})
									}
								>
									{activeProject.name}
								</button>
							</>
						)}
						{selectedBonus && (
							<>
								<ChevronRight size={12} />
								<span>{selectedBonus.name}</span>
							</>
						)}
					</>
				}
			>
				<datalist id="deposit-bonus-currencies">
					{currencies.map((c) => (
						<option key={c} value={c} />
					))}
				</datalist>
				<div className="qc-material-heading">
					<div>
						<div className="qc-material-eyebrow">
							{managementView === "editor"
								? t("Редактор бонуса")
								: managementView === "project"
									? t("Настройки проекта")
									: managementView === "create"
										? t("Добавление проекта")
										: managementView === "import"
											? t("Импорт материалов")
											: t("Условия бонусов")}
						</div>
						<h2>
							{managementView === "editor"
								? editingBonusId
									? t("Редактировать бонус")
									: t("Новый бонус")
								: managementView === "create"
									? t("Новый проект")
									: managementView === "import"
										? t("Импорт welcome-бонусов")
										: (selectedBonus?.name ??
											activeProject?.name ??
											t("Проектов пока нет"))}
						</h2>
						{activeProject && (
							<p>
								{pluralRu(
									activeProject.bonuses.length,
									"бонус",
									"бонуса",
									"бонусов",
								)}{" "}
								{t("в проекте")}
							</p>
						)}
					</div>
					{activeProject && managementView === "view" && (
						<div className="ui-actions flex gap-2">
							<button
								type="button"
								className="ui-button ui-button--secondary border border-border"
								onClick={() => void copyPackage(activeProject)}
							>
								<Copy size={15} />
								{t("Скопировать пакет")}
							</button>
							{canEdit && (
								<button
									type="button"
									className="ui-button ui-button--secondary border border-border"
									onClick={() => setManagementView("project")}
								>
									<Settings2 size={15} />
									{t("Настройки проекта")}
								</button>
							)}
						</div>
					)}
				</div>
				{!["create", "import"].includes(managementView) && (
					<div className="qc-material-options">
						<div className="flex gap-1">
							{BONUS_LANGUAGES.map((lang) => (
								<button
									type="button"
									key={lang.code}
									aria-pressed={selectedLanguage === lang.code}
									className={`ui-button ${selectedLanguage === lang.code ? "ui-button--primary" : "ui-button--secondary border border-border"}`}
									onClick={() => setSelectedLanguage(lang.code)}
								>
									{lang.label}
								</button>
							))}
						</div>
						<select
							className="ui-input"
							aria-label={t("Валюта просмотра")}
							value={selectedCurrency}
							onChange={(e) => setSelectedCurrency(e.target.value)}
						>
							{currencies.map((c) => (
								<option key={c} value={c}>
									{c}
								</option>
							))}
						</select>
						<button
							type="button"
							className="ui-button ui-button--secondary border border-border"
							disabled={ratesLoading}
							onClick={() => void loadRates(true)}
						>
							{ratesLoading ? (
								<Loader2 size={14} className="animate-spin" />
							) : (
								<RefreshCw size={14} />
							)}
							{t("Курсы валют")}
						</button>
					</div>
				)}
				<ErrorToast message={ratesError} />
				{managementView === "editor" ? (
					editor("bonus")
				) : managementView === "project" ? (
					editor("project")
				) : managementView === "create" ? (
					<ProjectSelector
						creationOnly
						canEdit={canEdit}
						newProjectName={newProjectName}
						setNewProjectName={setNewProjectName}
						newProjectCurrencyGroup={newProjectCurrencyGroup}
						setNewProjectCurrencyGroup={setNewProjectCurrencyGroup}
						currencyGroupOptions={currencyGroupOptions}
						createProject={createProject}
						query={query}
						setQuery={setQuery}
						filteredProjects={filteredProjects}
						activeProject={activeProject}
						projectCurrencyGroups={projectCurrencyGroups}
						searchTokens={searchTokens}
						setActiveProject={setActiveProject}
					/>
				) : managementView === "import" ? (
					<ImportSourcePanel
						{...importer}
						commitPreview={() => {
							commitPreview();
							if (preview?.projects.length) setManagementView("view");
						}}
					/>
				) : activeProject ? (
					<div className="qc-material-preview">
						<BonusList
							activeProject={activeProject}
							visibleBonuses={selectedBonus ? [selectedBonus] : visibleBonuses}
							selectedLanguage={selectedLanguage}
							selectedCurrency={selectedCurrency}
							activeProjectCurrencyGroup={activeProjectCurrencyGroup}
							canEdit={canEdit}
							updateBonus={updateBonus}
							rates={rates}
							setSelectedLanguage={setSelectedLanguage}
							copyBonus={copyBonus}
							editBonus={editBonus}
							setDeleteBonusId={setDeleteBonusId}
							searchTokens={searchTokens}
						/>
					</div>
				) : (
					<p className="text-sm text-muted">
						{t("Добавьте проект, чтобы начать заполнять бонусы.")}
					</p>
				)}
				{rates && managementView === "view" && (
					<details className="mt-5 text-xs text-muted">
						<summary className="cursor-pointer">
							{t("Валюты и источник расчёта")}
						</summary>
						<p className="mt-2">
							{rates.source} · {rates.date} {t("· Базовая валюта:")}{" "}
							{rates.base}
						</p>
						{activeCurrencyContext && (
							<p className="mt-2">
								{t("Группа валют:")} {activeCurrencyContext.table.name}
							</p>
						)}
					</details>
				)}
				{navigation.dialog}
				<ConfirmDialog
					open={Boolean(deleteProjectTarget)}
					title={t("Удалить проект?")}
					description={
						deleteProjectTarget
							? t("{name} и его бонусы будут удалены из черновика.", {
									name: deleteProjectTarget.name,
								})
							: ""
					}
					onCancel={() => setDeleteProjectId(undefined)}
					onConfirm={confirmDeleteProject}
				/>
				<ConfirmDialog
					open={Boolean(deleteBonusTarget)}
					title={t("Удалить бонус?")}
					description={
						deleteBonusTarget
							? t("{name} будет удалён из черновика проекта.", {
									name: deleteBonusTarget.name,
								})
							: ""
					}
					onCancel={() => setDeleteBonusId(undefined)}
					onConfirm={confirmDeleteBonus}
				/>
			</MaterialWorkbench>
		);
	}
	return (
		<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
			{publication.banner}
			<datalist id="deposit-bonus-currencies">
				{currencies.map((currency) => (
					<option key={currency} value={currency} />
				))}
			</datalist>

			<div className="supportos-page-scroll flex min-h-0 min-w-0 w-full flex-1 flex-col gap-4 overflow-auto py-4 sm:py-6">
				<DepositBonusesHeader
					projectCount={projects.length}
					totalBonuses={totalBonuses}
					selectedLanguage={selectedLanguage}
					onSelectLanguage={setSelectedLanguage}
					selectedCurrency={selectedCurrency}
					onSelectCurrency={setSelectedCurrency}
					currencies={currencies}
					ratesLoading={ratesLoading}
					onRefreshRates={() => void loadRates(true)}
					showImport={management}
					canEdit={canEdit}
					onToggleImport={() => setImportOpen((current) => !current)}
					onCopyPackage={
						activeProject ? () => void copyPackage(activeProject) : undefined
					}
					headerAction={headerAction}
				/>

				<DepositBonusNotices
					part="warnings"
					rates={rates}
					ratesError={ratesError}
					activeCurrencyContext={activeCurrencyContext}
					currencyTablesMissing={
						bonusToolsSettled
							? (bonusToolsData?.currencyTables.length ?? 0) === 0
							: undefined
					}
					projectName={activeProject?.name}
					selectedCurrency={selectedCurrency}
				/>

				{management && importOpen && <ImportSourcePanel {...importer} />}

				<div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]">
					<ProjectSelector
						canEdit={canEdit}
						newProjectName={newProjectName}
						setNewProjectName={setNewProjectName}
						newProjectCurrencyGroup={newProjectCurrencyGroup}
						setNewProjectCurrencyGroup={setNewProjectCurrencyGroup}
						currencyGroupOptions={currencyGroupOptions}
						createProject={createProject}
						query={query}
						setQuery={setQuery}
						filteredProjects={filteredProjects}
						activeProject={activeProject}
						projectCurrencyGroups={projectCurrencyGroups}
						searchTokens={searchTokens}
						setActiveProject={setActiveProject}
					/>

					{activeProject ? (
						<div className="min-w-0 space-y-4">
							<BonusEditor
								activeProject={activeProject}
								renameValue={renameValue}
								setRenameValue={setRenameValue}
								canEdit={canEdit}
								saveProjectName={saveProjectName}
								activeProjectCurrencyGroup={activeProjectCurrencyGroup}
								updateActiveProjectCurrencyGroup={
									updateActiveProjectCurrencyGroup
								}
								currencyGroupOptions={currencyGroupOptions}
								activeCurrencyContext={activeCurrencyContext}
								setDeleteProjectId={setDeleteProjectId}
								submitBonus={submitBonus}
								bonusDraft={bonusDraft}
								setBonusDraft={setBonusDraft}
								selectedLanguage={selectedLanguage}
								formError={formError}
								editingBonusId={editingBonusId}
								resetBonusForm={resetBonusForm}
							/>

							<BonusList
								activeProject={activeProject}
								visibleBonuses={visibleBonuses}
								selectedLanguage={selectedLanguage}
								selectedCurrency={selectedCurrency}
								activeProjectCurrencyGroup={activeProjectCurrencyGroup}
								canEdit={canEdit}
								updateBonus={updateBonus}
								rates={rates}
								setSelectedLanguage={setSelectedLanguage}
								copyBonus={copyBonus}
								editBonus={editBonus}
								setDeleteBonusId={setDeleteBonusId}
								searchTokens={searchTokens}
							/>
						</div>
					) : (
						<div className="rounded-lg border border-border bg-surface px-4 py-12 text-center text-sm text-muted">
							{t("Добавьте проект, чтобы начать заполнять бонусы")}
						</div>
					)}
				</div>

				<DepositBonusNotices
					part="info"
					rates={rates}
					ratesError={ratesError}
					activeCurrencyContext={activeCurrencyContext}
					projectName={activeProject?.name}
					selectedCurrency={selectedCurrency}
				/>
			</div>

			<ConfirmDialog
				open={Boolean(deleteProjectTarget)}
				title={t("Удалить проект?")}
				description={
					deleteProjectTarget
						? t("{name} и его бонусы будут удалены из черновика.", {
								name: deleteProjectTarget.name,
							})
						: ""
				}
				onCancel={() => setDeleteProjectId(undefined)}
				onConfirm={confirmDeleteProject}
			/>

			<ConfirmDialog
				open={Boolean(deleteBonusTarget)}
				title={t("Удалить бонус?")}
				description={
					deleteBonusTarget
						? t("{name} будет удалён из черновика проекта.", {
								name: deleteBonusTarget.name,
							})
						: ""
				}
				onCancel={() => setDeleteBonusId(undefined)}
				onConfirm={confirmDeleteBonus}
			/>
		</div>
	);
}
