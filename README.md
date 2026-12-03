# SupportOS


SupportOS — рабочее пространство для службы поддержки: база знаний с быстрыми ответами (binds), поиск, мультиязычные материалы и набор вспомогательных инструментов для ежедневной работы оператора.

Приложение использует Supabase Auth: вход через Google или почту/пароль и обязательный второй фактор Google Authenticator. [Настройка Google OAuth, TOTP и перехода с Telegram](docs/auth.md). Рабочие данные (база знаний, проекты, бонусы, права) хранятся в Supabase и доступны браузеру только через серверные функции `/api/*`, которые проверяют сессию и права на каждый запрос.

## Возможности

- древовидная база знаний: категории, папки и готовые ответы;
- полнотекстовый поиск, избранное, недавние и архивные материалы;
- вкладки, копирование ответов и переменные в шаблонах;
- импорт из Google Sheets и резервный импорт/экспорт в JSON;
- мультиязычные ответы и перевод через LibreTranslate;
- AI-помощник и генерация ответов через OpenAI или Gemini с лимитом запросов на пользователя;
- рабочее место чатов поверх Chatwoot и почта проектов через Gmail;
- справочники проектных email и депозитных бонусов;
- инструменты расчёта бонусов и данные спортивных коэффициентов;
- светлая/тёмная тема и установка приложения как PWA;
- Supabase Auth с обязательным TOTP, роли и права (RBAC), журнал входов и аудит доступа.

## Технологии

- React 19, TypeScript и Vite;
- TanStack Router и TanStack Query;
- Zustand;
- Tailwind CSS 4;
- Vitest и Biome;
- Vercel Functions (`api/` реэкспортирует обработчики из `server/`);
- Supabase: Postgres с RLS и закрытыми для браузера таблицами, Auth, Realtime Broadcast;
- Playwright для визуальных регрессионных тестов.

## Быстрый старт

Понадобятся актуальная LTS-версия Node.js и npm.

```bash
git clone https://github.com/DanilKlec/supportOS.git
cd supportOS
npm install
Copy-Item .env.example .env
npm run dev
```

Для macOS/Linux вместо `Copy-Item` используйте:

```bash
cp .env.example .env
```

