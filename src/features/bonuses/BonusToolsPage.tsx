import {
	Copy,
	FileSpreadsheet,
	Loader2,
	Pencil,
	Plus,
	RefreshCw,
	Search,
	Table2,
	Upload,
	X,
} from "lucide-react";
import {
	type FormEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useSharedPublication } from "@/components/SharedPublication";
import { EmptyState } from "@/components/ui/EmptyState";

import {
	type BonusRule,
	type BonusToolsData,
	bonusToolsService,
	buildBonusRuleBind,
	DEFAULT_BONUS_TOOLS_SHEET_URL,
	findCurrencyValue,
	formatRuleCurrencyAmount,
	getCurrencyTableNameForRule,
} from "@/services/bonus-tools.service";
import { useProjectCatalog } from "@/services/project-catalog.service";
import { useModalFocus } from "@/shared/hooks/useModalFocus";
import { useToast } from "@/shared/hooks/useToast";
import { localeTag, t } from "@/shared/i18n";
import { copyToClipboard } from "@/shared/lib/clipboard";
import { useBonusStore } from "@/store/bonus.store";
import { useBonusToolsStore } from "@/store/bonus-tools.store";
import {
	createEmptyBonusToolsData,
	createRuleFromDraft,
	type EditableRuleField,
	formatCell,
	getRuleAmount,
	getRuleFieldValue,
	getRuleSearchScore,
	getTableByName,
	RULE_COLUMNS,
	RULE_FORM_FIELDS,
	type RuleDraft,
	toRuleDraft,
} from "./bonus-rules";

