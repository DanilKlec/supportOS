/** Plane integration preview. */
export const plane: Record<string, string> = {
	"Превью: задачи для разработчиков из тикетов и обратная синхронизация.":
		"Preview: developer tasks from tickets with sync back.",
	"Ничего не менять": "Change nothing",
	"Поставить SLA тикета на паузу": "Pause the ticket SLA",
	"Тикет «В работе»": "Ticket “In progress”",
	"Напомнить отметить тикет решённым": "Remind to mark the ticket resolved",
	"Сразу отметить тикет решённым": "Mark the ticket resolved right away",
	"Вернуть тикет в работу с комментарием":
		"Return the ticket to work with a comment",
	"Это превью: настройки не сохраняются.":
		"This is a preview: settings are not saved.",
	"Plane — задачи для разработчиков": "Plane — tasks for developers",
	"Plane не подключён: задачи и ответы придуманы для показа":
		"Plane is not connected: tasks and replies are made up for the demo",
	Превью: "Preview",
	"Сотрудник поддержки создаёт из тикета задачу в Plane или привязывает существующую. Статус задачи и ответы разработчиков приходят обратно в тикет, комментарии из тикета уходят в задачу.":
		"A support agent creates a Plane task from a ticket or links an existing one. The task status and developer replies come back to the ticket, and ticket comments go to the task.",
	Подключение: "Connection",
	"Подключено как {bot}": "Connected as {bot}",
	"Где Plane": "Plane location",
	"Свой сервер Plane": "Self-hosted Plane",
	"Адрес сервера": "Server address",
	"Workspace (slug из адреса)": "Workspace (slug from the URL)",
	"Ключ создаётся в Plane: Profile settings → Personal Access Tokens, лучше от отдельного пользователя-бота. Ключ хранится на сервере и в браузер не отдаётся.":
		"Create the key in Plane: Profile settings → Personal Access Tokens, preferably for a separate bot user. The key stays on the server and is never sent to the browser.",
	"{workspace} · проектов: {count} · проверено {when}":
		"{workspace} · projects: {count} · checked {when}",
	"Куда уходят задачи": "Where tasks go",
	"Проект Plane подставляется по команде тикета, сотрудник может выбрать другой.":
		"The Plane project follows the ticket's team; the agent can pick another.",
	"Команда тикета": "Ticket team",
	"Проект Plane": "Plane project",
	"Метки по умолчанию": "Default labels",
	"Проект Plane для команды {team}": "Plane project for team {team}",
	Статусы: "Statuses",
	"Что делать с тикетом, когда меняется задача":
		"What happens to the ticket when the task changes",
	"Статус задачи в Plane": "Task status in Plane",
	"Тикет в SupportOS": "Ticket in SupportOS",
	"Сопоставление идёт по группе статуса Plane, поэтому свои статусы проекта (например, «QA») тоже попадут в нужную строку.":
		"Matching uses the Plane state group, so a project's own states (such as “QA”) land in the right row too.",
	Вебхук: "Webhook",
	"Вебхук из Plane": "Webhook from Plane",
	"последнее событие {when}": "last event {when}",
	"В Plane: Workspace settings → Webhooks → Add webhook. Вставьте адрес, отметьте события задач и комментариев, секрет из Plane вставьте сюда — по нему SupportOS проверяет подпись каждого события.":
		"In Plane: Workspace settings → Webhooks → Add webhook. Paste the address, select task and comment events, and paste Plane's secret here: SupportOS checks each event's signature with it.",
	"Адрес для Plane": "Address for Plane",
	"Скопировать адрес": "Copy address",
	"Секрет вебхука": "Webhook secret",
	"Задачи: изменения статуса и исполнителя":
		"Tasks: status and assignee changes",
	"Комментарии к задачам": "Task comments",
	"Удаление и архив задач": "Task deletion and archive",
	Когда: "When",
	Задача: "Task",
	"Что сделал SupportOS": "What SupportOS did",
	"только что": "just now",
	"Задача в Plane: {state}": "Plane task: {state}",
	"Задача в Plane": "Plane task",
	"Нужна помощь разработчиков? Создайте задачу в Plane — её статус и ответы команды будут видны прямо здесь.":
		"Need developers? Create a Plane task — its status and the team's replies will show right here.",
	"Ключ задачи в Plane": "Plane task key",
	Привязать: "Link",
	"Создать задачу": "Create task",
	"Привязать существующую": "Link existing",
	"обновлена {when}": "updated {when}",
	"синхронизировано {when}": "synced {when}",
	"Задача закрыта, тикет уже решён.":
		"Task closed, the ticket is already resolved.",
	"Разработчики закрыли задачу. Сообщите игроку итог и отметьте тикет решённым.":
		"Developers closed the task. Tell the player the outcome and mark the ticket resolved.",
	"Переписка с разработчиками": "Conversation with developers",
	"Комментариев пока нет.": "No comments yet.",
	"Комментарий в задачу Plane": "Comment to the Plane task",
	"Написать разработчикам…": "Write to developers…",
	"Отправить в Plane": "Send to Plane",
	"В превью: так будет выглядеть изменение, пришедшее из Plane по вебхуку":
		"Preview: this is how a change arriving from Plane by webhook will look",
	"Имитировать ответ из Plane": "Simulate a reply from Plane",
	Отвязать: "Unlink",
	"Новая задача в Plane": "New Plane task",
	"по команде тикета": "by ticket team",
	"Исполнитель в Plane": "Assignee in Plane",
	"Не назначать — разберёт тимлид":
		"Leave unassigned — the team lead will triage",
	Метки: "Labels",
	"Показывать переписку в тикете и отправлять комментарии в Plane":
		"Show the conversation in the ticket and send comments to Plane",
	"Когда задача станет Done — напомнить отметить тикет решённым":
		"When the task is Done, remind to mark the ticket resolved",
	"Передать email игрока разработчикам":
		"Share the player's email with developers",
	"Файлы тикета, пароли и документы игрока в Plane не уходят. Задача получит ссылку на тикет и метку «из поддержки».":
		"Ticket files, passwords and player documents are not sent to Plane. The task gets a link to the ticket and the “из поддержки” label.",
	"Сотрудник поддержки": "Support agent",
};
