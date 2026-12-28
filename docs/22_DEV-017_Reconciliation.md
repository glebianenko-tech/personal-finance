# DEV-017 — Balances and reconciliation

27 December 2026 · dev-017-balances-reconciliation · base e95f9ef1455359242552bcdf70fa3286869f7c05 · 16/48 at implementation (33.33%) · €0 additional cost.

Final Independent Architecture Review passed. AR-017-01 through AR-017-06 and VER-017-01 through VER-017-03 are closed. On 28 December 2026 the Product Owner waived manual UAT for DEV-017 integration. [Manual financial UAT before Production](23_DEV-017_UAT.md) remains mandatory.

## Scope and implementation

[Implementation Plan](06_Implementation_Plan_v1.0.md) · US-007/008/011 · FR-ACC-001–004 and the reconciliation rules of FR-ACC-010 · FR-CUR-001–002 · UI-04 and UX-F08. This implements the manual account form. Text input, history browsing and reports remain separate work. The single owner, Auth and PIN gates, RLS, currency and category rules, transfer fee constraints and receipt validation remain in force.

[Migration 017](../supabase/migrations/20261227001700_reconciliation.sql) changes functions and grants only. No data rewrite, new tables, dependencies, jobs or services. The existing read_accounts RPC delegates to pf_internal.accounts_at. Both paths use the same sum of active incoming amounts less active outgoing amounts through the inclusive operation date. The ordinary overview retains its current FX valuation and incomplete-total rules. The date-specific path preserves full numeric precision until validation.

The authenticated preview_reconciliation RPC accepts owner, account, expected account snapshot, type adjustment, actual and date. It returns balance, signed difference, absolute historical EUR valuation or null, Nicosia day and revision. The confirmation adds that preview to the original payload for create_transaction. The current snapshot is authoritative. The revision is a freshness check, with no authority to write. Account access is checked independently. The internal write helper is unavailable to API roles.

| Finding | Implementation and evidence |
|---|---|
| AR-017-01 | Under READ COMMITTED, claim the request, take the existing FX advisory lock, lock the profile and then the active owned account. Recompute in a fresh statement and compare the entire preview. The revision includes the input, quote ID and ordered active transaction IDs and versions, including later dates. Even offsetting movements invalidate a preview. After a confirmed refusal, refresh the calculation and require a new confirmation. A changed account requires reopening the refreshed card. |
| AR-017-02 | The request, adjustment, audit snapshot with previous and actual amounts, and receipt commit together. Same-key replay returns the original result. A different payload conflicts. SQL tests inject audit and result failures. Existing resolve_transaction seals unused keys against late delivery. |
| AR-017-03 | P-017-06 allows today or an earlier date through the opening date inclusive. Without an opening there is no creation-date floor. A historical adjustment shifts later balances by a fixed delta. Subsequent entries remain unchanged. The UI warns before confirmation. Future ordinary entries retain their original dates. |
| AR-017-04 | PostgreSQL numeric computes actual minus calculated. Positive differences credit one side, negative differences debit one side. Both store the positive magnitude as adjustment without a category, fee or transfer parent. Income and expense rows are untouched. The historical quote follows DEV-013, with missing quotes left for explicit completion. Money crosses the API as strings. BigInt cents validate receipts. Reject unrepresentable or sub-cent differences instead of silently rounding them. |
| AR-017-05 | Both screens share one pending UUID per owner in sessionStorage. The payload stays in session memory. Explicit retry after an unanswered write uses the same command. Navigation, reload after PIN, malformed replies and rejected writes use lookup only. A failed lookup keeps the key. A discarded React development mount skips the lookup. |
| AR-017-06 | Equal balances disable confirmation. A direct, valid zero-difference command returns an idempotent unchanged receipt with a null transaction ID. Only the request row is stored. There is no transaction or financial audit event. |

## File inventory