export function BonusToolsPage({
	management = false,
	headerAction,
}: {
	management?: boolean;
	headerAction?: ReactNode;
} = {}) {
	const { showToast } = useToast();
	const projectCatalog = useProjectCatalog();
	const projectName = (rule?: BonusRule) =>
		projectCatalog.data?.find((project) => project.id === rule?.projectId)
			?.name ??
		rule?.site ??
		"";
	const query = useBonusStore((state) => state.bonusToolsQuery);
	const selectedRuleId = useBonusStore(
		(state) => state.bonusToolsSelectedRuleId,
	);
	const selectedCurrency = useBonusStore((state) => state.selectedCurrency);
	const selectedTableName = useBonusStore(
		(state) => state.bonusToolsSelectedTableName,
	);
	const selectedBaseAmount = useBonusStore(
		(state) => state.bonusToolsSelectedBaseAmount,
	);
	const storedSourceUrl = useBonusStore((state) => state.bonusToolsSourceUrl);
	const setQuery = useBonusStore((state) => state.setBonusToolsQuery);
	const setSelectedRuleId = useBonusStore(
		(state) => state.setBonusToolsSelectedRule,
	);
	const setSelectedCurrency = useBonusStore(
		(state) => state.setSelectedCurrency,
	);
	const setSelectedTableName = useBonusStore(
		(state) => state.setBonusToolsSelectedTable,
	);
	const setSelectedBaseAmount = useBonusStore(
		(state) => state.setBonusToolsSelectedBaseAmount,
	);
	const setStoredSourceUrl = useBonusStore(
		(state) => state.setBonusToolsSourceUrl,
	);
	const data = useBonusToolsStore((state) => state.data);
	const setData = useBonusToolsStore((state) => state.setData);
	const publication = useSharedPublication(
		"bonus-tools",
		data ? [{ ...data, id: "rules", slug: "rules" }] : [],
		(rows) => {
			setData(rows[0]);
		},
		management,
	);
	const canEdit = management && publication.canEdit;
	const sourceUrl =
		storedSourceUrl || data?.sourceUrl || DEFAULT_BONUS_TOOLS_SHEET_URL;
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [sourceOpen, setSourceOpen] = useState(false);
	const [ruleEditorOpen, setRuleEditorOpen] = useState(false);
	const [editingRuleId, setEditingRuleId] = useState<string>();
	const [ruleDraft, setRuleDraft] = useState<RuleDraft>(() => toRuleDraft());
	const [ruleFormError, setRuleFormError] = useState("");

	const updateFromGoogle = useCallback(
		async (nextUrl: string, showSuccess = true) => {
			if (!canEdit) return;
			setLoading(true);
			setError("");

			try {
				const nextData = await bonusToolsService.load(nextUrl);

				setData(nextData);
				setSelectedRuleId(selectedRuleId || nextData.rules[0]?.id || "");
				setStoredSourceUrl(nextData.sourceUrl);
				if (showSuccess) {
					showToast(t("Инструменты бонусов обновлены из Google-таблицы"));
					setSourceOpen(false);
				}
			} catch (loadError) {
				setError(
					loadError instanceof Error
						? loadError.message
						: t("Не удалось загрузить инструменты бонусов"),
				);
			} finally {
				setLoading(false);
			}
		},
		[
			canEdit,
			showToast,
			selectedRuleId,
			setData,
			setSelectedRuleId,
			setStoredSourceUrl,
		],
	);

	const ruleEditor = useRef<HTMLDivElement>(null);
	useModalFocus(ruleEditor, {
		active: canEdit && ruleEditorOpen,
		onEscape: () => setRuleEditorOpen(false),
	});

	const filteredRules = useMemo(
		() =>
			data?.rules
				.map((rule) => ({
					rule,
					score: getRuleSearchScore(rule, query),
				}))
				.filter((item) => item.score >= 0)
				.sort((first, second) => {
					if (second.score !== first.score) return second.score - first.score;

					return first.rule.site.localeCompare(second.rule.site);
				})
				.map((item) => item.rule) ?? [],
		[data?.rules, query],
	);
	const selectedRule =
		data?.rules.find((rule) => rule.id === selectedRuleId) ??
		filteredRules[0] ??
		data?.rules[0];
	const inferredTableName = getCurrencyTableNameForRule(
		selectedRule,
		data?.currencyTables ?? [],
	);
	const activeTable = getTableByName(
		data?.currencyTables ?? [],
		selectedTableName || inferredTableName,
	);
	const currencies = activeTable?.currencies ?? [];
	const selectedAmount =
		findCurrencyValue(activeTable, selectedBaseAmount, selectedCurrency) ||
		findCurrencyValue(
			activeTable,
			getRuleAmount(selectedRule),
			selectedCurrency,
		);
	const quickBind =
		selectedRule &&
		buildBonusRuleBind({
			rule: selectedRule,
			table: activeTable,
			currency: selectedCurrency,
		});

	useEffect(() => {
		if (!selectedRule) return;

		const tableExists = data?.currencyTables.some(
			(table) => table.name === selectedTableName,
		);

		if (!selectedTableName || !tableExists) {
			setSelectedTableName(
				getCurrencyTableNameForRule(selectedRule, data?.currencyTables ?? []) ||
					"",
			);
		}

		if (!selectedBaseAmount) {
			setSelectedBaseAmount(getRuleAmount(selectedRule));
		}
	}, [
		data?.currencyTables,
		selectedBaseAmount,
		selectedRule,
		selectedTableName,
		setSelectedBaseAmount,
		setSelectedTableName,
	]);

	useEffect(() => {
		if (currencies.length === 0) return;

		if (!currencies.includes(selectedCurrency)) {
			setSelectedCurrency(currencies[0]);
		}
	}, [currencies, selectedCurrency, setSelectedCurrency]);

	const copyText = async (value: string, successMessage: string) => {
		const copied = await copyToClipboard(value);

		showToast(copied ? successMessage : t("Не удалось скопировать"), { variant: copied ? "success" : "error" });
	};

	const openCreateRule = () => {
		if (!canEdit) return;
		setEditingRuleId(undefined);
		setRuleDraft(toRuleDraft());
		setRuleFormError("");
		setRuleEditorOpen(true);
	};

	const openEditRule = (rule: BonusRule) => {
		if (!canEdit) return;
		setEditingRuleId(rule.id);
		setRuleDraft(toRuleDraft(rule));
		setRuleFormError("");
		setRuleEditorOpen(true);
	};

	const updateRuleDraft = (field: EditableRuleField, value: string) => {
		setRuleDraft((current) => ({
			...current,
			[field]: value,
		}));
	};

	const submitRule = (event: FormEvent) => {
		event.preventDefault();
		if (!canEdit) return;
		setRuleFormError("");

		if (!ruleDraft.site.trim()) {
			setRuleFormError(t("Укажите название проекта"));
			return;
		}

		const baseData = data ?? createEmptyBonusToolsData(sourceUrl);
		const editingRule = baseData.rules.find(
			(rule) => rule.id === editingRuleId,
		);
		const rule = createRuleFromDraft({
			draft: ruleDraft,
			rules: baseData.rules,
			id: editingRule?.id,
		});
		const nextRules = editingRule
			? baseData.rules.map((currentRule) =>
					currentRule.id === editingRule.id ? rule : currentRule,
				)
			: [...baseData.rules, rule];
		const nextData: BonusToolsData = {
			...baseData,
			rules: nextRules,
			loadedAt: new Date().toISOString(),
		};

		setData(nextData);
		setSelectedRuleId(rule.id);
		setSelectedTableName(
			getCurrencyTableNameForRule(rule, nextData.currencyTables) ?? "",
		);
		setSelectedBaseAmount(getRuleAmount(rule));
		setRuleEditorOpen(false);
		setEditingRuleId(undefined);
		setRuleDraft(toRuleDraft());
		setQuery("");
		showToast(
			editingRule
				? t("Правило бонуса сохранено")
				: t("Правило бонуса добавлено"),
		);
	};

	if (!publication.ready) return publication.banner;
	return (
		<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
			{publication.banner}
			<div className="supportos-page-scroll flex min-h-0 min-w-0 w-full flex-1 flex-col gap-4 overflow-auto py-4 sm:py-6">
				<div className="flex flex-wrap items-start justify-between gap-4">
					<div>
						<div className="text-xs font-semibold uppercase text-muted">
							{t("Быстрый поиск правил")}
						</div>
						<h1 className="page-title mt-1">{t("Инструменты бонусов")}</h1>
						<div className="mt-1 text-sm text-muted">
							{data
								? t("Проекты: {length} · Таблицы валют: {length2}", {
										length: data.rules.length,
										length2: data.currencyTables.length,
									})
								: t("Правила бонусов и таблицы валют")}
						</div>
					</div>

					<div className="ui-actions items-center flex flex-wrap  gap-2">
						<button
							type="button"
							disabled={!canEdit}
							onClick={openCreateRule}
							hidden={!management}
							className="ui-button ui-button--primary inline-flex items-center gap-2 bg-accent font-semibold text-accent-foreground hover:bg-accent/90"
						>
							<Plus size={16} />
							{t("Добавить правило")}
						</button>

						<button
							type="button"
							style={!management ? { display: "none" } : undefined}
							onClick={() => void updateFromGoogle(sourceUrl)}
							disabled={loading || !canEdit}
							className="ui-button ui-button--secondary inline-flex items-center gap-2 border border-border bg-surface font-medium text-muted hover:bg-surface-elevated hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
						>
							{loading ? (
								<Loader2 size={16} className="animate-spin" />
							) : (
								<RefreshCw size={16} />
							)}
							{t("Обновить")}
						</button>

						<button
							type="button"
							disabled={!canEdit}
							style={!management ? { display: "none" } : undefined}
							onClick={() => setSourceOpen((current) => !current)}
							className="ui-button ui-button--secondary inline-flex items-center gap-2 border border-border bg-surface font-medium text-muted hover:bg-surface-elevated hover:text-foreground"
						>
							<Upload size={16} />
							{t("Источник")}
						</button>
						{headerAction}
					</div>
				</div>

				{management && canEdit && sourceOpen && (
					<div className="rounded-xl border border-border bg-surface p-4">
						<div className="mb-3 flex items-center gap-2 text-sm font-semibold">
							<FileSpreadsheet size={16} />
							{t("Google-таблица")}
						</div>

						{data && (
							<div className="mb-3 rounded-md border border-border bg-background px-3 py-2 text-xs text-muted">
								{t("Сохранено локально:")}{" "}
								{new Date(data.loadedAt).toLocaleString(localeTag())}
								{t(
									". Используйте «Обновить», когда таблица изменится. Локальные правки могут быть заменены следующим обновлением из Google-таблицы.",
								)}
							</div>
						)}

						<div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
							<input
								value={sourceUrl}
								onChange={(event) => setStoredSourceUrl(event.target.value)}
								className="ui-input border border-border bg-background outline-none focus:border-accent focus:ring-2 focus:ring-accent/25"
							/>
							<button
								type="button"
								style={!management ? { display: "none" } : undefined}
								onClick={() => void updateFromGoogle(sourceUrl)}
								disabled={loading || !sourceUrl.trim()}
								className="ui-button ui-button--primary inline-flex items-center justify-center gap-2 bg-accent font-semibold text-accent-foreground hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-60"
							>
								{loading ? (
									<Loader2 size={16} className="animate-spin" />
								) : (
									<FileSpreadsheet size={16} />
								)}
								{t("Обновить")}
							</button>
						</div>

						{error && (
							<div className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
								{error}
							</div>
						)}

						{data?.warnings.length ? (
							<div className="mt-3 space-y-1 text-xs text-amber-200">
								{data.warnings.map((warning) => (
									<div key={warning}>{warning}</div>
								))}
							</div>
						) : null}
					</div>
				)}

				<div className="grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-[minmax(16rem,1.2fr)_minmax(12rem,0.8fr)_minmax(12rem,0.8fr)_minmax(12rem,0.8fr)]">
					<div className="relative">
						<Search
							size={16}
							className="absolute left-3 top-1/2 -translate-y-1/2 text-muted"
						/>
						<input
							value={query}
							onChange={(event) => setQuery(event.target.value)}
							className="ui-input w-full border border-border bg-surface pl-10 pr-3 outline-none focus:border-accent focus:ring-2 focus:ring-accent/25"
							placeholder={t("Поиск проекта, вейджера или примечания…")}
						/>
					</div>

					<select
						aria-label={t("Проект")}
						value={selectedRule?.id ?? ""}
						onChange={(event) => {
							const nextRule = data?.rules.find(
								(rule) => rule.id === event.target.value,
							);

							setSelectedRuleId(event.target.value);
							setSelectedTableName(
								getCurrencyTableNameForRule(
									nextRule,
									data?.currencyTables ?? [],
								) ?? "",
							);
							setSelectedBaseAmount(getRuleAmount(nextRule));
						}}
						className="ui-input border border-border bg-surface outline-none focus:border-accent focus:ring-2 focus:ring-accent/25"
					>
						<option value="" disabled>
							{t("Проект")}
						</option>
						{data?.rules.map((rule) => (
							<option key={rule.id} value={rule.id}>
								{projectName(rule)}
							</option>
						))}
					</select>

					<select
						aria-label={t("Валюта")}
						value={selectedCurrency}
						onChange={(event) => setSelectedCurrency(event.target.value)}
						className="ui-input border border-border bg-surface outline-none focus:border-accent focus:ring-2 focus:ring-accent/25"
					>
						{currencies.length === 0 && <option value="">{t("Валюта")}</option>}
						{currencies.map((currency) => (
							<option key={currency} value={currency}>
								{currency}
							</option>
						))}
					</select>

					<select
						aria-label={t("Таблица валют")}
						value={selectedTableName || activeTable?.name || ""}
						onChange={(event) => setSelectedTableName(event.target.value)}
						className="ui-input border border-border bg-surface outline-none focus:border-accent focus:ring-2 focus:ring-accent/25"
					>
						<option value="" disabled>
							{t("Таблица валют")}
						</option>
						{data?.currencyTables.map((table) => (
							<option key={table.name} value={table.name}>
								{table.name}
							</option>
						))}
					</select>
				</div>

				{data?.rules.length ? (
					<>
						<div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
							<section className="min-w-0 rounded-xl border border-border bg-surface">
								<div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
									<div className="min-w-0 [overflow-wrap:anywhere]">
										<div className="font-semibold">
											{projectName(selectedRule) || t("Проект не выбран")}
										</div>
										<div className="mt-1 text-xs text-muted">
											{selectedRule?.group ?? "-"} - {activeTable?.name ?? "-"}
										</div>
									</div>

									<div className="flex flex-wrap items-center gap-2">
										{selectedRule && canEdit && (
											<button
												type="button"
												disabled={!canEdit}
												onClick={() => openEditRule(selectedRule)}
												className="ui-button ui-button--secondary inline-flex items-center gap-2 border border-border font-medium text-muted hover:bg-surface-elevated hover:text-foreground"
											>
												<Pencil size={15} />
												{t("Изменить")}
											</button>
										)}
										{quickBind && (
											<button
												type="button"
												onClick={() =>
													void copyText(
														quickBind,
														t("Правила бонуса скопированы"),
													)
												}
												className="ui-button ui-button--primary inline-flex items-center gap-2 bg-accent font-semibold text-accent-foreground hover:bg-accent/90"
											>
												<Copy size={15} />
												{t("Копировать правила")}
											</button>
										)}
									</div>
								</div>

								<div className="grid min-w-0 grid-cols-1 gap-3 p-4 md:grid-cols-2 xl:grid-cols-4">
									{RULE_COLUMNS.map((column) => {
										const rawValue = selectedRule
											? getRuleFieldValue(selectedRule, column.key)
											: "";
										const value =
											column.convert && selectedRule
												? formatRuleCurrencyAmount(
														selectedRule,
														activeTable,
														selectedCurrency,
														rawValue,
													)
												: rawValue;

										return (
											<div
												key={column.key}
												className="min-w-0 rounded-lg bg-background p-3"
											>
												<div className="mb-2 text-xs font-semibold uppercase text-muted">
													{column.label}
												</div>
												<div className="min-h-10 whitespace-pre-wrap text-sm leading-5 [overflow-wrap:anywhere]">
													{formatCell(value)}
												</div>
												{value && (
													<button
														type="button"
														onClick={() =>
															void copyText(
																value,
																t("Скопировано: {label}", {
																	label: column.label,
																}),
															)
														}
														className="ui-button ui-button--secondary ui-button--small mt-3 inline-flex items-center gap-2 border border-border text-muted hover:bg-surface-elevated hover:text-foreground"
													>
														<Copy size={13} />
														{t("Копировать")}
													</button>
												)}
											</div>
										);
									})}
								</div>
							</section>

							<section className="min-w-0 rounded-xl border border-border bg-surface">
								<div className="flex items-center gap-2 border-b border-border px-4 py-3 font-semibold">
									<Table2 size={16} />
									{t("Валюта")}
								</div>

								<div className="space-y-3 p-4">
									<select
										aria-label={t("Базовая сумма")}
										value={selectedBaseAmount}
										onChange={(event) =>
											setSelectedBaseAmount(event.target.value)
										}
										className="ui-input w-full border border-border bg-background outline-none focus:border-accent focus:ring-2 focus:ring-accent/25"
									>
										{activeTable?.rows.map((row) => (
											<option key={row.base} value={row.base}>
												{row.base}
											</option>
										))}
									</select>

									<div className="rounded-lg bg-background p-3">
										<div className="text-xs font-semibold uppercase text-muted">
											{t("Выбрано")}
										</div>
										<div className="mt-2 text-2xl font-semibold">
											{selectedAmount || "-"}
										</div>
										{selectedAmount && (
											<button
												type="button"
												onClick={() =>
													void copyText(
														selectedAmount,
														t("Значение валюты скопировано"),
													)
												}
												className="ui-button ui-button--secondary ui-button--small mt-3 inline-flex items-center gap-2 border border-border text-muted hover:bg-surface-elevated hover:text-foreground"
											>
												<Copy size={13} />
												{t("Копировать")}
											</button>
										)}
									</div>

									<div className="supportos-scroll max-h-72 overflow-auto rounded-lg border border-border">
										<table className="min-w-full text-left text-xs">
											<thead className="sticky top-0 bg-surface-elevated text-muted">
												<tr>
													<th className="px-2 py-2 font-semibold">EUR</th>
													{currencies
														.filter((currency) => currency !== "EUR")
														.map((currency) => (
															<th
																key={currency}
																className="px-2 py-2 font-semibold"
															>
																{currency}
															</th>
														))}
												</tr>
											</thead>
											<tbody className="divide-y divide-border">
												{activeTable?.rows.slice(0, 80).map((row) => (
													<tr
														key={row.base}
														className="hover:bg-surface-elevated/60"
													>
														<td className="whitespace-nowrap px-2 py-2 font-medium">
															{row.values.EUR ?? row.base}
														</td>
														{currencies
															.filter((currency) => currency !== "EUR")
															.map((currency) => (
																<td
																	key={currency}
																	className="whitespace-nowrap px-2 py-2 text-muted"
																>
																	{row.values[currency] ?? ""}
																</td>
															))}
													</tr>
												))}
											</tbody>
										</table>
									</div>
								</div>
							</section>
						</div>

						<section className="rounded-xl border border-border bg-surface">
							<div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
								<div className="font-semibold">{t("Правила бонусов")}</div>
								<div className="text-sm text-muted">
									{t("Строк:")} {filteredRules.length}
								</div>
							</div>

							<section
								aria-label={t("Таблица правил бонусов")}
								// biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be focusable so keyboard users can scroll the wide table (axe scrollable-region-focusable).
								tabIndex={0}
								className="supportos-scroll overflow-x-auto"
							>
								<table className="min-w-[72rem] text-left text-sm">
									<thead className="bg-surface-elevated text-xs uppercase tracking-wide text-muted">
										<tr>
											<th className="px-3 py-2 font-semibold">{t("Проект")}</th>
											<th className="px-3 py-2 font-semibold">{t("Группа")}</th>
											{RULE_COLUMNS.map((column) => (
												<th
													key={column.key}
													className="px-3 py-2 font-semibold"
												>
													{column.label}
												</th>
											))}
											<th className="px-3 py-2 font-semibold">
												{t("Действия")}
											</th>
										</tr>
									</thead>
									<tbody className="divide-y divide-border">
										{filteredRules.map((rule) => {
											const rowTable = getTableByName(
												data?.currencyTables ?? [],
												getCurrencyTableNameForRule(
													rule,
													data?.currencyTables ?? [],
												),
											);
											const bind = buildBonusRuleBind({
												rule,
												table: rowTable,
												currency: selectedCurrency,
											});

											return (
												<tr
													key={rule.id}
													className="align-top hover:bg-surface-elevated/60"
												>
													<td className="whitespace-nowrap px-3 py-2 font-medium">
														<button
															type="button"
															onClick={() => setSelectedRuleId(rule.id)}
															className="text-left text-foreground hover:text-accent"
														>
															{rule.site}
														</button>
													</td>
													<td className="whitespace-nowrap px-3 py-2 text-muted">
														{rule.group}
													</td>
													{RULE_COLUMNS.map((column) => {
														const rawValue = getRuleFieldValue(
															rule,
															column.key,
														);
														const value = column.convert
															? formatRuleCurrencyAmount(
																	rule,
																	rowTable,
																	selectedCurrency,
																	rawValue,
																)
															: rawValue;

														return (
															<td
																key={column.key}
																className="max-w-48 whitespace-pre-wrap px-3 py-2 text-muted"
															>
																{formatCell(value)}
															</td>
														);
													})}
													<td className="whitespace-nowrap px-3 py-2">
														<div className="ui-actions items-center flex  gap-2">
															<button
																type="button"
																disabled={!canEdit}
																onClick={() => openEditRule(rule)}
																hidden={!canEdit}
																className="ui-button ui-button--secondary ui-button--small inline-flex items-center gap-2 border border-border text-muted hover:bg-surface-elevated hover:text-foreground"
															>
																<Pencil size={13} />
																{t("Изменить")}
															</button>
															<button
																type="button"
																onClick={() =>
																	void copyText(
																		bind,
																		t("Правила проекта {site} скопированы", {
																			site: rule.site,
																		}),
																	)
																}
																className="ui-button ui-button--secondary ui-button--small inline-flex items-center gap-2 border border-border text-muted hover:bg-surface-elevated hover:text-foreground"
															>
																<Copy size={13} />
																{t("Копировать")}
															</button>
														</div>
													</td>
												</tr>
											);
										})}
									</tbody>
								</table>
							</section>
						</section>
					</>
				) : (
					<EmptyState
						icon={<Table2 size={20} />}
						title={t("Правил бонусов пока нет")}
						description={t(
							"Когда правила и таблицы валют будут загружены, здесь появятся проект, условия и расчёт суммы.",
						)}
					/>
				)}
			</div>

			{canEdit && ruleEditorOpen && (
				<div
					className="fixed inset-0 z-50 flex items-end bg-black/45 p-0 sm:items-center sm:justify-center sm:p-4"
					ref={ruleEditor}
					tabIndex={-1}
					role="dialog"
					aria-modal="true"
					aria-labelledby="bonus-rule-editor-title"
					onMouseDown={(event) => {
						if (event.currentTarget === event.target) {
							setRuleEditorOpen(false);
						}
					}}
				>
					<form
						onSubmit={submitRule}
						className="supportos-scroll flex max-h-[92vh] w-full flex-col overflow-auto rounded-t-2xl border border-border bg-surface shadow-2xl sm:max-w-3xl sm:rounded-2xl"
					>
						<div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-border bg-surface px-4 py-3">
							<div>
								<h2
									id="bonus-rule-editor-title"
									className="text-base font-semibold"
								>
									{editingRuleId
										? t("Изменить правило бонуса")
										: t("Добавить правило бонуса")}
								</h2>
								<p className="mt-1 text-xs text-muted">
									{t(
										"Сохранено локально и доступно для поиска, копирования и сопоставления валют.",
									)}
								</p>
							</div>
							<button
								type="button"
								onClick={() => setRuleEditorOpen(false)}
								className="ui-button ui-button--secondary ui-button--icon inline-flex shrink-0 items-center justify-center border border-border text-muted hover:bg-surface-elevated hover:text-foreground"
								aria-label={t("Закрыть редактор")}
							>
								<X size={16} />
							</button>
						</div>

						<div className="grid gap-3 p-4 sm:grid-cols-2">
							{RULE_FORM_FIELDS.map((field) => {
								const inputId = `bonus-rule-${field.key}`;
								const className =
									"w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/25";

								return (
									<label
										key={field.key}
										htmlFor={inputId}
										className={field.multiline ? "sm:col-span-2" : ""}
									>
										<span className="mb-1 block text-xs font-medium text-muted">
											{field.label}
										</span>
										{field.multiline ? (
											<textarea
												id={inputId}
												value={ruleDraft[field.key]}
												onChange={(event) =>
													updateRuleDraft(field.key, event.target.value)
												}
												className={`ui-input ${`${className} min-h-24 py-2`}`}
												placeholder={field.placeholder}
											/>
										) : (
											<input
												id={inputId}
												value={ruleDraft[field.key]}
												onChange={(event) =>
													updateRuleDraft(field.key, event.target.value)
												}
												className={`ui-input ${`${className} h-11`}`}
												placeholder={field.placeholder}
											/>
										)}
									</label>
								);
							})}

							{ruleFormError && (
								<div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300 sm:col-span-2">
									{ruleFormError}
								</div>
							)}
						</div>

						<div className="ui-actions items-center sticky bottom-0 flex justify-end gap-2 border-t border-border bg-surface px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
							<button
								type="button"
								onClick={() => setRuleEditorOpen(false)}
								className="ui-button ui-button--secondary inline-flex items-center border border-border font-medium text-muted hover:bg-surface-elevated hover:text-foreground"
							>
								{t("Отмена")}
							</button>
							<button
								type="submit"
								className="ui-button ui-button--primary inline-flex items-center gap-2 bg-accent font-semibold text-accent-foreground hover:bg-accent/90"
							>
								{editingRuleId ? <Pencil size={16} /> : <Plus size={16} />}
								{editingRuleId ? t("Сохранить правило") : t("Добавить правило")}
							</button>
						</div>
					</form>
				</div>
			)}
		</div>
	);
}
