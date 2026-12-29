# DEV-018 · Transaction history, search and filters

**Integrated on 29 December 2026.** The branch `dev-018-transaction-history` started from a clean `main` at `e96491bc170ed8a9fcdf76189f533d2bb851984f`. Scope follows the owner's P-018-01–05 implementation authorization, US-020, US-021 and UI-07, covering the read portion of FR-TRX-009. The first implementation review returned CONDITIONAL PASS. The independent re-review passed AR-018-01 through AR-018-09. The Product Owner accepted the three [local UAT scenarios](25_DEV-018_UAT.md) on 29 December 2026. [Integration and closure](25_DEV-018_UAT.md#integration-and-closure) bring progress to 18/48 (37.50%). Additional cost €0.

## Remediation findings

### AR-018-07 · Concurrent PIN lockout

The original parallel failure stopped at a five-second login assertion with Accounts visible. Three serial reruns passed. The remediation investigation added an unlocked History tab and two locked tabs with a shared counter. Diagnostics record only counts and UI state. The first 14 parallel repetitions passed. A subsequent seven-worker run of two scenarios reproduced one timeout in 28 cases. During that timeout, only one of the final two tabs submitted four digits. One attempt remained, zero logout requests occurred, and the observer returned to Accounts.

The [controlled interleaving](../tests/e2e/pin.spec.ts) explains how two clicks can produce only one complete submission. The fourth failure in one tab triggers re-verification in the other tab between fill and click. The form remount clears the draft. The empty click shows local validation, and entering the actual fifth incorrect PIN closes all tabs. The original run lacked submission diagnostics, so its exact cause remains unproven.

The [test barrier](../tests/e2e/pin-lockout.ts) holds the existing origin Web Lock only until two PIN checks are queued, then releases it in a finally block. Both real checks execute with the application's existing serialization and timeouts. The second test preserves the uncoordinated fill and refresh case. Both scenarios passed 14 times each with seven workers. All synchronized cases recorded two complete submissions, one logout request, login in every tab, no private navigation and no subsequent History calls. The original five-second assertion remains in place.

The [local Supabase browser check](../scripts/check-browser.ts) separately exercised real Auth and the History RPC with three tabs. A session held only in memory for the probe returned HTTP 200 with history before lockout. All tabs hid financial content, showed login and remained signed out on reload. Reusing the same credential returned HTTP 403, SQLSTATE 42501 and no rows. The investigation found no case of retained access after five completed incorrect PIN checks. No application authentication code changed. Keep the original incident visible for re-review.

### AR-018-08 · Financial read integrity

The [SQL fixtures](../supabase/tests/database/history.sql) compare complete history before and after adding newer USD and RUB quotes. They verify stored FX, one missing side and both missing sides, both opening and adjustment directions, asset sale classification, both transfer accounts and active versus independently deleted fees. The expense category, parent, account, type and status assertions distinguish the fee from its transfer. [Browser coverage](../tests/e2e/accounts.spec.ts) verifies signs, labels, deleted state and per-side zero versus missing FX.

The [HTTP tests](../scripts/check-rls.ts) confirm an authenticated owner with zero transactions receives an empty list and no next page. On the populated fixture, ordered snapshots of all 18 public application tables matched after each active, deleted and combined read, including reference, audit and idempotency records. Snapshots remain inside the isolated test runner.

### AR-018-09 · Response validation and retry

The [client validator](../src/features/history/api.ts) checks exact object fields, canonical UUIDs, real calendar dates, UTC timestamps with six fractional digits, allowed types, nullable fields, fee parent, side direction, currency and decimal strings at the stored scales. It checks page size, the continuation flag, unique IDs and strictly descending tuples within and across pages. Cursor comparisons use fixed-width strings. No timestamp conversion or monetary floating-point arithmetic occurs.

The screen commits a page only after all rows validate. Browser tests reject a malformed first page and a malformed continuation following one valid row. Retry preserves the applied filters, accepted rows and exact cursor. A successful retry appends one row once. [Unit tests](../tests/unit/history.test.ts) exercise invalid field types, dates, scales, side shapes, ordering, duplicates and page envelopes.

## Review map

| Requirement | Implementation and evidence |
|---|---|
| AR-018-01 | [Migration](../supabase/migrations/20261228001800_history.sql) binds the SQL-standard body at creation. Stable invoker functions use an empty search path. The public RPC checks the existing active owner predicate before reading, even on an empty ledger. A private invoker helper raises 42501 for an unauthorized caller or 22023 for invalid arguments. [Structure checks](../supabase/tests/database/structure.sql) cover grants and role boundaries. [HTTP probes](../scripts/check-rls.ts) exercise owner, foreign, anonymous, service and revoked access. |
| AR-018-02 | [SQL acceptance](../supabase/tests/database/history.sql) exercises literal case-insensitive Cyrillic text including wildcard characters, the 200-character boundary, inclusive ranges, archived references, deleted status and invalid cursors. The order is operation date, creation instant and UUID, all descending. The exclusive cursor uses all three fields from row 50. PostgreSQL formats UTC with six fractional digits. The browser never parses the instant as a Date. Row 51 determines whether another page exists. Each call reads a new snapshot. Apply or reset to refresh after concurrent changes. |
| AR-018-03 | [History](../src/features/history/HistoryPage.tsx) cancels requests on cleanup and checks the session scope before processing responses. A pending request displays a notice. Only the existing recovery UI handles the key. [Playwright](../tests/e2e/accounts.spec.ts) covers interrupted reads, preserved storage, RPC isolation, invalid date range, archived choices, pagination, empty results, reset and 320 px layout. |
| AR-018-04 | All joins use owner and ID. The RPC projects explicit display fields and cursor data. [Option queries](../src/features/history/api.ts) select only required columns through owner filters and RLS. Each list initially requests 501 rows in UUID order, displays up to 500 and requests the next batch on demand. No initialization, account overview or balance calculation. |
| AR-018-05 | Amounts remain decimal strings. The source side carries a minus and the destination carries a plus, including opening and adjustment. EUR accounts show the original once. Other currencies show the recorded EUR amount or «нет курса». [Unit checks](../tests/unit/history.test.ts) distinguish a rounded zero from null. The [real browser check](../scripts/check-browser.ts) verifies both transfer sides and the linked fee as a separate expense. Filtering by transfer excludes the fee. |
| AR-018-06 | [Database runner](../scripts/database.ts) measures the limited transaction scan from the migration with EXPLAIN ANALYZE and BUFFERS. See measurements below. |