- Database and types — supabase/migrations/20261227001700_reconciliation.sql and src/lib/supabase/database.types.ts.
- UI — src/features/accounts/AccountsPage.tsx and ReconciliationForm.tsx. Shared transaction code in src/features/transactions/TransactionPage.tsx, api.ts, pending.ts and AdjustmentStatus.tsx.
- Verification — scripts/database.ts, races.ts, check-rls.ts and check-browser.ts. SQL fixtures in supabase/tests/database/manual.sql, structure.sql and reconciliation.sql. Browser, API and unit coverage in tests/e2e/accounts.spec.ts, tests/integration/accounts.test.ts and tests/unit/transactions.test.ts.
- Documentation — README.md and this report.

## Initial verification results

| Local check | Result |
|---|---|
| npm run check | ESLint with zero warnings, TypeScript, Vite build, Vitest 102/102 and Playwright Edge 59/59 passed. |
| npm run test:db:rebuild | Two matching clean builds, generated types, repeat migration check, all 64 two-session cases and the FX chain passed. Six added cases cover two confirmations, a competing expense, both recovery orders, replay and archive. Populated 015 → 016 → 01610 → 017 preserved history, request state, audit and the legacy receipt. |
| Database fixtures | Signed adjustments, opening boundary, future and deleted exclusions, historical effects, missing FX, half-cent valuation, invalid precision, overflow, ownership, zero difference, payload conflict and stale preview passed. Additional audit and result failure injection and equal-net ledger changes passed in the subsequent Auth suites. |
| npm run test:rls | Effective grants, revoked and foreign sessions, direct writes and isolated integration 38/38 passed. |
| npm run test:auth and npm run test:e2e:auth | Passed. A real adjustment response was dropped after commit. Reload required PIN before recovery. The EUR balance moved from −10.00 to −12.25 once. Existing Auth throttling tracking remains open. |
| Existing Local | Verified migration history through 01610, applied only 017 without reset, checked schema, permissions, generated types and integration 38/38. Local and isolated stacks stopped with volumes preserved. |

During testing, the schema counts and the simulated next-day clock target needed updates. A new browser fixture lacked category initialization, and a rollback fixture had an invalid SQL delimiter. After correcting the fixtures, the cross-screen test exposed duplicate lookup on a discarded development mount. The final browser suite verifies one initial lookup followed by explicit retry. No approved scope changes.

ADR-014 working-tree review covered the complete unchanged index, file names, changes including untracked files, and author and committer settings. Automated matches were reviewed manually. They include synthetic test credentials and amounts, UUID fixtures, example configuration, dependency integrity hashes, public revisions and CI references. No unresolved sensitive material identified. No staged changes or proposed commit message. Repeat the full audit including the staged diff and message before any authorized commit.

## Targeted verification after conditional review

| Finding | Local evidence |
|---|---|
| VER-017-01 | [PostgreSQL races](../scripts/races.ts) passed for concurrent income, transfer with linked fee, rename and a newer applicable USD quote. Rename returned stale_account. The other three returned stale_preview. Both quotes gave the same rounded EUR value. The competing changes committed and the rejected confirmations left no adjustment or request row. |
| VER-017-02 | [SQL checks](../supabase/tests/database/reconciliation.sql) passed. Income stayed at one entry of 25 EUR and expense at one entry of 9 EUR through +5.25 and −8.25 adjustments. Explicit FX completion fixed the missing valuation at 1.23 EUR for 123.45 RUB. Replay preserved the native balance and version 2. |
| VER-017-03 | The [browser](../scripts/check-browser.ts) double-clicked confirmation, counted one write, lost the response after commit and recovered −12.25 EUR after reload and PIN. The [database check](../scripts/check-auth.ts) matched that request key to one adjustment and one creation audit. |

Targeted rerun passed. The application check included 102 unit and 59 browser tests. Database rebuild included 68 two-session cases, populated upgrade and FX regression. The separate real Auth browser suite passed. No implementation or migration change was required. The final review passed. The integration waiver covers manual UAT only.

## Product Owner UAT — WAIVED for integration, mandatory before Production

Только Local и вымышленные данные. Откройте «Счета» → карточка активного счёта → «Сверить остаток». Для независимых сценариев используйте разные тестовые счета.

