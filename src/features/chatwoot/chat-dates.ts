import { localeTag } from "@/shared/i18n";
export function dateLabel(timestamp?: number) {
	if (!timestamp) return "";
	return new Date(timestampMs(timestamp)).toLocaleTimeString(localeTag(), {
		hour: "2-digit",
		minute: "2-digit",
	});
}

export function timestampMs(timestamp: number) {
	const numeric = Number(timestamp);
	if (!Number.isFinite(numeric)) return Date.parse(String(timestamp));
	return numeric > 1e12 ? numeric : numeric * 1000;
}
