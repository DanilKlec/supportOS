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
скролл страницы, обрезанный текст, мелкие зоны нажатия, текст меньше 11px,
перекрытия и контраст текста к его реальному фону (`low-contrast-control` для
кнопок и ссылок, `low-contrast-text` для остального; порог 3:1, у неактивных
кнопок 1.8:1). Итог — `test-results/visual-audit/<экран>-<роль>.json` и снимки.

```sh
AUDIT_CHROMIUM=/opt/pw-browsers/chromium npx playwright test -c tests/audit/playwright.audit.config.ts visual.audit
```

Переменные: `AUDIT_ROLES`, `AUDIT_VIEWPORTS` (desktop,mobile,laptop),
`AUDIT_ROUTES` (пути через запятую), `AUDIT_SECTIONS=1` (разделы админки и QC),
`AUDIT_OVERLAYS=creator,support` (для этих ролей ещё открывает окна и меню,
до 90 секунд на страницу), `AUDIT_THEME` (light, dark), `AUDIT_PALETTE` (glass,
slate, neutral, contrast), `AUDIT_ACCENT` (#цвет акцента). Замеры вынесены в
`measure.ts`.

## Контраст главных кнопок

`contrast.audit.ts` открывает панели, до которых обход не доходит (порядок папок
почты, окно значка ящика в админке), и проверяет, что у главных кнопок читаемый
текст во всех темах и палитрах на десктопе и телефоне. Около 30 секунд.

```sh
AUDIT_CHROMIUM=/opt/pw-browsers/chromium npx playwright test -c tests/audit/playwright.audit.config.ts contrast.audit
```

## Скачущий текст

`shift.audit.ts` ловит сдвиги разметки (`layout-shift` в браузере): пока страница
загружается, пока она стоит без дела (обновления по таймеру), при наведении на
каждую кнопку и после нажатия на вкладки и переключатели (нажатая кнопка и всё
над ней должны остаться на месте). Ответы API замедлены на `AUDIT_DELAY_MS`
(по умолчанию 400 мс), чтобы загрузка шла как на проде. Итог —
`test-results/shift-audit/<экран>-<роль>.json`: что сдвинулось и на сколько.

```sh
AUDIT_CHROMIUM=/opt/pw-browsers/chromium npx playwright test -c tests/audit/playwright.audit.config.ts shift.audit
```

Переменные: `AUDIT_ROLES` (по умолчанию creator,support), `AUDIT_VIEWPORTS`,
`AUDIT_ROUTES`, `AUDIT_IDLE_MS`, `AUDIT_DELAY_MS`, `AUDIT_CLICKS=0` (без нажатий).
Сдвиг из-за нового содержимого на месте лоадера — нормально; плохо, когда
двигается то, что человек уже видел.