После запуска приложение доступно по адресу [http://localhost:3000](http://localhost:3000). Для базового локального режима секреты и внешние сервисы не требуются.

## Переменные окружения

Клиентские переменные с префиксом `VITE_` попадают в браузерный bundle — не храните в них секретные ключи.

### Supabase Auth

Для входа нужны `VITE_SUPABASE_URL` и `VITE_SUPABASE_PUBLISHABLE_KEY`; бизнес-данные загружаются и сохраняются через server API и базу данных.

[Настройка аккаунтов, ролей, серверной проверки и ограничения](docs/auth.md).

### Gemini (опционально)

```dotenv
GEMINI_API_KEY=your-gemini-api-key
GEMINI_MODEL=gemini-2.5-flash-lite
```

Ключ используется только serverless-функциями `/api/ai/*`. `GEMINI_MODEL` можно не задавать — показанная модель используется по умолчанию.

### OpenAI (опционально)

```dotenv
AI_PROVIDER=openai
OPENAI_API_KEY=your-openai-api-key
OPENAI_MODEL=gpt-5.6-luna
```

`OPENAI_API_KEY` используется только serverless-функциями. Если `AI_PROVIDER` не задан, приложение автоматически выбирает OpenAI при наличии ключа, иначе использует Gemini. Для принудительного выбора Gemini установите `AI_PROVIDER=gemini`.

Генерация ответов ограничена на пользователя: по умолчанию 20 запросов в минуту и 300 в час (для прогонов регрессии минутный лимит в 3 раза выше). Сверх лимита API отвечает `429` с заголовком `Retry-After`. Лимиты меняются через `AI_RATE_LIMIT_PER_MINUTE` и `AI_RATE_LIMIT_PER_HOUR`; счётчики хранятся в Supabase (миграция `20261202230000_ai_rate_limit.sql`). Пока миграция не применена, лимит не действует.

### LibreTranslate (опционально)

```dotenv
LIBRETRANSLATE_ENDPOINT=https://your-libretranslate-instance.example
LIBRETRANSLATE_API_KEY=your-api-key
```

Также поддерживаются `LIBRETRANSLATE_URL`, список `LIBRETRANSLATE_ENDPOINTS` и резервный список `LIBRETRANSLATE_FALLBACK_ENDPOINTS`. Без явной настройки используется публичный endpoint, доступность которого не гарантируется.

### Спортивные коэффициенты (опционально)

```dotenv
SPORTS_BETTING_API_KEY=your-the-odds-api-key
SPORTS_BETTING_SPORTS=soccer_fifa_world_cup
SPORTS_BETTING_REGIONS=eu
SPORTS_BETTING_MARKETS=h2h
SPORTS_BETTING_LIMIT=12
SPORTS_BETTING_POLL_MS=7200000
SPORTS_BETTING_CACHE_TTL_SECONDS=7200
SPORTS_BETTING_INCLUDE_LAY=false
```

Вместо `SPORTS_BETTING_API_KEY` поддерживается `THE_ODDS_API_KEY`. Дополнительно можно ограничить букмекеров переменной `SPORTS_BETTING_BOOKMAKERS`.

### CRM-ссылки (опционально)

```dotenv
VITE_CRM_ADWA_URL=https://example.com
VITE_CRM_WHITELABELS_URL=https://example.com
VITE_CRM_VORTEXINO_URL=https://example.com
```

## Команды

| Команда | Назначение |
| --- | --- |
| `npm run dev` | Запуск dev-сервера на порту 3000 |
| `npm run build` | Production-сборка в `dist/` |
| `npm run preview` | Локальный просмотр production-сборки |
| `npm run test` | Однократный запуск тестов Vitest |
| `npm run test:coverage` | Тесты с отчётом о покрытии в `coverage/` (HTML: `coverage/index.html`) |
| `npm run lint` | Проверка кода Biome |
| `npm run format` | Форматирование Biome |
| `npm run check` | Комплексная проверка Biome |
| `npm run generate-routes` | Перегенерация дерева маршрутов TanStack Router |

## API

Функции Vercel лежат в `api/`, сама логика в `server/`. Эндпоинты требуют токен Supabase с пройденным вторым фактором и нужные права. Исключения: шаги регистрации и входа до второго фактора, а также вебхук Chatwoot, который проверяется подписью HMAC.

| Эндпоинт | Назначение |
| --- | --- |
| `/api/accounts` | пользователи, роли, права, сессии, журнал входов |
| `/api/registration` | заявки на регистрацию и подтверждение |
| `/api/binds` | база знаний: материалы, история, предложения, общая библиотека |
| `/api/content` | проектные email, бонусы, курсы валют |
| `/api/projects` | каталог проектов |
| `/api/ai/*` | `generate`, `knowledge`, `glossary`, `status`: генерация ответов (OpenAI или Gemini), база для AI, глоссарий |
| `/api/chatwoot` | чаты Chatwoot, распределение, супервизия, почта Gmail, вебхук |
| `/api/notifications` | центр уведомлений |
| `/api/translator/languages`, `/api/translator/translate` | LibreTranslate |
| `/api/google-sheets/fetch` | прокси публичных Google Sheets (только хосты Google, таймаут и лимит размера) |
| `/api/sports-betting/live` | спортивные коэффициенты |

Dev-сервер Vite локально эмулирует прокси Google Sheets и sports betting. Для полноценной локальной проверки остальных serverless-функций используйте Vercel CLI либо разверните проект на Vercel.

## Хранение данных

Бизнес-данные лежат в таблицах `public.supportos_*` в Supabase. Браузерные роли (`anon`, `authenticated`) не имеют к ним прав: RLS включён, политик нет, и это намеренно. Доступ идёт только через `/api`, где сервер проверяет сессию и права, а потом обращается к базе с серверным ключом. Подробности и проверочный SQL: [docs/server-only-business-data.md](docs/server-only-business-data.md). Поэтому предупреждение Supabase Advisor «RLS enabled, no policy» для этих таблиц ожидаемо, разрешающие политики добавлять не нужно.

В браузере (localStorage) остаются только личные настройки интерфейса, черновики и кэш отдельных инструментов. JSON-экспорт в настройках остаётся способом резервного копирования базы знаний.

Схема меняется только миграциями в `supabase/migrations`, по одной на изменение. Миграции применяются к продовой базе вручную. CI-job `migrations` сверяет каталог с историей миграций базы, если задан секрет `SUPABASE_ACCESS_TOKEN`.

## Структура проекта

```text
api/                 точки входа Vercel Functions (реэкспорт из server/)
server/              серверная логика API, авторизация, RBAC, интеграции
shared/              код, общий для браузера и сервера (права доступа и т.п.)
public/              PWA-манифест, иконки и статические файлы
src/
  components/        прикладные и UI-компоненты
  entities/          типы и начальные данные предметной области
  features/          разделы приложения: чаты, почта, AI, бонусы, админка и т.д.
  routes/            файловые маршруты TanStack Router
  services/          клиенты API, импорт/экспорт и интеграции
  shared/            общие хуки, утилиты и модальные окна
  store/             Zustand-хранилища
  widgets/           крупные блоки интерфейса
supabase/schema.sql  исторический снимок схемы; источник правды — миграции
supabase/migrations  все миграции, применённые к продовой базе (сверяет scripts/check-migrations.mjs)
supabase/unapplied   миграции, которые сознательно не применены (см. README внутри)
supabase/verification  read-only SQL для проверки прав и индексов
tests/visual/        Playwright: скриншоты и CSP-проверки ключевых экранов
docs/                архитектурные заметки и аудиты
```

Файл `src/routeTree.gen.ts` создаётся автоматически TanStack Router и не должен редактироваться вручную.

## Production

```bash
npm run build
npm run preview
```

Конфигурация `vercel.json` уже содержит команды установки и сборки. Перед деплоем добавьте нужные переменные окружения в настройках проекта Vercel. Публичные `VITE_*` значения задаются на этапе сборки, серверные ключи — только в окружении функций.

## Проверка изменений

Перед отправкой изменений рекомендуется выполнить:

```bash
npm run test
npm run check
npm run build
```

CI (`.github/workflows/ci.yml`) на каждый push и PR запускает Biome, `tsc`, юнит-тесты с покрытием, сборку, визуальные тесты Playwright в контейнере `mcr.microsoft.com/playwright` и сверку миграций. Эталонные скриншоты обновляются только в том же контейнере, см. [docs/visual-regression.md](docs/visual-regression.md).
