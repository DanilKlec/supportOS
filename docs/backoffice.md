# Данные игрока из бэк-офиса

Рядом с тикетом, письмом и чатом SupportOS показывает карточку «Бэк-офис»: баланс, бонусный баланс, сумму и число депозитов, ожидающий вывод, активные бонусы с прогрессом отыгрыша, статус KYC, VIP-уровень, флаги и последние платежи.

Пока бэк-офис не подключён, карточка показывает **демо-данные** с пометкой «Демо». Для одного адреса они не меняются.

## Подключение

Переменные окружения в Vercel:

| Переменная | Что это |
|---|---|
| `BACKOFFICE_API_URL` | Адрес API бэк-офиса, только `https://` |
| `BACKOFFICE_API_TOKEN` | Токен только на чтение, уходит в заголовке `Authorization: Bearer …` |
| `BACKOFFICE_PLAYER_URL` | Необязательно: ссылка на страницу игрока, например `https://bo.example.com/players/{login}`. Подставляются `{login}`, `{id}`, `{email}` |

SupportOS вызывает `GET {BACKOFFICE_API_URL}/player?email=…&login=…&project=…` (передаются только известные поля) и ждёт ответ:

```json
{
  "id": "104233",
  "login": "ivan_play",
  "project": "Betflare",
  "currency": "EUR",
  "registeredAt": "2025-03-01T10:00:00Z",
  "lastLoginAt": "2026-12-14T08:00:00Z",
  "vipLevel": "Gold",
  "balance": { "real": 125.5, "bonus": 40 },
  "deposits": { "total": 2340, "count": 18, "lastAt": "2026-12-12T10:00:00Z", "lastAmount": 100 },
  "withdrawals": { "total": 900, "pending": 350, "pendingCount": 1 },
  "kyc": "verified | pending | rejected | not_started",
  "flags": ["Самоисключение"],
  "bonuses": [{ "name": "Welcome 100%", "amount": 100, "wagered": 2100, "wager": 3500, "expiresAt": "2026-12-20T10:00:00Z" }],
  "payments": [{ "kind": "deposit | withdrawal", "amount": 100, "status": "Успешно", "method": "Visa", "at": "2026-12-12T10:00:00Z" }]
}
```

Если игрок не найден, API должно вернуть `404`. Любое поле можно не передавать, тогда в карточке будет «—». Поля вне этого списка SupportOS отбрасывает и на экран не выводит. Ответ кэшируется на сервере на 30 секунд.

Если у бэк-офиса другой формат, проще всего сделать в нём тонкий адаптер под этот ответ. Второй вариант — поправить `normalizePlayer` в `server/players/backoffice.js`.

Карточку видят сотрудники с правом на тикеты, чаты или почту.
