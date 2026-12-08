/** Zammad connection and team productivity. */
export const productivity: Record<string, string> = {
	"Zammad временно недоступен.": "Zammad is temporarily unavailable.",
	"Zammad ещё не подключён": "Zammad is not connected yet",
	"Zammad подключён как {agent}. Групп: {groups}.":
		"Zammad connected as {agent}. Groups: {groups}.",
	"{day}, {hour}:00 — ответов: {count}": "{day}, {hour}:00 — replies: {count}",
	"{value} д": "{value} d",
	"Агенты Zammad без аккаунта SupportOS с той же почтой: {people}. Их работа видна в статистике, но тикеты в SupportOS они не увидят.":
		"Zammad agents without a SupportOS account with the same email: {people}. Their work shows in the statistics, but they won't see tickets in SupportOS.",
	"Вебхук приносит изменения сразу. Без него тикеты обновляются раз в пару минут, когда кто-то открывает Zammad в SupportOS. В Zammad: Управление → Вебхук, вставьте адрес и секрет подписи (HMAC). Затем Управление → Триггеры: «Действие: создано или обновлено», условие «Тикет: статус — любой», в «Выполнить» выберите этот вебхук.":
		"The webhook brings changes instantly. Without it, tickets refresh every couple of minutes when someone opens Zammad in SupportOS. In Zammad: Manage → Webhook, paste the address and the signing secret (HMAC). Then Manage → Triggers: “Action: created or updated”, condition “Ticket: state — any”, and pick this webhook under “Execute”.",
	"Внутренних заметок": "Internal notes",
	Вс: "Sun",
	Пн: "Mon",
	Вт: "Tue",
	Ср: "Wed",
	Чт: "Thu",
	Пт: "Fri",
	Сб: "Sat",
	"Вставьте токен из Zammad": "Paste the token from Zammad",
	"Группы появятся после проверки подключения.":
		"Groups appear after the connection check.",
	День: "Day",
	"За этот период работы нет.": "No work in this period.",
	"Загружаем настройки Zammad…": "Loading Zammad settings…",
	"Загружаем тикеты Zammad…": "Loading Zammad tickets…",
	"Загружаем тикеты…": "Loading tickets…",
	"Команды перенесены: новых групп {groups}, новых агентов {created}, обновлено доступов {updated}.":
		"Teams copied: {groups} new groups, {created} new agents, {updated} access updates.",
	"Команды настраиваются в SupportOS. Каждая команда — группа в Zammad, её участники становятся агентами этой группы. Это происходит само раз в 10 минут, кнопка запускает сразу. Группу без команды можно связать с командой вручную.":
		"Teams are set up in SupportOS. Every team is a Zammad group, and its members become agents of that group. This runs by itself every 10 minutes; the button runs it now. A group without a team can be linked to a team by hand.",
	"Перенести команды в Zammad": "Copy teams to Zammad",
	"Группа «{name}» добавлена в Zammad.": "Group “{name}” added to Zammad.",
	"Группа «{name}» удалена из Zammad.": "Group “{name}” deleted from Zammad.",
	"Zammad не дал удалить группу «{name}», поэтому она выключена. Причина: {reason}":
		"Zammad wouldn't delete group “{name}”, so it is switched off. Reason: {reason}",
	"Удалить группу «{name}» из Zammad?": "Delete group “{name}” from Zammad?",
	"Если Zammad не даст удалить группу, например из-за тикетов в ней, группа будет выключена.":
		"If Zammad won't delete the group, for example because it has tickets, the group is switched off.",
	"Удалить группу": "Delete group",
	"Группа команды «{name}» удаляется вместе с командой":
		"The group of team “{name}” is deleted together with the team",
	"Название новой группы": "New group name",
	"Новая группа": "New group",
	"Команда для новой группы": "Team for the new group",
	"Без команды": "No team",
	"Добавить группу": "Add group",
	"Не всё получилось:": "Some things failed:",
	"Закрыто тикетов": "Tickets closed",
	"Итоги периода": "Period totals",
	"Когда отвечаем": "When we reply",
	"Команда для группы {group}": "Team for group {group}",
	"Медиана времени до первого ответа": "Median time to first reply",
	"Медиана времени от создания до закрытия":
		"Median time from creation to close",
	"Нарушений SLA": "SLA breaches",
	"Не подключено": "Not connected",
	"Не удалось загрузить настройки Zammad": "Couldn't load Zammad settings",
	"Не удалось посчитать статистику": "Couldn't calculate statistics",
	"Обновлено тикетов {count}. Остальные догрузятся при следующей синхронизации.":
		"Updated {count} tickets. The rest will load on the next sync.",
	"Ответов клиентам": "Replies to customers",
	"Ответы по часам": "Replies by hour",
	Ответы: "Replies",
	"Открыто сейчас": "Open now",
	"Открытых тикетов на нём сейчас": "Open tickets assigned now",
	"Первый ответ, медиана": "First reply, median",
	Переоткрыто: "Reopened",
	"По дням": "By day",
	"Подключено · синхронизация {when}": "Connected · synced {when}",
	Подключено: "Connected",
	"Подключить и проверить": "Connect and check",
	"Продуктивность команды": "Team productivity",
	Продуктивность: "Productivity",
	"Прошлый период: {value}": "Previous period: {value}",
	Решение: "Resolution",
	"Решение, медиана": "Resolution, median",
	"Свяжите группы Zammad с командами в админке, чтобы видеть статистику по командам.":
		"Link Zammad groups to teams in the admin panel to see team statistics.",
	Сегодня: "Today",
	"Синхронизация готова: обновлено тикетов {count}.":
		"Sync finished: {count} tickets updated.",
	"Синхронизировано {when}": "Synced {when}",
	"Синхронизировать сейчас": "Sync now",
	"Скопировать секрет": "Copy secret",
	"Скопируйте секрет сейчас: после обновления страницы он больше не покажется. Старый секрет уже не действует.":
		"Copy the secret now: it won't be shown again after a reload. The old secret no longer works.",
	"Создано и закрыто тикетов по дням": "Tickets created and closed per day",
	"Создать новый секрет": "Create a new secret",
	"Создать секрет": "Create secret",
	"Сотрудник видит тикеты тех групп Zammad, которые связаны с его командами в SupportOS. Статистика по командам считается по этим связям.":
		"Staff see tickets of the Zammad groups linked to their SupportOS teams. Team statistics use these links.",
	Сотрудники: "Staff",
	"Сохранить и проверить": "Save and check",
	"Сохранён. Введите новый, чтобы заменить":
		"Saved. Enter a new one to replace it",
	"Статистика считается по тикетам Zammad. Подключите его в админке, раздел «Zammad», и данные появятся после первой синхронизации.":
		"Statistics are based on Zammad tickets. Connect Zammad in the admin panel (Zammad section) and data appears after the first sync.",
	"Считаем статистику…": "Calculating statistics…",
	"Тикетов закрыто за период": "Tickets closed in the period",
	"Тикетов с нарушенным SLA": "Tickets with a breached SLA",
	Тикетов: "Tickets",
	"Тикетов, где был ответ или заметка": "Tickets with a reply or note",
	"Тикетов, открытых снова после закрытия": "Tickets reopened after closing",
	"Тикеты Zammad · обновлено {when}": "Zammad tickets · updated {when}",
	"Тикеты Zammad открываются в разделе «Zammad»: доска и список, переписка с клиентом, заметки, статусы. Копия тикетов хранится в SupportOS, по ней считается статистика продуктивности.":
		"Zammad tickets open in the Zammad section: board and list, customer conversation, notes, states. A copy of the tickets is kept in SupportOS and productivity statistics are counted from it.",
	"Тикеты Zammad": "Zammad tickets",
	"Токен создаётся в Zammad: аватар → Профиль → Токен доступа. Нужны права ticket.agent, admin.user и admin.group. Токен хранится на сервере в зашифрованном виде и в браузер не возвращается.":
		"Create the token in Zammad: avatar → Profile → Token Access. It needs ticket.agent, admin.user and admin.group. The token is stored encrypted on the server and never sent back to the browser.",
	Триггер: "Trigger",
	"без владельца: {count}": "unassigned: {count}",
	"в прошлом периоде 0": "0 in previous period",
	выключена: "inactive",
	"как раньше": "no change",
	"создано {created}, закрыто {closed}, ответов {replies}":
		"created {created}, closed {closed}, replies {replies}",
};
