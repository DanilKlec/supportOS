import { useState } from "react";
import { authenticatedFetch } from "@/services/authenticated-fetch";
import { t } from "@/shared/i18n";
import { ErrorToast } from "@/shared/errors/error-toasts";
export function AIFeedback({
	project,
	language,
	answer,
	sourceIds,
}: {
	project?: string;
	language: string;
	answer?: string;
	sourceIds?: string[];
}) {
	const [negative, setNegative] = useState(false),
		[reason, setReason] = useState(t("Неверная информация")),
		[busy, setBusy] = useState(false),
		[sent, setSent] = useState(false),
		[error, setError] = useState("");
	const submit = async (rating: string) => {
		setBusy(true);
		setError("");
		try {
			const response = await authenticatedFetch("/api/ai/knowledge", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					action: "feedback",
					rating,
					reason,
					project,
					language,
					...(rating === "negative"
						? { answer, sourceIds: sourceIds?.slice(0, 5) ?? [] }
						: {}),
				}),
			});
			if (!response.ok) throw new Error(t("Не удалось отправить оценку"));
			setSent(true);
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setBusy(false);
		}
	};
	if (sent)
		return (
			<output className="block text-xs text-muted">
				{t("Спасибо, оценка отправлена.")}
			</output>
		);
	return (
		<div className="space-y-2">
			<div className="ui-actions items-center flex gap-2">
				<button
					type="button"
					aria-label={t("Полезный ответ AI")}
					disabled={busy}
					onClick={() => void submit("positive")}
					className="min-h-10 px-3"
				>
					👍
				</button>
				<button
					type="button"
					aria-label={t("Проблема с ответом AI")}
					disabled={busy}
					onClick={() => setNegative(!negative)}
					className="min-h-10 px-3"
				>
					👎
				</button>
			</div>
			{negative && (
				<div className="ui-actions items-center flex flex-wrap gap-2">
					<select
						aria-label={t("Причина оценки AI")}
						className="ui-input border border-border bg-background"
						value={reason}
						onChange={(e) => setReason(e.target.value)}
					>
						{[
							t("Неверная информация"),
							t("Не тот язык"),
							t("Слишком длинно"),
							t("Не учтена policy"),
							t("Не найден материал"),
							t("Другое"),
						].map((r) => (
							<option key={r}>{r}</option>
						))}
					</select>
					<button
						type="button"
						disabled={busy}
						className="min-h-10 px-3 text-sm"
						onClick={() => void submit("negative")}
					>
						{t("Отправить")}
					</button>
					<p className="text-xs text-muted">
						{t(
							"Текст ответа не сохраняется: для QC остаётся только его hash-reference.",
						)}
					</p>
				</div>
			)}
			<ErrorToast message={error} />
		</div>
	);
}
