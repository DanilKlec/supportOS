/** Zammad integration preview. */
export const zammad: Record<string, string> = {
	"Превью: подключение Zammad, группы, синхронизация и вебхук.":
		"Preview: Zammad connection, groups, sync and webhook.",
	"только что": "just now",
	Чат: "Chat",
	"{count} мин": "{count} min",
	"{count} ч": "{count} h",
	"{count} д": "{count} d",
	"закрытие · {time}": "closes · {time}",
	"напомнит · {time}": "reminder · {time}",
	"SLA · {time}": "SLA · {time}",
	"Сообщений: {count}": "Messages: {count}",
	"Веб-форма": "Web form",
	"закроется {when}": "closes {when}",
	"напомнит {when}": "reminds {when}",
	"эскалация {when}": "escalated {when}",
	"Перетащите тикет сюда": "Drop a ticket here",
	Клиент: "Customer",
	Владелец: "Owner",
	"внутренняя заметка": "internal note",
	"Тип сообщения": "Message type",
	"Ответ клиенту · {channel}": "Reply to customer · {channel}",
	"Клиенту отвечают в почте или чате SupportOS":
		"Customers are answered in SupportOS mail or chat",
	"Ответить клиенту в чате": "Reply to the customer in the chat",
	"Ответить клиенту в почте": "Reply to the customer in mail",
	"Этот сотрудник не состоит в команде тикета. Добавьте его в команду или выберите другого.":
		"This person is not on the ticket's team. Add them to the team or pick someone else.",
	"Текст сообщения": "Message text",
	"Заметку увидят только агенты": "Only agents will see the note",
	"Ответ уйдёт клиенту через Zammad":
		"The reply goes to the customer via Zammad",
	"Статус после отправки": "Status after sending",
	"Статус не менять": "Keep status",
	"Убрать тег": "Remove tag",
	"+ тег": "+ tag",
	"Игрок в SupportOS": "Player in SupportOS",
	Сегмент: "Segment",
	Баланс: "Balance",
	"Связан с тикетом SupportOS {ticket}": "Linked to SupportOS ticket {ticket}",
	"Найден по email клиента": "Found by the customer's email",
	"Игрок с таким email не найден. Можно привязать вручную по логину.":
		"No player with this email. You can link one by login.",
	"Новый тикет в Zammad": "New Zammad ticket",
	"Отправить письмо клиенту": "Send an email to the customer",
	"Имя клиента": "Customer name",
	"Первое письмо клиенту": "First email to the customer",
	"Zammad не подключён: тикеты и сообщения придуманы для показа":
		"Zammad is not connected: tickets and messages are made up for the demo",
	Превью: "Preview",
	"Поиск тикетов Zammad": "Search Zammad tickets",
	"Номер, тема, клиент, логин, тег": "Number, subject, customer, login, tag",
	"Все группы": "All groups",
	Вид: "View",
	Доска: "Board",
	"Обзоры Zammad": "Zammad overviews",
	Обзоры: "Overviews",
	"Вернуть придуманные тикеты к началу": "Reset the demo tickets",
	"Сбросить демо": "Reset demo",
	"В этом обзоре с такими фильтрами ничего не нашлось.":
		"Nothing matches these filters in this overview.",
	"Zammad — тикеты и почта поддержки": "Zammad — support tickets and email",
	"Тикеты Zammad открываются в разделе «Zammad»: доска и список, переписка с клиентом, заметки, статусы. Клиент Zammad связывается с игроком SupportOS по email, изменения из Zammad приходят по вебхуку.":
		"Zammad tickets open in the Zammad section: board and list, customer conversation, notes, statuses. A Zammad customer is matched to a SupportOS player by email, and changes from Zammad arrive by webhook.",
	Подключение: "Connection",
	"Подключено как {agent}": "Connected as {agent}",
	"Адрес Zammad": "Zammad address",
	"Токен доступа": "Access token",
	"Токен создаётся в Zammad: Профиль → Токен доступа, у отдельного пользователя-агента с правами ticket.agent на нужные группы. Токен хранится на сервере и в браузер не отдаётся.":
		"Create the token in Zammad: Profile → Token Access, for a separate agent user with ticket.agent on the needed groups. The token stays on the server and is never sent to the browser.",
	"Zammad {version} · групп: {groups} · проверено {when}":
		"Zammad {version} · groups: {groups} · checked {when}",
	"Группы и команды": "Groups and teams",
	"Сотрудник видит тикеты тех групп Zammad, которые связаны с его командами в SupportOS.":
		"Staff see tickets of the Zammad groups linked to their SupportOS teams.",
	"Группа Zammad": "Zammad group",
	"Группа Zammad для команды {team}": "Zammad group for team {team}",
	"Не связывать": "Don't link",
	Синхронизация: "Sync",
	"Что синхронизировать": "What to sync",
	"Тикеты, статусы, приоритеты и владельцы":
		"Tickets, states, priorities and owners",
	"Сообщения клиентов и ответы агентов": "Customer messages and agent replies",
	"Внутренние заметки": "Internal notes",
	"Искать игрока SupportOS по email клиента":
		"Find the SupportOS player by the customer's email",
	"Уведомлять о новых и эскалированных тикетах":
		"Notify about new and escalated tickets",
	Вебхук: "Webhook",
	"Вебхук из Zammad": "Webhook from Zammad",
	"последнее событие {when}": "last event {when}",
	"В Zammad: Управление → Вебхук — вставьте адрес и секрет подписи. Затем Управление → Триггеры: триггер «при создании и изменении тикета» с действием «Вебхук». SupportOS проверяет подпись X-Hub-Signature каждого события.":
		"In Zammad: Manage → Webhook — paste the address and signature secret. Then Manage → Triggers: a trigger on ticket create and update with the Webhook action. SupportOS checks each event's X-Hub-Signature.",
	"Адрес для Zammad": "Address for Zammad",
	"Скопировать адрес": "Copy address",
	"Секрет подписи": "Signature secret",
	Когда: "When",
	Куда: "Direction",
	"из Zammad": "from Zammad",
	"в Zammad": "to Zammad",
	"Это превью: настройки не сохраняются.":
		"This is a preview: settings are not saved.",
	"Загружаем макросы…": "Loading macros…",
	"Макросы сейчас не загрузились.": "Macros did not load.",
	"Для этой команды макросов нет": "No macros for this team",
	"Найти макрос": "Find a macro",
	"Создал тикет": "Created the ticket",
	"Тег «{tag}» добавлен": "Tag “{tag}” added",
	"Тег «{tag}» снят": "Tag “{tag}” removed",
	"не задано": "not set",
	"История сейчас не загрузилась.": "History did not load.",
	"Изменений пока нет": "No changes yet",
	"Вид тикета": "Ticket view",
	"Тип запроса": "Request type",
	макрос: "macro",
	правило: "rule",
	"фильтр почты": "mail filter",
	планировщик: "scheduler",
	"Загружаем историю…": "Loading history…",
	"Макрос применён": "Macro applied",
	"Сообщение команде": "Message to the team",
	"Быстрый запрос": "Quick request",
	"Тикет сразу уйдёт команде {team}.":
		"The ticket goes straight to the {team} team.",
	"После создания тикета сработает макрос «{name}».":
		"The macro “{name}” runs once the ticket is created.",
	"Фоновое обновление не запущено: выполните миграцию 20261217090000_work_background.sql. Пока экраны обновляются сами, медленнее.":
		"Background updates are not running: run migration 20261217090000_work_background.sql. Until then screens refresh on their own, more slowly.",
	"Фоновое обновление почты и тикетов работает · {when}":
		"Background updates for mail and tickets are running · {when}",
	"Фоновое обновление работает с ошибками · {when}. Подробности в журнале функций Vercel.":
		"Background updates are running with errors · {when}. See the Vercel function log for details.",
	"Фоновое обновление остановилось · {when}. Экраны обновляются сами, медленнее.":
		"Background updates stopped · {when}. Screens refresh on their own, more slowly.",
	"Бэк-офис":
		"Back office",
	"Бэк-офис не подключён: показаны примерные данные. Подключение описано в docs/backoffice.md.":
		"The back office is not connected: sample figures are shown. See docs/backoffice.md to connect it.",
	"Демо":
		"Demo",
	"Не удалось получить данные игрока.":
		"Could not load the player's data.",
	"Игрок не найден в бэк-офисе.":
		"Player not found in the back office.",
	"Бонусный":
		"Bonus",
	"Вывод ждёт":
		"Withdrawal waiting",
	"до {when}":
		"until {when}",
	"Отыграно {done} из {total}":
		"Wagered {done} of {total}",
	"Последние платежи":
		"Recent payments",
	"Верифицирован":
		"Verified",
	"На проверке":
		"Under review",
	"Отклонён":
		"Rejected",
	"Не начат":
		"Not started",
	"В обработке":
		"Processing",
	"Успешно":
		"Successful",
	"Бонусная активность на проверке":
		"Bonus activity under review",
	"Моя работа":
		"My work",
	"{n} мин":
		"{n} min",
	"{n} ч":
		"{n} h",
	"{n} дн":
		"{n} d",
	"Чаты, письма и тикеты в одном списке: сначала то, где ход за нами и ждут дольше.":
		"Chats, letters and tickets in one list: what waits on us, longest wait first.",
	"Взять следующий · {count}":
		"Take next · {count}",
	"Свободных нет":
		"Nothing free",
	"Сводка":
		"Summary",
	"Сейчас на вас ничего не висит.":
		"Nothing is waiting on you right now.",
	"Свободные в очереди":
		"Free in the queue",
	"Очередь пуста.":
		"The queue is empty.",
	"Ход за нами":
		"Our move",
};
