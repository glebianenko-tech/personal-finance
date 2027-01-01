# Personal Finance

Персональное приложение финансового учёта. Один владелец, русский интерфейс, EUR как валюта отчётности. Ввод операций текстом или вручную, счета, долги, автомобили, капитал, экспорт и резервирование.

## Состояние проекта

**DEV-021 · Локальный разбор текста.** В разделе «Внести» доступен предпросмотр без записи операций. Ручной ввод сохранён. [Приёмка, CI и обязательства до Production](docs/31_DEV-021_Acceptance.md). Подтверждённый прогресс **20/48 (41,67%)**. После успешной интеграции документации и независимого закрытия QA Lead прогресс составит **21/48 (43,75%)**. Дополнительные расходы EUR 0. Выпуска не было.

**DEV-020 · Audit, idempotency and recovery.** [Independent acceptance and integration](docs/29_DEV-020_Acceptance.md) passed for the implementation. All six groups passed. The project total becomes **20/48 (41.67%)** only when both required main checks pass for this documentation commit. Additional cost EUR 0. No deployment. [Recovery limits](docs/28_DEV-020_Plan.md#remaining-risk-register) remain in force. [D-10](docs/03_Solution_Architecture_v1.0.md#d-10--zero-cost-hybrid-ai-parser) fixes AI spending at EUR 0. The first personal release requires the scope through DEV-028 and subsequent readiness checks.

**DEV-019 — Done.** Редактирование, мягкое удаление и восстановление операций интегрированы. **19/48 (39,58%)**. Дополнительные расходы €0. Архитектурное ревью v3 и независимая проверка Automated Acceptance 4/4 пройдены. Владелец разрешил пропустить ручную UAT DEV-019 только для интеграции. [План](docs/26_DEV-019_Plan.md) · [Приёмка, CI и обязательства до Production](docs/27_DEV-019_Acceptance.md).

**DEV-018 — Done.** Read-only transaction history, search and filters integrated. **18/48 complete (37.50%)**. Additional cost €0. Independent re-review passed and the Product Owner accepted 3/3 local UAT scenarios. UAT-03 combines owner acceptance with automated verification. [Implementation and PIN investigation](docs/24_DEV-018_History.md) · [Acceptance, integration and release gates](docs/25_DEV-018_UAT.md). All pre-Production obligations remain open.

**DEV-017 — Done.** Account balances and reconciliation integrated. Progress **17/48 (35.42%)**. Additional costs €0. Independent Architecture Review passed. The Product Owner waived manual UAT for integration only. **Manual financial UAT remains mandatory before Production.** [Decision, CI and release gate](docs/23_DEV-017_UAT.md) · [Implementation and Russian exercises](docs/22_DEV-017_Reconciliation.md).

**Backlog · UX-017-01 — Consistent Back navigation.** Open, non-blocking. Standardize “Назад” on nested screens, preserve context and pending request recovery, and avoid accidental submission. Scheduling remains open.

**DEV-016 — Done.** Transfers and exchange are available in “Внести” → “Перевод”. [Acceptance, architecture review and CI](docs/21_DEV-016_Plan.md). Product Owner UAT 15/15 and targeted UAT 3/3 passed. Progress is **16/48 (33.33%)**. Reassess TD-001 before DEV-020 and resolve RISK-015-01 before Production.

**DEV-015 — Done.** Финальное архитектурное ревью пройдено, AR-015-01 закрыто. UAT 12/12, Product Owner принял функциональность без замечаний. «Внести» → ручной расход или доход. Миграция 015 применена на Local без сброса. [Решения P-015-01–06, отчёт и 12 сценариев приёмки](docs/20_DEV-015_Income_Expenses.md). Реализация `e82b382` вошла в `main` через fast-forward. [CI main](https://github.com/glebianenko-tech/personal-finance/actions/runs/51966499099). Закрыто 15/48 (31,25%). Дополнительные расходы €0.

**DEV-014 — Done.** Product Owner принял 9/9 сценариев без замечаний. Финальное архитектурное ревью пройдено без блокирующих замечаний. «Ещё → Категории». Миграция 014 применена на основной Local без сброса. [Согласованный план](docs/18_DEV-014_Plan.md) · [Результаты и пользовательская приёмка](docs/19_DEV-014_Categories.md). В `main` через fast-forward до `9c86ed5`. [CI main](https://github.com/glebianenko-tech/personal-finance/actions/runs/51941747075) успешен. Прогресс 14/48 (29,17%). Только Local, расходы €0.

**DEV-013 — Done.** Ветка `dev-013-exchange-rates` влита в `main` через fast-forward до `1e46a1a`. Приёмка 8/8, финальное ревью пройдено. [Согласованный план](docs/16_DEV-013_Plan.md) · [Курсы и пользовательская приёмка](docs/17_DEV-013_Exchange_Rates.md). Для клиента нужны миграции 012 и 013. Расписание подключается отдельно. На основной Local применены обе миграции. Preview и Production не обновлялись.

**DEV-012 — Done.** Ветка `dev-012-accounts` влита в `main` через fast-forward до `f632813`. [Счета и начальные остатки, проверки и приёмка](docs/15_DEV-012_Accounts.md). Для этой версии клиента требуется миграция 011. Миграция применена на основной Local. Владелец подтвердил 10/10 сценариев. Preview не обновлялся.

21.12.2026 — в main закрыты 13 из 48 задач (27,08%). Этап V0.1 завершён. На Local применены 13 миграций. Владелец с действующей серверной сессией может читать данные из 14 таблиц. Прямая запись клиентом закрыта во всех 18 таблицах. Вход по логину и паролю, административное восстановление и добровольный четырёхзначный PIN проверены локально. PIN блокирует интерфейс при действующей сессии Supabase. При локальной разработке для входа нужен Local. В тестовом Preview используется отдельный облачный Supabase. Обычная проверка приложения работает без Supabase. Дополнительные расходы €0.

DEV-011.C принят владельцем, 9 из 9 проверок. На этапе A [GitHub Actions](.github/workflows/ci.yml) проверяет приложение и отдельную тестовую базу. Разрешён только тестовый Preview на Cloudflare Pages с проверенным Supabase Free во Франкфурте. Production запрещён. [Открыть Preview](https://dev-011-ci.personal-finance-dev011-preview.pages.dev) · [Инструкция тестирования](docs/13_DEV-011_C_Preview.md#приёмка-владельцем).

## Документы

- [SRS 1.0](docs/01_SRS_v1.0.md)
- [Product Backlog 1.0](docs/02_Product_Backlog_v1.0.md)
- [Solution Architecture 1.0](docs/03_Solution_Architecture_v1.0.md)
- [ERD 1.0](docs/04_ERD_v1.0.md)
- [UI/UX Prototype 1.0](docs/05_UI_UX_Prototype_v1.0.md)
- [Implementation Plan 1.0 — утверждённый рабочий план](docs/06_Implementation_Plan_v1.0.md)
- [Historical DEV-008 decisions including D-02, superseded for AI spending by D-10](docs/07_DEV-008_Decisions.md)
- [DEV-009 — единый отчёт и приёмка авторизации и PIN](docs/08_DEV-009_Auth.md)
- [D-09 — локальный PIN, согласованные решения и ограничения](docs/09_DEV-009_PIN.md)
- [DEV-010 — права, результаты и пользовательская приёмка](docs/10_DEV-010_RLS.md)
- [DEV-011.A — устройство CI и проверка результатов](docs/11_DEV-011_CI_CD.md)
- [DEV-011.B — защита входа, проверки и план завершения DEV-011](docs/12_DEV-011_B_Auth.md)
- [DEV-011.C — публикация Preview и пользовательская приёмка](docs/13_DEV-011_C_Preview.md)
- [DEV-012 — согласованный план и границы](docs/14_DEV-012_Plan.md)
- [DEV-012 — реализация и приёмка](docs/15_DEV-012_Accounts.md)
- [Инструкции для ИИ](AGENTS.md)

## Стек

React, TypeScript, Vite, Tailwind CSS, shadcn/ui, vite-plugin-pwa, Recharts; Supabase Auth, PostgreSQL, Edge Functions; ExchangeRate-API; OpenAI API как опциональный fallback; GitHub Actions, Cloudflare Pages; Vitest, Playwright. Установленные версии зафиксированы в package-lock.json.

## Работа на Windows

Проверено в Windows с Node.js 26.15.0 и npm 11.21.3. Команды выполняйте в PowerShell из корня проекта. Для первой установки или после изменения `package-lock.json` остановите сервер и установите зависимости из lock-файла.

```powershell
npm.cmd ci --cache .vite/npm-cache
```

Запустите локальный сервер

```powershell
npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Откройте [стартовую страницу](http://127.0.0.1:5173/). Для входа подготовьте [тестового владельца](docs/08_DEV-009_Auth.md). Без конфигурации приложение показывает сообщение о необходимости настройки. Остановка сервера — Ctrl+C.

На [странице проверки компонентов](http://127.0.0.1:5173/tests/fixtures/ui.html) нажмите Tab, введите текст в первое поле, затем снова нажмите Tab. Фокус должен перейти к «Примечанию», пропустив заблокированное поле. Подсказка и пример ошибки показаны постоянно. Данные не сохраняются. Эта страница доступна только через сервер разработки.

## Локальный Supabase (DEV-007)

Для работы с базой запустите Docker Desktop в режиме Linux containers. Облачный аккаунт и вход в CLI не нужны. Проверено с Docker Engine 29.10.1, Supabase CLI 3.6.0, PostgreSQL 17.12 и `@supabase/supabase-js` 2.120.0. Установите зависимости из lock-файла, как описано выше.

**До запуска прочтите [BUG-007-01](#реестр-дефектов).** Используйте только вымышленные данные, оставьте Windows Firewall включённым и не открывайте порты в интернет. После проверки остановите контейнеры проекта.

Запуск и проверка состояния в PowerShell

```powershell
npm.cmd run db:start
npm.cmd run db:status
```

При первом запуске дождитесь загрузки образов и сообщения «Локальный Supabase запущен». Команда запуска создаёт отсутствующий `.env.development.local` с адресом Local и публичным ключом. Существующий файл сохраняется. Если Vite уже был запущен при создании файла, перезапустите Vite.

Откройте [локальную Studio](http://127.0.0.1:54323/). В SQL Editor можно выполнить проверку без записи данных.

```sql
SELECT 1 AS connection_ok;
```

Ожидается одна строка со значением 1.

### Права DEV-010

После входа база проверяет текущий серверный признак владельца и действующую сессию. Из 18 таблиц с RLS на 14 действует по одной политике SELECT. Владелец видит свои записи в 12 таблицах и два общих справочника. Прямой доступ к `ai_usage`, `operation_requests`, `audit_log` и `backup_history` закрыт. Клиенту запрещены прямые изменения во всех 18 таблицах. В DEV-013 роль `service_role` вызывает только две прикладные RPC загрузчика. Прямая запись в таблицы ей запрещена.

Функция `SECURITY INVOKER` читает логический результат закрытого представления. В облаке обязательна отдельная проверка прав и сессий. `serviceRequest()` используется только для локального тестирования серверных прав. [Полная матрица и ограничения](docs/10_DEV-010_RLS.md#согласованная-граница-привилегий).

### Проверка схемы и прав DEV-008–010

1. После запуска Local примените недостающие миграции. Сброс основной базы запрещён.

```powershell
npm.cmd run db:migrate
```

2. В Studio откройте Table Editor и выберите схему `public`. Ожидаются 18 таблиц. В `currencies` должны быть только EUR, USD и RUB. После создания тестового владельца появятся профиль и настройки. Не заполняйте таблицы вручную.
3. Выполните по очереди проверки типов, схемы и локального API. При ошибке перейдите к остановке стека.

```powershell
npm.cmd run db:types:check
npm.cmd run test:db
npm.cmd run test:integration -- tests/integration/supabase.test.ts
```

Типы должны совпасть со схемой. На Local проверяются структура, эффективные права, OpenAPI и `SELECT 1` от роли `anon`. Полный набор из 35 интеграционных тестов, включая отказы анонимного чтения 18 таблиц и вызова 15 RPC, запускается в изолированном `test:rls` со специально созданными вымышленными данными.

4. Остановите стек даже после неудачной проверки.

```powershell
npm.cmd run db:stop
npm.cmd run db:status
```

После штатной остановки тома сохраняются. Команда статуса вернёт код 1 и сообщит, что стек остановлен или недоступен. Для повторного запуска используйте `db:start`. Если запуск не удался, проверьте Docker Desktop, свободное место и занятость портов 54321–54324 и 54327. Не удаляйте тома и не отключайте брандмауэр. [Настройки окружений, диагностика и лимиты Free](supabase/README.md).

5. При остановленной Local и работающем Docker Desktop проверьте воспроизводимость.

```powershell
npm.cmd run test:db:rebuild
npm.cmd run test:rls
npm.cmd run test:auth
npm.cmd run test:e2e:auth
```

Run sequentially. Every local command creates a new disposable `pf-dev020-<random>` project. Hosted CI uses its own empty `personal-finance-schema-test` namespace. A previous run grants no authority to reuse resources. Resolve ownership failures before continuing. Первая сравнивает два развёртывания и сгенерированные типы с `src/lib/supabase/database.types.ts`, проверяет конкурентные записи и повторное применение миграций. В её конце запускается `test:fx` для проверки переходов 011 → 013 → 014 и загрузки курсов с локальным имитатором. Вторая проверяет матрицу прав в SQL и Data API, третья проверяет Auth, четвёртая запускает браузер с настоящим Local Auth. Каждая команда останавливает тестовый стек. Тома основной Local сохраняются.

## Проверки приложения

В Windows по умолчанию нужен установленный Microsoft Edge. Для полной проверки выполните в отдельном окне PowerShell из корня проекта

```powershell
npm.cmd run check
```

Команда последовательно запускает ESLint, модульные тесты Vitest и `test:e2e`. Docker и локальная база для неё не нужны. Последняя команда проверяет типы, собирает приложение и запускает Playwright. При первой ошибке цепочка останавливается с ненулевым кодом. Playwright сам запускает и останавливает Vite на 127.0.0.1, порты 5176 и 4176 должны быть свободны. Сервер на порту 5173 можно оставить включённым.

| Команда | Результат |
|---|---|
| `npm.cmd run lint` | ESLint для JS, TS и TSX, предупреждения считаются ошибками |
| `npm.cmd run typecheck` | Строгая проверка типов приложения, конфигураций TypeScript и тестов |
| `npm.cmd test` | Однократный запуск модульных тестов Vitest |
| `npm.cmd run test:watch` | Повторный запуск Vitest при изменениях |
| `npm.cmd run build` | Проверка типов и сборка в `dist/` |
| `npm.cmd run test:e2e` | Сборка, проверки в браузере и контроль отсутствия тестовых данных в `dist/` |
| `npm.cmd run preview` | Локальный просмотр после успешной сборки по адресу из вывода Vite |

### Управляемый Chromium

В CI и вне Windows конфигурация выбирает Chromium. Для локального запуска на Windows можно выбрать браузер переменной `PW_BROWSER`. В новом окне PowerShell установите только управляемый браузер для запуска без окна и выполните те же проверки.

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = "$PWD\.vite\browsers"
$env:PW_BROWSER = "chromium"
.\node_modules\.bin\playwright.cmd install chromium --only-shell
npm.cmd run check
```

При повторном запуске укажите тот же путь к браузеру. Чтобы вернуться к Edge в текущем окне, задайте `$env:PW_BROWSER = "msedge"`. В CI оба задания на Ubuntu устанавливают Chromium Headless Shell с системными зависимостями. Сборка и браузерные проверки проходят внутри одноразовых виртуальных машин GitHub.

## Базовые компоненты и типизация

Палитра и размеры UI/UX 1.0 определены в `src/styles/tokens.css`. Разделители используют `border`, контрастная граница ввода — `muted`, индикатор фокуса — `primary`. В `src/components/ui/` лежат адаптированные Card и Input из shadcn/ui. FormField связывает поле с подписью, подсказкой и ошибкой. Условия использования приведены в [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Реестр рисков

### RISK-009-01 — ограничение попыток входа

**Закрыт только для тестового Supabase во Франкфурте.** Архитектор согласовал DEV-011.B, владелец принял остаточные риски. В тестовом Supabase Free во Франкфурте сервер вернул HTTP 429 на прямой вход с верным и неверным паролями и на обновление сессии. После пополнения общей квоты доступ восстановился. Часовая проверка подтвердила упреждающее обновление, прекращение доступа по истёкшим JWT и сохранение PIN. После выхода активных сессий нет. Разделение лимита между независимыми сетями не проверено. В стандартной Local HTTP 429 не воспроизводится. Сохраняются [вариант A](docs/03_Solution_Architecture_v1.0.md#adr-013) и запрет на выпуск Production. [Проверки, ограничения и условия закрытия](docs/12_DEV-011_B_Auth.md#9-проверка-supabase-free-во-франкфурте).

### RISK-015-01 — потеря ключа при закрытии вкладки

**DEV-020 addendum · OPEN.** A minimal IndexedDB marker helps recovery within one storage partition. After authentication and PIN, use «Внести» to check unresolved requests before re-entry. Closing a tab during submission may still interrupt delivery. Missing or cleared storage, eviction, another device or another PWA partition require separate reconciliation. Check future transactions as well. A balance alone cannot establish non-delivery. The following baseline limitation motivated this work.

**Открыт для раннего Production-релиза.** Если закрыть вкладку или очистить sessionStorage до подтверждения операции, UUID может быть утрачен. Сервер мог уже сохранить операцию или ещё получить её. Повторный ввод с новым ключом может создать дубль. Текущий остаток не позволяет исключить будущую запись.

При потере ответа оставить вкладку открытой, проверить результат или перезагрузить эту же вкладку. Если ключ уже утрачен, до повторного ввода сверить запись на сервере. До раннего выпуска Product Owner и архитектор должны оценить остаточный риск и способ восстановления после закрытия вкладки. Приёмка DEV-015 не означает принятия этого риска для Production. [Механизм восстановления](docs/20_DEV-015_Income_Expenses.md#восстановление-после-потери-ответа).

## Реестр дефектов

### BUG-007-01 — Docker публикует порты Supabase на всех интерфейсах

**Открыт, средний приоритет. Обязательно устранить до первого ввода реальных финансовых данных.** 13.12.2026 владелец принял остаточный риск только для разработки на вымышленных данных.

Штатный запуск на Windows публикует API (54321), PostgreSQL (54322), Studio (54323), Mailpit (54324) и Analytics (54327) на `0.0.0.0` и `[::]`. Адрес 127.0.0.1 в клиенте не ограничивает входящие подключения. С другого устройства доступ не проверялся. Windows Firewall должен оставаться включённым. Не настраивать проброс портов в интернет и останавливать стек сразу после работы.

Для закрытия исправить публикацию, повторно проверить адреса привязки Docker и слушателей ОС для IPv4 и IPv6 и подтвердить недоступность портов с другого устройства при сохранении локального доступа.

## Реестр технического долга

### TECH-015-01 — остановка Vite после Playwright

В ограниченной среде Windows после завершения тестов могут остаться процессы Vite. Воспроизведён отказ в доступе при вызове taskkill для собственного дочернего процесса. Проверять принадлежность серверов перед ручной остановкой. [Диагностика и контроль CI](docs/20_DEV-015_Income_Expenses.md#завершение-vite).

### TD-001 (TD-006-01) — анализ типов в ESLint

**OPEN.** [DEV-020 reassessment](docs/28_DEV-020_Plan.md) completed 31 December 2026. typescript-eslint 8.79.0 supports TypeScript below 6.1.0. Keep Babel, ESLint and tsc. Historical DEV-012 assessment follows.

В DEV-006 версия TypeScript 7.0.2 выходила за заявленный диапазон `typescript-eslint` 8.75.0. Babel разбирает синтаксис TS и TSX для ESLint, а `tsc -b` проверяет типы. Специализированные правила ESLint с анализом типов, включая обнаружение необработанных Promise, пока недоступны.

21.12.2026 команда `npm.cmd view typescript-eslint@latest version peerDependencies engines --json` подтвердила стабильную [версию 8.76.0](https://github.com/typescript-eslint/typescript-eslint/releases/tag/v8.76.0). По данным npm и [официальной матрице совместимости](https://typescript-eslint.io/users/dependency-versions/) поддерживаются TypeScript `>=4.8.4 <6.1.0`, ESLint `^8.57.0 || ^9.0.0 || ^10.0.0` и Node.js `^18.18.0 || ^20.9.0 || >=21.1.0`. ESLint 10.17.0 и Node.js 26.15.0 входят в диапазоны. TypeScript 7.0.2 по-прежнему вне поддержки. Сохраняем Babel, ESLint и `tsc -b` без изменения зависимостей.

Перед DEV-020 повторить сверку npm и документации с версиями проекта. При переходе на совместимый парсер повторить положительные и отрицательные проверки в `tests/unit/eslint.test.ts` и полный `npm.cmd run check`.

## Технические ограничения

### TL-008-01 — изоляция транзакций

**Открыто.** Для будущих финансовых RPC использовать `READ COMMITTED`. При `REPEATABLE READ` и `SERIALIZABLE` триггеры записи операций и защищённых изменений родительских строк возвращают SQLSTATE `25000`. Пересмотреть ограничение до изменения уровня изоляции. Проверки четырёх уровней изоляции выполняются в изолированных `npm run test:db:rebuild`, `npm run test:auth` и `npm run test:e2e:auth`.

Для точных денежных значений и курсов в запросах и ответах RPC обязательны десятичные строки. Подробности и критерии проверки приведены в [реестре DEV-008](docs/07_DEV-008_Decisions.md).

## Безопасность и расходы

### Обязательная проверка перед обновлением Preview

До обновления Preview проверить права Vault и pg_net в целевом тестовом Supabase. До размещения секретов владелец расширений должен [ограничить доступ](supabase/ops/fx_extension_access.sql). После настройки расширений выполнить [проверку прав](supabase/tests/database/fx-access.sql) и зафиксировать результат без секретов. Роли `anon`, `authenticated`, `authenticator` и `service_role` не должны получать доступ к секретам, расшифрованному представлению, очередям запросов и ответов или запуску задания напрямую. Если проверка не выполнена или выявила доступ, обновление Preview заблокировано. Результаты Local и CI действуют только для изолированных стендов. [Порядок настройки](supabase/README.md#курсы-dev-013).

По [ADR-014](docs/03_Solution_Architecture_v1.0.md#adr-014) репозиторий personal-finance публичный. Владелец отдельно разрешил публикацию тестового Preview после успешного CI. Другие среды требуют своей проверки Auth и прав доступа и отдельного решения владельца. Push кода сам по себе не разрешает выпуск Production.

**Перед каждым коммитом** проверьте список файлов, полный снимок индекса и diff, автора и текст коммита. Ищите секреты, пароли, PIN, JWT, ключи и адреса с учётными данными, персональные и финансовые сведения, локальные пути, выгрузки, резервные копии и временные файлы. Проверяйте новые и переименованные файлы, включая двоичные. Используйте локальный поиск и ручную проверку совпадений без вывода секретов в отчёт. При изменении индекса повторите проверку. Не выполняйте commit и push до устранения или разбора всех находок. Правила игнорирования Git не охватывают уже отслеживаемые файлы.

При утечке ключа немедленно отозвать его и создать новый. Для разработки — только вымышленные данные. Local, Preview и Production изолированы. D-10 supersedes earlier AI spending rules. The permanent ceiling is EUR 0. No budget increase, payment method, paid tier, paid fallback or automatic billing is allowed. Disable external inference if free eligibility or pricing is uncertain. Preserve local and manual input.

**Обязательное условие Production (DEV-040 и DEV-041)** — независимое зашифрованное резервное копирование и успешное тестовое восстановление с проверкой данных. До подтверждения обоих результатов выпуск запрещён.

**До Production повторить проверку защиты в целевой облачной среде.** На тестовом Preview HTTP перенаправляет на HTTPS, HSTS в проверенных ответах отсутствует. Перед выпуском проверить TLS, переход с HTTP и фактическую выдачу `Strict-Transport-Security` на целевом домене. Повторно проверить лимит парольного входа через прямой Auth API, восстановление после 429, ротацию, отзыв и истечение сессий, PIN, закрытую регистрацию, эффективные SQL-права и изоляцию RLS. Закрытие RISK-009-01 для тестовой среды не заменяет эти проверки. Требуется отдельное решение владельца о выпуске.

## Состояние приёмки

20.12.2026 Product Owner принял DEV-011.C, 9/9 проверок. Технический архитектор согласовал завершение DEV-011. [Отчёт и границы проверки](docs/13_DEV-011_C_Preview.md). BUG-007-01, TD-001 и TL-008-01 остаются открытыми. Подтверждены [CI и защита main](docs/11_DEV-011_CI_CD.md#закрытие-dev-011) и ручной запуск workflow_dispatch. Расходы €0. Для DEV-012 согласованы финальное техническое ревью и приёмка 10/10. [CI основной ветки](https://github.com/glebianenko-tech/personal-finance/actions/runs/50853761256) успешно проверил `f632813`. Владелец принял DEV-013, 8/8. Архитектор согласовал слияние. [CI основной ветки](https://github.com/glebianenko-tech/personal-finance/actions/runs/50885051416) успешно проверил `1e46a1a`.
