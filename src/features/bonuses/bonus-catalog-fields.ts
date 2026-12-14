import { t } from "@/shared/i18n";

/** Bonus types from the old sheet and BonusHub. */
export const bonusTypes = [
	"No-deposit bonus",
	"Bonus on deposit",
	"промокод",
	"Achievements",
	"FREEBET",
	"FREE MONEY BET",
	"No Risk Bet",
	"VIP промо",
];

export const accrualOptions = ["Автобонус", "Ручное начисление"];

/** Condition fields in the order they are shown and edited. */
export function conditionFields() {
	return {
		review_warning: t("Проверить условия"),
		accrual: t("Тип начисления"),
		bonus_pct: t("Бонус (%)"),
		free_spins: t("Фриспины"),
		min_deposit: t("Мин. депозит"),
		wager_bonus: t("Вейджер бонуса"),
		wager_fs: t("Вейджер фриспинов"),
		max_bonus: t("Макс. сумма бонуса"),
		max_release_bonus: t("Макс. вывод с бонуса"),
		max_win_fs: t("Макс. выигрыш с фриспинов"),
		max_release_fs: t("Макс. вывод с фриспинов"),
		slot: t("Слот"),
		bet_size: t("Размер ставки"),
		extra: t("Доп. условия"),
		notes: t("Примечания"),
	};
}
export type ConditionKey = keyof ReturnType<typeof conditionFields>;

/** Fields edited in the form grid; review_warning is set by the bot, extra and notes are long texts. */
export const gridKeys: ConditionKey[] = [
	"accrual",
	"bonus_pct",
	"free_spins",
	"min_deposit",
	"wager_bonus",
	"wager_fs",
	"max_bonus",
	"max_release_bonus",
	"max_win_fs",
	"max_release_fs",
	"slot",
	"bet_size",
];
