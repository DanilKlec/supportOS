// Ticket types the agent picks from. The team decides who sees the ticket.
// Fields are filled by the agent; player data comes from the chat or letter.
export const ticketTypes = [
	{
		id: 'account_closure', name: 'Закрытие аккаунта', team: 'vip', priority: 'high',
		fields: [
			{ id: 'reason', label: 'Причина', kind: 'select', required: true,
				options: ['Самоисключение / ответственная игра', 'Не устраивает сервис', 'Создаёт новый аккаунт', 'Другое'] },
			{ id: 'balance', label: 'Баланс на счёте', kind: 'select', options: ['Нет баланса', 'Есть баланс, нужен вывод', 'Не уточнял(а)'] },
		],
	},
	{
		id: 'vip_request', name: 'Запрос для VIP-менеджера', team: 'vip', priority: 'normal',
		fields: [],
	},
	{
		id: 'verification', name: 'Верификация', team: 'kyc', priority: 'normal',
		fields: [{ id: 'documents', label: 'Документы получены', kind: 'select', options: ['Да', 'Нет', 'Частично'] }],
	},
	{
		id: 'risk_check', name: 'Проверка Risk', team: 'risk', priority: 'normal',
		fields: [
			{ id: 'reason', label: 'Причина', kind: 'select', required: true,
				options: ['Мультиаккаунт', 'Подозрительные ставки', 'Подозрительный платёж', 'Другое'] },
		],
	},
	{
		id: 'payment', name: 'Платёж / вывод', team: 'finance', priority: 'high',
		fields: [
			{ id: 'amount', label: 'Сумма и валюта', kind: 'text' },
			{ id: 'transaction', label: 'ID транзакции', kind: 'text' },
		],
	},
	{
		id: 'technical', name: 'Техническая проблема', team: 'tech', priority: 'normal',
		fields: [{ id: 'device', label: 'Устройство / браузер', kind: 'text' }],
	},
	{
		id: 'other', name: 'Другое', team: 'vip', priority: 'normal',
		fields: [],
	},
];

export const ticketStatuses = {
	new: 'Новый',
	in_progress: 'В работе',
	need_info: 'Нужна информация',
	resolved: 'Решён',
	rejected: 'Отклонён',
	closed: 'Закрыт',
};

export const ticketPriorities = { normal: 'Обычный', high: 'Высокий', urgent: 'Срочный' };

export const openTicketStatuses = ['new', 'in_progress', 'need_info'];

export function ticketType(id) {
	return ticketTypes.find((type) => type.id === id) ?? null;
}

export function ticketNumber(number) {
	return `T-${number}`;
}

// SLA per priority, in minutes: first reaction from the team and resolution.
// The clock runs around the clock; "need_info" pauses the resolution clock.
// The migration 20261205210655_ticket_sla_and_attachments.sql backfills with the same numbers.
export const ticketSla = {
	normal: { response: 240, resolve: 1440 },
	high: { response: 60, resolve: 480 },
	urgent: { response: 15, resolve: 120 },
};

/** Deadlines for a ticket created at `createdAt` with this priority, plus time already spent on pauses. */
export function ticketSlaDeadlines(priority, createdAt, pausedMs = 0) {
	const sla = ticketSla[priority] ?? ticketSla.normal;
	const start = new Date(createdAt).getTime();
	return {
		responseDueAt: new Date(start + sla.response * 60_000).toISOString(),
		resolveDueAt: new Date(start + sla.resolve * 60_000 + pausedMs).toISOString(),
	};
}

/**
 * Which SLA clock matters now for an open ticket and how much time is left.
 * Returns null for finished tickets or tickets without deadlines.
 */
export function ticketSlaState(ticket, now = Date.now()) {
	if (!openTicketStatuses.includes(ticket.status)) return null;
	if (ticket.slaPausedAt) return { kind: 'paused', dueAt: ticket.resolveDueAt ?? null, leftMs: null, level: 'paused' };
	const kind = ticket.firstResponseAt ? 'resolve' : 'response';
	const dueAt = kind === 'response' ? ticket.responseDueAt : ticket.resolveDueAt;
	if (!dueAt) return null;
	const sla = ticketSla[ticket.priority] ?? ticketSla.normal;
	const leftMs = new Date(dueAt).getTime() - now;
	const total = sla[kind] * 60_000;
	const level = leftMs < 0 ? 'breached' : leftMs <= Math.min(total * 0.25, 60 * 60_000) ? 'warning' : 'ok';
	return { kind, dueAt, leftMs, level };
}
