import { localeTag, t } from "@/shared/i18n";

export function displayDate(value: string) {
	const date = new Date(`${value}T00:00:00Z`);
	return Number.isNaN(date.getTime())
		? value
		: new Intl.DateTimeFormat(localeTag(), {
				dateStyle: "medium",
				timeZone: "UTC",
			}).format(date);
}

export function displayPeriod(start: string | null, end: string | null) {
	if (start && end) return `${displayDate(start)} – ${displayDate(end)}`;
	if (start) return t("С {date}", { date: displayDate(start) });
	if (end) return t("До {date}", { date: displayDate(end) });
	return t("Бессрочно");
}
