import { useCallback, useEffect, useState } from "react";
import {
	type CurrencyRates,
	currencyService,
} from "@/services/currency.service";
import { useToast } from "@/shared/hooks/useToast";
import { t } from "@/shared/i18n";

/** Loads exchange rates on mount; `loadRates(true)` refreshes them on demand. */
export function useCurrencyRates() {
	const { showToast } = useToast();
	const [rates, setRates] = useState<CurrencyRates>();
	const [ratesLoading, setRatesLoading] = useState(false);
	const [ratesError, setRatesError] = useState("");

	const loadRates = useCallback(
		async (force: boolean) => {
			setRatesLoading(true);
			setRatesError("");

			try {
				const nextRates = await currencyService.getRates({ force });

				setRates(nextRates);
				if (force) {
					showToast(t("Курсы валют обновлены"));
				}
			} catch (error) {
				setRatesError(
					error instanceof Error
						? error.message
						: t("Не удалось загрузить курсы валют"),
				);
			} finally {
				setRatesLoading(false);
			}
		},
		[showToast],
	);

	useEffect(() => {
		void loadRates(false);
	}, [loadRates]);

	return { rates, ratesLoading, ratesError, loadRates };
}
