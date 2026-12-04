import { t } from "@/shared/i18n";
export function withTimeout<T>(
	request: Promise<T>,
	milliseconds = 15000,
): Promise<T> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(
			() =>
				reject(
					new Error(
						t(
							"Время ожидания истекло. Проверьте соединение и повторите попытку.",
						),
					),
				),
			milliseconds,
		);
		request.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error) => {
				clearTimeout(timer);
				reject(error);
			},
		);
	});
}
