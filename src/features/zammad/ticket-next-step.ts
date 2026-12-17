import { t } from "@/shared/i18n";
import { fullTime, shortTime, ticketWaiting } from "./ticket-format";

export type TicketStep = {
	label: string;
	detail?: string;
	title?: string;
	tone: "neutral" | "soon" | "late";
};

const precise = (value?: string | null) => {
	const parsed = value ? Date.parse(value) : NaN;
	return Number.isFinite(parsed) ? new Date(parsed) : null;
};

function withDeadline(label: string, deadline: Date, now: number): TicketStep {
	const remaining = deadline.valueOf() - now;
	return {
		label: t(label, { when: shortTime(deadline, now) }),
		title: fullTime(deadline),
		tone:
			remaining <= 0 ? "late" : remaining <= 30 * 60_000 ? "soon" : "neutral",
		detail: remaining <= 0 ? t("Срок прошёл") : undefined,
	};
}

export function zammadNextStep(
	ticket: {
		state: string;
		stateType?: string;
		owner: string | null;
		pendingUntil: string | null;
		escalationAt?: string | null;
	},
	now: number,
): TicketStep {
	const state = ticket.stateType ?? ticket.state;
	if (["closed", "merged", "removed"].includes(state))
		return { label: t("Тикет закрыт"), tone: "neutral" };
	const pending = ticketWaiting(ticket);
	if (pending) {
		const label =
			pending.kind === "close" ? "Автозакрытие: {when}" : "Напоминание: {when}";
		return pending.due
			? withDeadline(label, pending.due, now)
			: {
					label: t(
						pending.kind === "close"
							? "Ожидает автозакрытия"
							: "Отложен до напоминания",
					),
					tone: "neutral",
				};
	}
	const due = precise(ticket.escalationAt);
	if (due) return withDeadline("Срок по тикету: {when}", due, now);
	return {
		label: t(
			ticket.owner ? "Тикет в работе" : "Нужно назначить ответственного",
		),
		tone: "neutral",
	};
}

export function mailNextStep(
	state: "new" | "open" | "pending" | "closed",
	deadline: string | null | undefined,
	now: number,
): TicketStep {
	if (state === "closed")
		return { label: t("Письмо закрыто"), tone: "neutral" };
	if (state === "pending") return { label: t("Ждём игрока"), tone: "neutral" };
	const due = precise(deadline);
	return due
		? withDeadline("Ответ до {when}", due, now)
		: { label: t("Письмо в работе"), tone: "neutral" };
}

export function ticketHandoff(fields: {
	number?: string | number;
	title: string;
	project?: string | null;
	player?: string | null;
	reason?: string | null;
	status: string;
}) {
	const row = (label: string, value?: string | null) =>
		value ? `${t(label)}: ${value}` : null;
	return [
		[`${t("Тикет")}${fields.number ? ` #${fields.number}` : ""}`, fields.title]
			.filter(Boolean)
			.join(" · "),
		row("Проект", fields.project),
		row("Игрок (ID или логин)", fields.player),
		row("Причина", fields.reason === fields.title ? null : fields.reason),
		row("Статус", fields.status),
	]
		.filter(Boolean)
		.join("\n");
}
