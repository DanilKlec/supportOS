#!/usr/bin/env node
// Базовая настройка Zammad под команды поддержки: группы, адреса support+<команда>@,
// фильтры входящей почты, макросы и триггер
// для партнёров. Скрипт можно запускать повторно: существующие объекты находятся по
// имени и обновляются, лишнее не удаляется.
//
//   ZAMMAD_URL=https://zammad.example.com ZAMMAD_TOKEN=... \
//   SUPPORT_EMAIL=support@project.com PARTNER_EMAIL=partners@partner.com \
//   node deploy/zammad/setup-teams.mjs [--dry-run]
//
// Токену нужны права admin и ticket.agent.

export const TEAMS = [
	{ key: 'support', name: 'Support', alias: '', note: 'Первая линия: всё, что пришло на общий адрес',
		requests: ['Выплата', 'Депозит', 'Доступ к аккаунту', 'Бонус', 'Другое'] },
	{ key: 'kyc', name: 'KYC', alias: 'kyc', note: 'Верификация игроков',
		requests: ['Верификация', 'Документы', 'Спорт чек', 'Другое'] },
	{ key: 'risk', name: 'Risk', alias: 'risk', note: 'Проверки Risk',
		requests: ['Блокировка', 'Проверка игрока', 'Мультиаккаунт', 'Другое'] },
	{ key: 'sport', name: 'Sport', alias: 'sport', note: 'Спортивные ставки',
		requests: ['Расчёт ставки', 'Спорт чек', 'Фрибет', 'Другое'] },
	{ key: 'shift', name: 'Shift', alias: 'shift', note: 'Старшие смены: бездепы и другие запросы на рассмотрение',
		requests: ['Бездеп', 'Компенсация', 'Исключение из правил', 'Другое'] },
	{ key: 'vip', name: 'VIP', alias: 'vip', note: 'VIP-игроки; тоже рассматривает бездепы',
		requests: ['Бездеп', 'Персональный бонус', 'Лимиты', 'Другое'] },
];

export const TAGS = {
	sportCheck: 'спорт-чек',
	nodep: 'бездеп',
	nodepApproved: 'бездеп-одобрен',
	nodepRejected: 'бездеп-отказ',
	partners: 'партнёрам',
	partnersSent: 'партнёрам-отправлено',
};

/** support@project.com + risk → support+risk@project.com */
export function aliasAddress(base, alias) {
	const [local, domain] = String(base).trim().toLowerCase().split('@');
	if (!local || !domain) throw new Error(`SUPPORT_EMAIL должен быть адресом, получено: ${base}`);
	return alias ? `${local.split('+')[0]}+${alias}@${domain}` : `${local.split('+')[0]}@${domain}`;
}

const note = (body) => ({ subject: 'Макрос', body, internal: 'true' });

/**
 * Макросы. Группы указаны ключами команд; пустой список — макрос доступен везде.
 * `group` — куда переводит макрос, `state` — имя статуса.
 */