| № | Сценарий и ожидаемый результат |
|---|---|
| 1 | Создайте счёт с начальным остатком 1 240 EUR. Введите 1 200. До подтверждения видна разница −40 EUR. Отмена сохраняет 1 240. После повторной сверки и подтверждения в карточке и списке видно 1 200. |
| 2 | Введите текущий остаток без изменений. Видно сообщение о совпадении. Подтверждение недоступно. По протоколу SQL проверьте отсутствие операции и записи финансового аудита. |
| 3 | Сверьте нулевой счёт с −12,25 EUR, затем с 2,75 EUR. Разницы равны −12,25 и +15,00. Категория не нужна. По SQL проверьте тип adjustment и отсутствие новых расходов и доходов. |
| 4 | Начальный остаток позавчера 100 EUR, вчера доход 10 EUR. На позавчера укажите 80 EUR. Проверьте предупреждение, разницу −20 и сегодняшний остаток 90. Повторный расчёт на позавчера показывает 80. |
| 5 | Проверьте дату до начального остатка, завтрашнюю дату и 31.02.2026. Сохранение недоступно. Дата открытия разрешена. Без начальной операции доступна дата до создания счёта. |
| 6 | Внесите обычный расход на завтра. Сегодняшний остаток и сверка за сегодня его не учитывают. Архивирование при будущей операции недоступно. |
| 7 | Проведите обмен с отдельной комиссией. Убедитесь, что остатки учитывают обе стороны в своих валютах и комиссию ровно один раз. Сверьте счёт USD. Проверьте оценку в EUR на дату и обновлённый текущий итог. |
| 8 | Выберите дату без курса RUB на счёте без начальной операции. После подтверждения сохраняется исходная сумма. Оценка отсутствует. Для ненулевого остатка без текущего курса общий итог неполный. |
| 9 | В первой вкладке рассчитайте 100 → 80 EUR. Во второй внесите расход 5 EUR. Подтвердите в первой. Старая разница отклонена, новая равна −15 EUR. До второго подтверждения остаток 95 EUR. После него 80 EUR. |
| 10 | Измените сумму или дату после расчёта. Подтверждение исчезает до нового расчёта. Проверьте запятую, точку, отрицательное значение и отказ при трёх дробных знаках. В архиве сверка недоступна. |
| 11 | По протоколу браузерной проверки подтвердите потерю ответа после записи, перезагрузку и ввод PIN. До разблокировки запроса нет. После неё видна одна корректировка. При переходе между «Счета» и «Внести» незавершённый запрос проверяется до новой записи. |
| 12 | Проверьте клавиатуру, видимость ошибок и отсутствие горизонтальной прокрутки на узком экране. Отдельно зафиксируйте фактически проверенные устройства и браузеры. |

### Дополнительные сценарии по разделу 7 согласованного плана

Идентификаторы ниже относятся к исходным 15 требованиям приёмки. Номера 1–12 выше сохранены. Оба сценария обязательны до Production.

| ID | Действия | Ожидаемый результат |
|---|---|---|
| UAT-01 | Создайте тестовый счёт с начальным остатком 100 EUR. Внесите сегодня доход 25 EUR, затем расход 9 EUR. Обновите список, откройте карточку и рассчитайте разницу для фактического остатка 116 EUR. | После дохода остаток равен 125 EUR. После расхода в списке, карточке и сверке видно 116 EUR. Разница равна нулю, корректировка не создаётся. |
| UAT-12 | На отдельном счёте со 100 EUR укажите фактический остаток 80 EUR. Рассчитайте разницу и быстро дважды нажмите «Подтвердить корректировку» до ответа сервера. Обновите карточку. Сопоставьте запрос с данными тестовой БД по протоколу VER-017-03. | Остаток равен 80 EUR. На два нажатия приходится один запрос записи, одна операция adjustment на списание 20 EUR и одна запись аудита создания. Запрос проверки результата после потери ответа не считается повторной записью. |

## Remaining risks

RISK-015-01 remains a Production blocker if a tab closes or storage is cleared before resolution. Reassess TD-001 before DEV-020. Keep BUG-007-01, TL-008-01, TECH-015-01 and authentication throttling under the [existing project tracking](../README.md). Historical revision generation scans and orders the account ledger. Large-ledger timing, a live midnight transition, full assistive technology coverage, physical iPhone Safari, Android Chrome and installed PWA behavior remain unverified. No paid calls, bank integration, Preview or Production changes.
