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
		id: 'verification', name: 'Верификация', team: 'risk', priority: 'normal',
		fields: [{ id: 'documents', label: 'Документы получены', kind: 'select', options: ['Да', 'Нет', 'Частично'] }],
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