export function macroPlan() {
	const transfers = TEAMS.map((team) => ({
		name: `Передать в ${team.name}`,
		groups: TEAMS.filter((other) => other.key !== team.key).map((other) => other.key),
		group: team.key,
		owner: 'nobody',
		state: 'open',
		tags: [],
		note: `Передано в ${team.name} (#{user.fullname}). Ответственный снят, тикет ждёт в очереди команды.`,
	}));
	return [
		{
			name: 'Спорт чек',
			groups: ['kyc'],
			group: 'sport',
			owner: 'nobody',
			state: 'open',
			tags: [TAGS.sportCheck],
			note: 'KYC: у игрока есть спортивные ставки, нужна проверка спорт-команды. Передал #{user.fullname}.',
		},
		...transfers,
		...['shift', 'vip'].map((target) => ({
			name: `Бездеп: на рассмотрение ${target === 'shift' ? 'Shift' : 'VIP'}`,
			groups: TEAMS.filter((team) => team.key !== target).map((team) => team.key),
			group: target,
			owner: 'nobody',
			state: 'open',
			tags: [TAGS.nodep],
			note: `Запрос бездепа передан на рассмотрение ${target === 'shift' ? 'Shift' : 'VIP'} (#{user.fullname}, команда #{ticket.group.name}).`,
		})),
		{
			name: 'Бездеп одобрен',
			groups: ['shift', 'vip'],
			state: 'open',
			tags: [TAGS.nodepApproved],
			note: '#{user.fullname} одобрил бездеп. Начислить и ответить игроку.',
		},
		{
			name: 'Бездеп отклонён',
			groups: ['shift', 'vip'],
			state: 'open',
			tags: [TAGS.nodepRejected],
			note: '#{user.fullname} отклонил бездеп. Ответить игроку с причиной.',
		},
		{
			name: 'Передать инфо партнёрам и закрыть',
			groups: [],
			state: 'closed',
			tags: [TAGS.partners],
			note: null,
		},
	];
}

export function performFor(macro, ids) {
	const perform = {};
	if (macro.group) perform['ticket.group_id'] = { value: String(ids.groups[macro.group]) };
	if (macro.owner === 'nobody') perform['ticket.owner_id'] = { pre_condition: 'not_set', value: '' };
	if (macro.state) perform['ticket.state_id'] = { value: String(ids.states[macro.state]) };
	if (macro.tags?.length) perform['ticket.tags'] = { operator: 'add', value: macro.tags.join(', ') };
	if (macro.note) perform['article.note'] = note(macro.note);
	return perform;
}

