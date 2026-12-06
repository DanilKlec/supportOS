# Функциональный обход интерфейса

Не скриншот-тест, а «робот-тестировщик»: открывает production-сборку без
бэкенда (ответы API подменяются в `mocks.ts`, записи только логируются),
заходит на каждую страницу под ролями support, shift, qc, admin, creator и
нажимает каждую кнопку, вкладку, переключатель и пункт меню. Если нажатие
открыло окно или меню, проверяет, что оно закрывается по Esc, и нажимает всё
внутри него. Фиксирует падения страницы, ошибки в консоли, нативные
`confirm`/`beforeunload` и неизвестные запросы.

```sh
# все страницы под всеми ролями + клики под creator
npx playwright test -c tests/audit/playwright.audit.config.ts
# свой список экранов и ролей для кликов
AUDIT_STATES=states.json AUDIT_CLICK=support,shift npx playwright test -c tests/audit/playwright.audit.config.ts -g click
```

Результаты: `test-results/audit-report/*.json` (находки) и снимки страниц.
Переменные: `AUDIT_ROLES`, `AUDIT_CLICK`, `AUDIT_STATES` (JSON-массив путей с
`#раздел`), `AUDIT_SHOTS=1` (снимки открытых окон), `AUDIT_CHROMIUM` (путь к
Chromium, если браузер Playwright не установлен), `AUDIT_OUT`.

Набор прав ролей в `mocks.ts` снят с продакшн-базы 6 декабря 2026.
