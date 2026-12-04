import { Link } from "@tanstack/react-router";
import { Button, Field, Select } from "@/components/ui";
import type {
	AnswerIntent,
	AnswerTone,
} from "@/services/answer-assistant.service";
import { t } from "@/shared/i18n";

export const answerLanguageCodes = [
	"ru",
	"en",
	"uk",
	"de",
	"el",
	"es",
	"pt",
	"fr",
	"it",
	"tr",
	"pl",
	"ar",
];

const languageNames = new Intl.DisplayNames(["ru"], { type: "language" });

const intents: Array<[AnswerIntent, string]> = [
	["general", t("Общая")],
	["deposit", t("Депозит")],
	["withdrawal", t("Вывод")],
	["bonus", t("Бонус")],
	["verification", t("Верификация")],
	["technical", t("Техническая проблема")],
	["sports-betting", t("Спортивные ставки")],
];

const tones: Array<[AnswerTone, string]> = [
	["neutral", t("Нейтральный")],
	["friendly", t("Дружелюбный")],
	["formal", t("Формальный")],
	["concise", t("Краткий")],
];

export function AssistantSettingsPanel({
	language,
	onLanguageChange,
	tone,
	onToneChange,
	intent,
	onIntentChange,
	aiEnabled,
	onAIEnabledChange,
	showIntegrationSettings,
}: {
	language: string;
	onLanguageChange: (language: string) => void;
	tone: AnswerTone;
	onToneChange: (tone: AnswerTone) => void;
	intent: AnswerIntent;
	onIntentChange: (intent: AnswerIntent) => void;
	aiEnabled: boolean;
	onAIEnabledChange: (enabled: boolean) => void;
	showIntegrationSettings: boolean;
}) {
	return (
		<section
			className="rounded-lg border border-border bg-background p-3"
			aria-label={t("Настройки помощника")}
		>
			<div className="mb-3 flex items-center justify-between gap-2">
				<strong className="text-sm">{t("Настройки ответа")}</strong>
				<Button
					type="button"
					size="small"
					variant={aiEnabled ? "secondary" : "ghost"}
					aria-pressed={aiEnabled}
					onClick={() => onAIEnabledChange(!aiEnabled)}
				>
					AI {aiEnabled ? t("включён") : t("выключен")}
				</Button>
			</div>
			<div className="grid min-w-0 grid-cols-2 gap-2">
				<Field label={t("Язык ответа")}>
					<Select
						value={language || "auto"}
						onChange={(event) => onLanguageChange(event.target.value)}
					>
						{language &&
							language !== "auto" &&
							!answerLanguageCodes.includes(language) && (
								<option value={language}>{language}</option>
							)}
						<option value="auto">{t("Как у клиента")}</option>
						{answerLanguageCodes.map((value) => (
							<option key={value} value={value}>
								{languageNames.of(value)}
							</option>
						))}
					</Select>
				</Field>
				<Field label={t("Тон")}>
					<Select
						value={tone}
						onChange={(event) => onToneChange(event.target.value as AnswerTone)}
					>
						{tones.map(([value, label]) => (
							<option key={value} value={value}>
								{label}
							</option>
						))}
					</Select>
				</Field>
				<Field label={t("Тема обращения")} className="col-span-2">
					<Select
						value={intent}
						onChange={(event) =>
							onIntentChange(event.target.value as AnswerIntent)
						}
					>
						{intents.map(([value, label]) => (
							<option key={value} value={value}>
								{label}
							</option>
						))}
					</Select>
				</Field>
			</div>
			{showIntegrationSettings && (
				<div className="mt-3 text-xs text-muted">
					<Link
						className="underline hover:text-foreground"
						to="/settings"
						hash="integrations-ai"
					>
						{t("Расширенные настройки")}
					</Link>
				</div>
			)}
		</section>
	);
}
