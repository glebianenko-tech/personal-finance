# Personal Finance

Персональное приложение финансового учёта. Один владелец, русский интерфейс, EUR как валюта отчётности. Ввод операций текстом или вручную, счета, долги, автомобили, капитал, экспорт и резервирование.

## Состояние проекта

12.12.2026 — DEV-001–005 выполнены. DEV-005 прошла техническую проверку и принята владельцем. В docs/ шесть документов. Локальная стартовая страница работает без базы данных и внешних API.

## Документы

- [SRS 1.0](docs/01_SRS_v1.0.md)
- [Product Backlog 1.0](docs/02_Product_Backlog_v1.0.md)
- [Solution Architecture 1.0](docs/03_Solution_Architecture_v1.0.md)
- [ERD 1.0](docs/04_ERD_v1.0.md)
- [UI/UX Prototype 1.0](docs/05_UI_UX_Prototype_v1.0.md)
- [Implementation Plan 1.0 — утверждённый рабочий план](docs/06_Implementation_Plan_v1.0.md)
- [Инструкции для ИИ](AGENTS.md)

## Стек

React, TypeScript, Vite, Tailwind CSS, shadcn/ui, vite-plugin-pwa, Recharts; Supabase Auth, PostgreSQL, Edge Functions; ExchangeRate-API; OpenAI API как опциональный fallback; GitHub Actions, Cloudflare Pages; Vitest, Playwright. Установленные версии зафиксированы в package-lock.json.

## Работа на Windows

Из корня проекта в PowerShell. Для первой установки или после изменения package-lock.json выполните

```powershell
npm.cmd ci --cache .vite/npm-cache
```

Запустите локальный сервер

```powershell
npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Откройте http://127.0.0.1:5173/ и проверьте надпись «Приложение успешно запущено». Остановка сервера — Ctrl+C.

Проверка TypeScript, сборка и просмотр результата

```powershell
npm.cmd run build
npm.cmd run preview
```

После успешной сборки откройте адрес из вывода preview. Проверено с Node.js 26.15.0 и npm 11.21.3.

## Безопасность и расходы

Репозиторий приватный. Не хранить в Git пароли, PAT, API-ключи, реальные финансовые выгрузки и резервные копии. `.gitignore` — дополнительная защита, а не замена проверке diff. При утечке ключа немедленно отозвать его и создать новый. Только вымышленные тестовые данные до приёмки релиза. Local, Preview и Production изолированы. Цель расходов — €0, внешние API не более €2/месяц; платный режим по умолчанию предлагается отключить до отдельного согласования.

## Следующий шаг

DEV-006 не начата. Для начала требуется отдельное согласование.
