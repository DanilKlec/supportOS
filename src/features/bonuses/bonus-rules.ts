/** Pure rule helpers for the bonus tools page: search, drafts and table columns. */
import {
	type BonusRule,
	type BonusToolsData,
	type CurrencyTable,
	DEFAULT_BONUS_TOOLS_SHEET_URL,
	normalizeBonusToolsSearch,
} from "@/services/bonus-tools.service";

export type EditableRuleField = Exclude<
	keyof BonusRule,
	"id" | "projectId" | "searchText"
>;
export type RuleDraft = Record<EditableRuleField, string>;

const EMPTY_RULE_DRAFT: RuleDraft = {
	group: "",
	site: "",
	welcomeWager: "",
	welcomeMaxWin: "",
	noDeposit: "",
	retentionWager: "",
	retentionMaxWin: "",
	events: "",
	map: "",
	note: "",
};

export const RULE_FORM_FIELDS: Array<{
	key: EditableRuleField;
	label: string;
	placeholder?: string;
	multiline?: boolean;
}> = [
	{ key: "group", label: "Группа", placeholder: "B2C / GZ / CS" },
	{ key: "site", label: "Проект", placeholder: "Название проекта" },
	{
		key: "welcomeWager",
		label: "Вейджер приветственного бонуса",
		placeholder: "35x бонус + 40x фриспины",
	},
	{
		key: "welcomeMaxWin",
		label: "Максимум приветственного бонуса / фриспинов",
		placeholder: "Максимальный выигрыш / разблокировка фриспинов",
	},
	{ key: "noDeposit", label: "Без депозита", placeholder: "50 EUR" },
	{
		key: "retentionWager",
		label: "Вейджер удержания",
		placeholder: "Вейджер для удержания",
	},
	{
		key: "retentionMaxWin",
		label: "Максимум удержания / фриспинов",
		placeholder: "Максимальный выигрыш / разблокировка фриспинов",
	},
	{
		key: "events",
		label: "События",
		placeholder: "Правила событий",
		multiline: true,
	},
	{ key: "map", label: "Карта", placeholder: "Детали карты", multiline: true },
	{
		key: "note",
		label: "Примечание",
		placeholder: "Внутреннее примечание",
		multiline: true,
	},
];

export function getRuleFieldValue(rule: BonusRule, field: keyof BonusRule) {
	const value = rule[field];

	return typeof value === "string" ? value : "";
}

export function getTableByName(tables: CurrencyTable[], name?: string) {
	return tables.find((table) => table.name === name) ?? tables[0];
}

export function getRuleAmount(rule?: BonusRule) {
	return rule?.noDeposit || "50";
}

function getRuleSearchWords(rule: BonusRule) {
	return normalizeBonusToolsSearch(
		[
			rule.group,
			rule.site,
			rule.welcomeWager,
			rule.welcomeMaxWin,
			rule.noDeposit,
			rule.retentionWager,
			rule.retentionMaxWin,
			rule.events,
			rule.map,
			rule.note,
		].join(" "),
	)
		.split(/\s+/)
		.filter(Boolean);
}

function matchesRuleToken(rule: BonusRule, token: string) {
	if (token.length <= 2) {
		const words = getRuleSearchWords(rule);
		const site = normalizeBonusToolsSearch(rule.site).replace(/\s+/g, "");
		const group = normalizeBonusToolsSearch(rule.group).replace(/\s+/g, "");

		return (
			site === token ||
			group === token ||
			words.includes(token) ||
			words.some((word) => word.length <= 4 && word.startsWith(token))
		);
	}

	return rule.searchText.includes(token);
}

export function getRuleSearchScore(rule: BonusRule, query: string) {
	const tokens = normalizeBonusToolsSearch(query).split(/\s+/).filter(Boolean);

	if (tokens.length === 0) return 0;

	const words = new Set(getRuleSearchWords(rule));
	const site = normalizeBonusToolsSearch(rule.site).replace(/\s+/g, "");

	if (!tokens.every((token) => matchesRuleToken(rule, token))) return -1;

	return tokens.reduce((score, token) => {
		if (site === token) return score + 150;
		if (words.has(token)) return score + 100;
		if (
			Array.from(words).some(
				(word) => word.length <= 4 && word.startsWith(token),
			)
		) {
			return score + 70;
		}

		return score + 10;
	}, 0);
}

function normalizeRuleIdPart(value: string) {
	return normalizeBonusToolsSearch(value).replace(/\s+/g, "-");
}

function buildEditableRuleSearchText(draft: RuleDraft) {
	return normalizeBonusToolsSearch(
		RULE_FORM_FIELDS.map((field) => draft[field.key]).join(" "),
	);
}

export function toRuleDraft(rule?: BonusRule): RuleDraft {
	if (!rule) return { ...EMPTY_RULE_DRAFT };

	return {
		group: rule.group,
		site: rule.site,
		welcomeWager: rule.welcomeWager,
		welcomeMaxWin: rule.welcomeMaxWin,
		noDeposit: rule.noDeposit,
		retentionWager: rule.retentionWager,
		retentionMaxWin: rule.retentionMaxWin,
		events: rule.events,
		map: rule.map,
		note: rule.note,
	};
}

function createRuleId(draft: RuleDraft, rules: BonusRule[]) {
	const base =
		normalizeRuleIdPart(`${draft.group}-${draft.site}`) ||
		`bonus-rule-${Date.now()}`;
	let candidate = base;
	let suffix = 2;

	while (rules.some((rule) => rule.id === candidate)) {
		candidate = `${base}-${suffix}`;
		suffix += 1;
	}

	return candidate;
}

export function createRuleFromDraft({
	draft,
	rules,
	id,
}: {
	draft: RuleDraft;
	rules: BonusRule[];
	id?: string;
}): BonusRule {
	const cleanDraft = RULE_FORM_FIELDS.reduce(
		(nextDraft, field) => {
			nextDraft[field.key] = draft[field.key].trim();

			return nextDraft;
		},
		{ ...EMPTY_RULE_DRAFT },
	);

	return {
		id: id ?? createRuleId(cleanDraft, rules),
		...cleanDraft,
		searchText: buildEditableRuleSearchText(cleanDraft),
	};
}

export function createEmptyBonusToolsData(sourceUrl: string): BonusToolsData {
	return {
		sourceUrl: sourceUrl.trim() || DEFAULT_BONUS_TOOLS_SHEET_URL,
		rules: [],
		currencyTables: [],
		loadedAt: new Date().toISOString(),
		warnings: [],
	};
}

export function formatCell(value: string) {
	return value.trim() || "-";
}

export const RULE_COLUMNS: Array<{
	key: keyof BonusRule;
	label: string;
	convert?: boolean;
}> = [
	{ key: "welcomeWager", label: "Вейджер приветственного бонуса" },
	{
		key: "welcomeMaxWin",
		label: "Максимум приветственного бонуса / фриспинов",
	},
	{ key: "noDeposit", label: "Без депозита", convert: true },
	{ key: "retentionWager", label: "Вейджер удержания" },
	{ key: "retentionMaxWin", label: "Максимум удержания / фриспинов" },
	{ key: "events", label: "События" },
	{ key: "map", label: "Карта" },
	{ key: "note", label: "Примечание" },
];