The default view shows active rows. The status selector also supports deleted rows and both states together. Date fields use DD.MM.YYYY and the RPC receives ISO calendar dates. Search is literal, including spaces. The applied filters stay fixed for subsequent pages until the user applies changes. Account and category names come from current reference rows. The only history actions are reads.

## Local verification

| Command | Evidence |
|---|---|
| `npm run check` | Lint with zero warnings, 138 unit tests, TypeScript, Vite build and 63 Playwright tests in desktop Edge with seven workers. |
| Targeted checks | 36 History unit tests. Two initial targeted History browser checks. Both PIN scenarios passed 28/28 in 54.5 seconds with seven workers. The full browser gate includes the additional initial-page and financial display test. |
| `npm run test:db:rebuild` | Two matching clean snapshots, generated type comparison, repeat migration, concurrency, integrity, isolation and role checks. Includes the FX upgrade, historical replay, vault access, scheduling and signed local Edge Function regression. |
| `npm run test:rls` | Role and API probes plus 38 integration tests in the isolated stack. |
| `npm run test:auth` | Authentication lifecycle and revocation. Password grant throttling remains open. |
| `npm run test:e2e:auth` | Local Auth, three-tab lockout, revoked History access, recovery, transfer history, separate fee and reconciliation including VER-017-03. |

The local password grant probe returned 31 rejections without HTTP 429. This remains a separate open issue.

The Windows sandbox left Vite servers running after the first Playwright run. The two test servers were stopped and subsequent runs used normal local process permissions. TECH-015-01 remains open. Initial history test failures involved invalid synthetic FX data, a label locator and a mock that counted Strict Mode requests. Fixtures now use a valid recorded rate, accessible role selectors and cursor-based responses.

The test adds 10,000 synthetic expenses, including 995 deleted rows, after preparing the small ledger and two linked fee records. The first 50 matching records tie on date and instant, and the 51st is one microsecond earlier. The plan probe uses the authenticated role with owner claims, first page, no other filters and a warm local database. A representative local Auth browser run returned 51 candidates in both cases.

| Status | Main nodes below Limit | Shared buffer hits | Execution time |
|---|---|---:|---:|
| Active | Incremental Sort over transactions_history | 39 | 0.462 ms |
| Deleted | Sort over sequential scan | 225 | 2.932 ms |

These figures cover the candidate scan with literal parameters. They exclude joins, JSON construction, network time and rendering. The deleted scan and substring searches can grow with the ledger. No index change was made. Reassess with larger representative workloads and obtain architecture approval before adding an index.

## Three manual UAT scenarios · accepted on 29 December 2026

Use an isolated test owner and synthetic data only. Prepare deleted records and archived references in the fixture before starting. Check keyboard interaction, focus, wrapping and screen width on each target device.

1. **Amounts and classification.** Open «История» with an opening, income, expense, positive and negative adjustments, asset sale and a currency exchange with a fee. Compare both signed transfer sides and the separate expense to stored strings. Include a missing rate and a rounded EUR zero. Change the latest quote without backfilling history and refresh. The historical amounts must remain unchanged.
2. **Search and combined filters.** Search for «ёж%_» against «Ёж%_» and a near match. Set the same start and end date, choose an archived account and category, select «Расход» and «Удалённые», then apply. Verify the exact match, deletion marker and boundary dates. Change one criterion to obtain «Нет подходящих операций». Reset to active rows. Verify that either account finds the same transfer.
3. **Paging and recovery.** Use at least 51 matching operations including timestamp ties. Verify 50 rows followed by the remaining rows without omissions or repeats. Interrupt a read, retry, switch sections and sign out during a delayed response. Check that old data stays hidden. In a separate session simulate a lost write response, visit «История» and verify no lookup or retry occurs. Return to «Внести» and confirm the original request resolves once.

## Release boundaries

Integration did not deploy the application. DEV-019 remains outside this change. Physical iPhone Safari, Android Chrome, installed PWA and full assistive technology coverage remain unverified. Keep the [DEV-017 Production UAT obligations](23_DEV-017_UAT.md), UX-017-01, RISK-015-01, TD-001, BUG-007-01, TL-008-01, TECH-015-01 and authentication throttling under [existing tracking](../README.md). Repeat the full ADR-014 index, identity, message and diff review before any commit.
