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

## Визуальный обход

`visual.audit.ts` снимает каждую страницу и каждую вкладку под ролями на
десктопе (1440×900) и телефоне (390×844) и меряет в DOM: горизонтальный
скролл страницы, обрезанный текст, мелкие зоны нажатия, текст меньше 11px и
перекрытия. Итог — `test-results/visual-audit/<экран>-<роль>.json` и снимки.

```sh
AUDIT_CHROMIUM=/opt/pw-browsers/chromium npx playwright test -c tests/audit/playwright.audit.config.ts visual.audit
```

Переменные: `AUDIT_ROLES`, `AUDIT_VIEWPORTS` (desktop,mobile,laptop),
`AUDIT_ROUTES` (пути через запятую), `AUDIT_SECTIONS=1` (разделы админки и QC),
`AUDIT_OVERLAYS=creator,support` (для этих ролей ещё открывает окна и меню,
до 90 секунд на страницу).
