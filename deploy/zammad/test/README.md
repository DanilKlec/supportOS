# Проверка сценариев тикетов

`flows.py` прогоняет на тестовом Zammad: создание тикетов из писем на `support@` и `support+команда@`,
ветки писем, ответ с адреса команды, макросы («Спорт чек», бездеп → Shift/VIP, передача партнёрам),
доступ групп после передачи, «Тип запроса» по группе, историю и слияние дублей.

Только для тестового сервера: скрипт создаёт агентов `*1@project.com` и шлёт письма.

1. Поднять [zammad-docker-compose](https://github.com/zammad/zammad-docker-compose) и почтовый сервер
   GreenMail из `mail.compose.yml` (`COMPOSE_FILE=docker-compose.yml:<путь>/mail.compose.yml`).
2. Подключить в Zammad почтовый канал: IMAP `mail:3143` и SMTP `mail:3025`, ящик `support@project.com`, пароль `pass`.
3. Создать токен администратора, затем:

```bash
ZAMMAD_URL=http://localhost:8080 ZAMMAD_TOKEN=... SUPPORT_EMAIL=support@project.com \
  PARTNER_EMAIL=partners@partner.com node deploy/zammad/setup-teams.mjs
ZAMMAD_URL=http://localhost:8080 ZAMMAD_TOKEN=... python3 deploy/zammad/test/flows.py
```

Письма кладутся в один ящик `support@project.com` с адресом команды в To/Cc, как Gmail делает с `support+risk@`.
`fqdn` Zammad должен быть без порта (например `zammad.test`), иначе Message-ID ответов не распознаётся и ветки по In-Reply-To не работают.