function client(url, token, dryRun) {
	const base = url.replace(/\/+$/, '');
	async function call(method, path, body) {
		if (dryRun && method !== 'GET') {
			console.log(`  [dry-run] ${method} ${path}`);
			return { id: 0, ...body };
		}
		const response = await fetch(`${base}/api/v1${path}`, {
			method,
			headers: { Authorization: `Token token=${token}`, 'Content-Type': 'application/json' },
			body: body ? JSON.stringify(body) : undefined,
		});
		const text = await response.text();
		if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 300)}`);
		return text ? JSON.parse(text) : null;
	}
	return {
		get: (path) => call('GET', path),
		post: (path, body) => call('POST', path, body),
		put: (path, body) => call('PUT', path, body),
	};
}

const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

async function upsert(api, path, list, match, body, label) {
	const found = list.find(match);
	if (found) {
		const updated = await api.put(`${path}/${found.id}`, body);
		console.log(`  обновлено: ${label}`);
		return { ...found, ...updated };
	}
	const created = await api.post(path, body);
	console.log(`  создано: ${label}`);
	list.push(created);
	return created;
}

export async function setup({ url, token, supportEmail, partnerEmail, dryRun = false }) {
	const api = client(url, token, dryRun);
	const ids = { groups: {}, states: {} };

	console.log('Почтовый канал');
	const channels = (await api.get('/channels_email').catch(() => null))?.assets?.Channel ?? {};
	const channel = Object.values(channels).find((item) => item.area === 'Email::Account' && item.active);
	if (!channel) console.log('  почтового канала нет: адреса создаются без канала, письма с них не уйдут, пока не подключите ящик');

	console.log('Адреса');
	const addresses = await api.get('/email_addresses');
	const addressIds = {};
	for (const team of TEAMS) {
		const email = aliasAddress(supportEmail, team.alias);
		const body = { name: team.key === 'support' ? 'Поддержка' : `Поддержка ${team.name}`, email, active: true };
		if (channel) body.channel_id = channel.id;
		const saved = await upsert(api, '/email_addresses', addresses, (item) => same(item.email, email), body, email);
		addressIds[team.key] = saved.id;
	}

	console.log('Группы');
	const groups = await api.get('/groups');
	for (const team of TEAMS) {
		const saved = await upsert(
			api,
			'/groups',
			groups,
			(group) => same(group.name, team.name),
			{ name: team.name, note: team.note, active: true, email_address_id: addressIds[team.key], follow_up_possible: 'yes', follow_up_assignment: true },
			team.name,
		);
		ids.groups[team.key] = saved.id;
	}
	if (channel && channel.group_id !== ids.groups.support) {
		await api.post(`/channels_email_group/${channel.id}`, { group_id: ids.groups.support });
		console.log('  группа назначения почтового канала: Support');
	}

	console.log('Ветки писем');
	const settings = await api.get('/settings');
	const followUp = settings.find((item) => item.name === 'postmaster_follow_up_search_in');
	const wantedFollowUp = ['references', 'body', 'subject_references'];
	if (followUp && JSON.stringify(followUp.state_current?.value) !== JSON.stringify(wantedFollowUp)) {
		await api.put(`/settings/${followUp.id}`, { ...followUp, state_current: { value: wantedFollowUp } });
		console.log('  ответ игрока ищет тикет по In-Reply-To/References и номеру в тексте, а не только по теме');
	}

	console.log('Фильтры входящей почты');
	const filters = await api.get('/postmaster_filters');
	for (const team of TEAMS.filter((item) => item.alias)) {
		const email = aliasAddress(supportEmail, team.alias);
		for (const header of ['to', 'cc']) {
			const name = `${team.name}: письма на ${email} (${header})`;
			await upsert(
				api,
				'/postmaster_filters',
				filters,
				(filter) => filter.name === name,
				{
					name,
					channel: 'email',
					active: true,
					stop_after_match: true,
					match: { [header]: { operator: 'contains', value: email } },
					perform: { 'x-zammad-ticket-group_id': { value: String(ids.groups[team.key]) } },
					note: 'Создано setup-teams.mjs. Новое письмо на адрес команды сразу попадает в её группу.',
				},
				name,
			);
		}
	}

	const states = await api.get('/ticket_states');
	for (const state of states) ids.states[state.name] = state.id;

	console.log('Тип запроса (свой список у каждой команды)');
	const allRequests = [...new Set(TEAMS.flatMap((team) => team.requests))];
	const attributes = await api.get('/object_manager_attributes');
	const attribute = {
		object: 'Ticket',
		name: 'request_type',
		display: 'Тип запроса',
		active: true,
		editable: true,
		data_type: 'select',
		data_option: { options: Object.fromEntries(allRequests.map((item) => [item, item])), default: '', null: true, nulloption: true, translate: false, maxlength: 255 },
		screens: { create_middle: { 'ticket.agent': { shown: true, required: false } }, edit: { 'ticket.agent': { shown: true, required: false } } },
		position: 1500,
	};
	const existing = attributes.find((item) => item.object === 'Ticket' && item.name === 'request_type');
	const changed = !existing || JSON.stringify(Object.keys(existing.data_option?.options ?? {}).sort()) !== JSON.stringify([...allRequests].sort());
	if (changed) {
		await upsert(api, '/object_manager_attributes', attributes, (item) => item === existing, attribute, 'поле «Тип запроса»');
		await api.post('/object_manager_attributes_execute_migrations', {});
	}
	const workflows = await api.get('/core_workflows');
	for (const team of TEAMS) {
		const name = `Тип запроса: ${team.name}`;
		await upsert(
			api,
			'/core_workflows',
			workflows,
			(item) => item.name === name,
			{
				name,
				object: 'Ticket',
				preferences: { screen: ['create_middle', 'edit'] },
				condition_saved: {},
				condition_selected: { 'ticket.group_id': { operator: 'is', value: [String(ids.groups[team.key])] } },
				perform: { 'ticket.request_type': { operator: 'set_fixed_to', set_fixed_to: ['', ...team.requests] } },
				stop_after_match: false,
				changeable: true,
				priority: 600,
				active: true,
			},
			name,
		);
	}

	console.log('Макросы');
	const macros = await api.get('/macros');
	for (const macro of macroPlan()) {
		const perform = performFor(macro, ids);
		await upsert(
			api,
			'/macros',
			macros,
			(item) => item.name === macro.name,
			{
				name: macro.name,
				perform,
				group_ids: macro.groups.map((key) => ids.groups[key]),
				ux_flow_next_up: 'next_task',
				active: true,
				note: 'Создано setup-teams.mjs',
			},
			macro.name,
		);
	}

	const triggers = await api.get('/triggers');
	const autoReply = triggers.find((trigger) => trigger.name === 'auto reply (on new tickets)');
	const autoReplyBody =
		'<div>Здравствуйте!</div><br><div>Ваше обращение <b>(#{config.ticket_hook}#{ticket.number})</b> получено. Мы ответим в ближайшее время.</div><br><div>Чтобы дополнить обращение, просто ответьте на это письмо.</div><br><div>Служба поддержки</div>';
	if (autoReply?.perform?.['notification.email'] && autoReply.perform['notification.email'].body !== autoReplyBody) {
		await api.put(`/triggers/${autoReply.id}`, {
			...autoReply,
			perform: {
				...autoReply.perform,
				'notification.email': {
					...autoReply.perform['notification.email'],
					subject: 'Мы получили ваше обращение (#{ticket.title})',
					body: autoReplyBody,
				},
			},
		});
		console.log('Автоответ на новые письма переведён на русский');
	}

	console.log('Партнёры');
	if (!partnerEmail) {
		console.log('  PARTNER_EMAIL не задан: триггер для партнёров не создан');
	} else {
		const found = await api.get(`/users/search?query=${encodeURIComponent(`email:${partnerEmail}`)}&limit=5`);
		const partner =
			found.find((user) => same(user.email, partnerEmail)) ??
			(await api.post('/users', { firstname: 'Партнёры', lastname: '', email: partnerEmail, roles: ['Customer'], note: 'Получатель макроса «Передать инфо партнёрам»' }));
		await upsert(
			api,
			'/triggers',
			triggers,
			(trigger) => trigger.name === 'Партнёрам: отправить письмо',
			{
				name: 'Партнёрам: отправить письмо',
				condition: { 'ticket.tags': { operator: 'contains one', value: TAGS.partners } },
				perform: {
					'notification.email': {
						recipient: [`userid_${partner.id}`],
						subject: 'Информация по игроку #{ticket.customer.email} [Ticket##{ticket.number}]',
						body: 'Здравствуйте!<br><br>#{article.body_as_html}<br><br>Игрок: #{ticket.customer.fullname} (#{ticket.customer.email})<br>Тикет: #{ticket.number}, команда #{ticket.group.name}<br>Передал: #{ticket.updated_by.fullname}',
						internal: 'false',
						include_attachments: 'false',
					},
					'ticket.tags': { operator: 'remove', value: TAGS.partners },
				},
				activator: 'action',
				execution_condition_mode: 'always',
				active: true,
				note: 'Создано setup-teams.mjs. Отправляет последнюю заметку агента партнёрам и снимает тег.',
			},
			'триггер «Партнёрам: отправить письмо»',
		);
	}
	return ids;
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const url = process.env.ZAMMAD_URL;
	const token = process.env.ZAMMAD_TOKEN;
	const supportEmail = process.env.SUPPORT_EMAIL;
	if (!url || !token || !supportEmail) {
		console.error('Нужны ZAMMAD_URL, ZAMMAD_TOKEN и SUPPORT_EMAIL (и по желанию PARTNER_EMAIL)');
		process.exit(1);
	}
	setup({ url, token, supportEmail, partnerEmail: process.env.PARTNER_EMAIL, dryRun: process.argv.includes('--dry-run') })
		.then(() => console.log('Готово'))
		.catch((error) => {
			console.error(error.message);
			process.exit(1);
		});
}
