import { localeTag, t, tv } from "@/shared/i18n";

/** Friendly labels for the built-in states; keep custom team wording. */
export function ticketStateLabel(state: { id: string; name: string }) {
	if (state.id === "pending reminder") return t("До напоминания");
	if (state.id === "pending close") return t("До автозакрытия");
	return tv(state.name);
}

/** A scheduled Zammad action, not an inference about who owes a reply. */
export function ticketWaiting(ticket: {
	state: string;
	stateType?: string;
	pendingUntil: string | null;
}) {
	const state = ticket.stateType ?? ticket.state;
	if (state !== "pending reminder" && state !== "pending close") return null;
	const timestamp = ticket.pendingUntil ? Date.parse(ticket.pendingUntil) : NaN;
	return {
		kind:
			state === "pending close" ? ("close" as const) : ("reminder" as const),
		due: Number.isFinite(timestamp) ? new Date(timestamp) : null,
	};
}

const dayKey = (date: Date) =>
	`${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

/** The full date and time in the agent's own time zone, for a hint on hover. */
export function fullTime(at: string | Date): string {
	const date = typeof at === "string" ? new Date(at) : at;
	if (Number.isNaN(date.getTime())) return String(at);
	return date.toLocaleString(localeTag(), {
		day: "numeric",
		month: "long",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

/** "today, 07:40", "yesterday, 07:40" or "15 Jan, 07:40" in the agent's own time zone. */
export function shortTime(at: string | Date, now = Date.now()): string {
	const date = typeof at === "string" ? new Date(at) : at;
	if (Number.isNaN(date.getTime())) return String(at);
	const time = date.toLocaleTimeString(localeTag(), {
		hour: "2-digit",
		minute: "2-digit",
	});
	const today = new Date(now);
	const yesterday = new Date(now - 86_400_000);
	if (dayKey(date) === dayKey(today)) return t("сегодня, {time}", { time });
	if (dayKey(date) === dayKey(yesterday)) return t("вчера, {time}", { time });
	const day = date.toLocaleDateString(localeTag(), {
		day: "numeric",
		month: "short",
		...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
	});
	return `${day}, ${time}`;
}

/** "dd.mm.yyyy, hh:mm UTC" as SupportOS writes it into the ticket's notes. */
export function parseNoteTime(text: string): Date | null {
	const match = /^(\d{2})\.(\d{2})\.(\d{4}),\s*(\d{2}):(\d{2})\s*UTC$/.exec(
		text.trim(),
	);
	if (!match) return null;
	const [, day, month, year, hour, minute] = match.map(Number);
	return new Date(Date.UTC(year, month - 1, day, hour, minute));
}

/** "ru" → "Русский" in the agent's language; anything unknown stays as it is. */
export function languageName(code: string): string {
	const value = code.trim();
	if (!/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(value)) return value;
	try {
		const name = new Intl.DisplayNames([localeTag()], { type: "language" }).of(
			value,
		);
		if (!name || name === value) return value;
		return name.charAt(0).toLocaleUpperCase(localeTag()) + name.slice(1);
	} catch {
		return value;
	}
}
