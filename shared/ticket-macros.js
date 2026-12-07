// Ready-made team actions for a ticket: a status and a comment the person can
// edit before sending. "teams" limits a macro to some teams; without it every
// team sees it.
export const ticketMacros = [
	{
		id: 'ask_documents', name: 'Запросить документы', status: 'need_info', teams: ['kyc', 'risk', 'vip'],
		comment: 'Попросите игрока прислать документы для верификации: фото документа, удостоверяющего личность, и подтверждение адреса (не старше 3 месяцев).',
	},
	{
		id: 'ask_details', name: 'Нужно уточнение', status: 'need_info',
		comment: 'Уточните у игрока, пожалуйста: ',
	},
	{
		id: 'ask_transaction', name: 'Запросить данные платежа', status: 'need_info', teams: ['finance'],
		comment: 'Попросите игрока прислать ID транзакции, сумму, дату и скриншот из банка или платёжной системы.',
	},
	{
		id: 'in_progress', name: 'Взяли в работу', status: 'in_progress',
		comment: 'Взяли в работу, вернёмся с ответом.',
	},
	{
		id: 'escalated', name: 'Передано разработчикам', status: 'in_progress', teams: ['tech'],
		comment: 'Передали проблему разработчикам, срок ответа сообщим дополнительно.',
	},
	{
		id: 'rejected', name: 'Отклонить', status: 'rejected',
		comment: 'Запрос отклонён. Причина: ',
	},
];

export function ticketMacrosFor(team) {
	return ticketMacros.filter((macro) => !macro.teams || macro.teams.includes(team));
}
