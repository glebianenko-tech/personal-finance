# DEV-019 — Transaction lifecycle implementation plan

**Closed on 31 December 2026.** Architecture Re-review v3 passed and AR-019-01 through AR-019-03 are closed. Independent verification confirmed Automated Acceptance 4/4. The owner waived manual DEV-019 UAT for integration only. [Acceptance register and integration](27_DEV-019_Acceptance.md). Progress 19/48 (39.58%). Additional cost €0.

The approved baseline is `a17685a751b54f20834822401e58f31422160842`. HEAD, local main and remote main matched it before branch creation. The initial working tree was clean. Implementation was isolated on `dev-019-transaction-lifecycle`. The initial implementation authorization excluded integration. The subsequent authorization covers integration only. DEV-020 has not started.

## Scope and dependencies

[FR-TRX-009 and FR-DAT-003](01_SRS_v1.0.md) cover editing, removal and recovery. [US-018, US-019, US-032 and US-057](02_Product_Backlog_v1.0.md) require correct balances and classification. [UI-08](05_UI_UX_Prototype_v1.0.md) opens from [DEV-018 History](24_DEV-018_History.md). The [architecture](03_Solution_Architecture_v1.0.md), [ERD](04_ERD_v1.0.md) and [implementation sequence](06_Implementation_Plan_v1.0.md) remain unchanged.

Reuse DEV-009 authentication and PIN, DEV-010 RLS, DEV-012 account snapshots, DEV-013 historical FX, DEV-014 category versions, [DEV-015 financial requests](20_DEV-015_Income_Expenses.md), [DEV-016 fee links](21_DEV-016_Plan.md) and [DEV-017 reconciliation](22_DEV-017_Reconciliation.md).

## Product Owner decisions

The Product Owner approved these decisions in ChatGPT on 30 December 2026 and subsequently supplied their wording for the repository. This document records them for DEV-019 without changing earlier approved specifications.

| Decision | Approved behavior |
| --- | --- |
| P-019-01 | Income, expense, transfer, currency exchange and linked transfer fee support editing, soft deletion and restoration. Opening balances and reconciliation adjustments use specialized editing and allow deletion and restoration subject to financial integrity checks. Exclude debt payments and vehicle sales from generic mutations. An existing transaction cannot change type. |
| P-019-02 | Ordinary income and expense allow amount, date, description, account and category changes. Transfers allow both accounts, both amounts, date, description and associated fee parameters. Preserve transaction identity, creation timestamp and audit history. |
| P-019-03 | Use the existing `deleted_at` field. Physical deletion is prohibited. Exclude deleted transactions from financial calculations. History deletion requires explicit confirmation. The server validates every applicable constraint before restoration. |
| P-019-04 | Keep separate transfer and fee transactions linked by `parent_transaction_id`. Allow independent fee editing and deletion. Delete the currently active fee with the parent and mark it with `deleted_with_parent`. Restore only the fee deleted with that parent. Independently deleted fees stay deleted. Paired mutations are atomic. Preserve DEV-016. |
| P-019-05 | Description or category changes, deletion and restoration retain the recorded rate and EUR valuation. Recalculate affected valuations when amount, currency or date changes. A missing applicable quote leaves the valuation NULL and incomplete. New market quotes never rewrite historical valuations automatically. |
| P-019-06 | Validate opening uniqueness, chronology and future dates. Recalculate adjustments without the adjustment being edited. Require explicit deletion confirmation for a zero correction. Reject generic mutations of debt payments and vehicle sales. Prohibit restoration to archived accounts and protect archival invariants on all financial changes. Reject an invalid category on restoration with a meaningful error. |
| P-019-07 | Check expected versions before mutation. Reject stale edits without overwriting newer changes and offer reload. Preserve idempotency. An unresolved financial request cannot be bypassed by submitting another mutation. Changes, audit records and request results commit atomically. |

## Mandatory architecture refinements

The following numbering follows the implementation authorization.

1. Extend existing idempotency and pending-request recovery. Preserve legacy hashes, receipts and recovery behavior. Use the existing financial write path.
2. Keep PostgreSQL authoritative. Send exact decimal strings. Use SQL numeric arithmetic, READ COMMITTED and the established lock order. Commit financial rows, audit and request results together.
3. Lock and validate all original and proposed accounts. Archived accounts must have zero balance and no active future movement.
4. Under locks compare the transaction version, transfer and fee versions, and expected membership, including expected absence of a fee.
5. Preserve independent fee editing, selective paired deletion and restoration and immutable deletion causes under DEV-016.
6. Specialize opening and adjustment edits. Preserve opening date bounds and uniqueness. Exclude the edited adjustment from the calculation and recheck freshness under locks. Never store a zero-amount transaction. Require explicit deletion confirmation where applicable.
7. Preserve historical FX for metadata changes, deletion and restoration. Revalue only sides whose amount, currency or date changed.
8. Explicitly reject generic edits, deletion and restoration of transactions linked to debt payments or vehicle sales.
9. Preserve authentication, RLS, RPC permissions, PIN, session isolation and restrictions on financial caching.
10. Implement Russian UI-08. Refresh balances, detail and filtered history after a confirmed server response.

## Implementation sequence

1. Extend the migration chain with an owner-scoped detail read and lifecycle commands in the existing request handler. Keep old data and request formats readable.
2. Apply optimistic guards, account locks, special calculations, per-side FX, fee rules and audit writes inside the database transaction.
3. Extend the typed receipt decoder and shared pending workflow. Open Russian detail and edit views from History. Require confirmation and expose recovery and reload actions.
4. Exercise synthetic database, concurrency, RLS, session and browser scenarios. Package the full patch, source snapshots, migration, evidence, manifest and checksums for independent review before UAT.

## Acceptance criteria

The AC identifiers below organize testable criteria derived from the supplied decisions and mandatory refinements. The authorization supplied the identifier range without separate criterion wording. The evidence column identifies how to verify each criterion. A passing gate does not imply completion of manual UAT.

| ID | Observable requirement | Decision | Verification |
| --- | --- | --- | --- |
| AC-019-01 | Opening a history row shows the owned transaction, status, date, signed sides, category or link where applicable, description, stored conversion or missing quote and available change history in Russian. | P-019-01, 05 | Detail validation, browser, UAT 1–2 |
| AC-019-02 | Edit an income or expense across accounts. Both old and new balances reflect exactly one movement. Amount, date and description persist. Type, ID, creation time and earlier audit entries stay intact. | P-019-01, 02 | SQL, migration inspection, UAT 1 |
| AC-019-03 | A matching active category reclassifies the transaction. A foreign, incompatible, archived or stale category cannot be assigned. The refreshed category filter finds the corrected row. | P-019-02, 06 | SQL, RLS, UAT 1 |
| AC-019-04 | Edit both accounts and amounts, date, description and fee of a transfer or exchange. Same-currency amounts must agree. Distinct accounts and valid fee payer are required. | P-019-02, 04 | SQL, DEV-016 fixtures, UAT 2 |
| AC-019-05 | Cancelling deletion leaves the operation unchanged. Confirmation sets the deletion timestamp, retains the row and removes its effect from active totals. The deleted filter shows it. | P-019-03 | SQL, browser, UAT 2–3 |
| AC-019-06 | Restore a valid deleted transaction exactly once. Invalid accounts, dates, links or categories prevent restoration. The user receives an actionable refusal and balances stay unchanged on failure. | P-019-03, 06 | SQL, browser, UAT 4 |
| AC-019-07 | Editing or deleting a fee independently preserves the transfer. Restore independently only with an active compatible parent and a free fee slot. Reject a conflicting replacement. | P-019-04 | SQL, DEV-016 fixtures, UAT 2 |
| AC-019-08 | Parent deletion marks only its active fee. Restoration clears only that marker and restores the marked fee. Earlier independent deletions remain intact. Failure on either row rolls back both. | P-019-04 | SQL, browser, UAT 2 |
| AC-019-09 | Changing description or category, deleting or restoring after a newer quote preserves original rate IDs, EUR values and missing sides. | P-019-05 | SQL, history fixtures, UAT 2 |
| AC-019-10 | Revalue only changed amounts, currencies or dates. Unchanged sides retain their historical values. Missing quotes yield NULL and partial or missing status, never a fabricated value. | P-019-05 | SQL, FX fixtures, unit |
| AC-019-11 | Opening edits support either sign on the original account. Enforce one active opening, no later than today in Europe/Nicosia or the first active movement, including on restoration. | P-019-06 | SQL, constraints, UAT 3 |
| AC-019-12 | Adjustment preview computes actual minus balance excluding itself as of the selected date. Confirmation recomputes under locks and rejects stale results. Adjustments stay separate from income and expense. | P-019-06 | SQL, reconciliation fixtures, races, UAT 3 |
| AC-019-13 | Zero opening or adjustment corrections offer explicit deletion. Cancel causes no write. A stale zero adjustment preview cannot authorize deletion. No zero transaction is created. | P-019-06 | SQL, browser, UAT 3 |
| AC-019-14 | Block all generic mutations of linked debt principal, interest and vehicle sale transactions. No linked row changes on rejection. | P-019-01, 06 | SQL, shared guard inspection |
| AC-019-15 | Validate original and proposed accounts under lock. Reject restoration to an archived account and any change leaving an archived balance nonzero or an active future movement. | P-019-06 | SQL, account fixtures, lock inspection, UAT 4 |
| AC-019-16 | Stale transaction, parent or fee versions and unexpected fee membership cause an atomic conflict. Reload retrieves the latest state without overwriting it. | P-019-04, 07 | SQL, races, browser, UAT 1 |
| AC-019-17 | Same-key replay returns the prior receipt. A changed payload conflicts. Unresolved requests block a new mutation. Recovery after lost response and PIN uses the original key. Legacy replay still works. Audit or result failures leave no partial writes. | P-019-07 | SQL, upgrade, races, unit, browser |
| AC-019-18 | Reject unauthorized reads and writes, direct DML and malformed requests. Preserve PIN, session separation and cache restrictions. Only confirmed success refreshes balances, detail and applied history results. | P-019-03, 07 and refinements 9–10 | RLS, Auth, browser, UAT 4 |

## Automated test strategy

Use synthetic data and separate temporary Supabase stacks. The owner's reset permission covers only temporary test databases for these runs. Preserve Local volumes and keep Preview and Production untouched.

| Layer | Tests and assertions |
| --- | --- |
| Static and unit | `npm run check` runs lint, Vitest, type checking, build and Playwright. [History](../tests/unit/history.test.ts) and [receipt tests](../tests/unit/transactions.test.ts) validate decimal strings, shape, IDs, versions, dates, rates and replay. |
| Database and migration | `npm run test:db:rebuild` compares clean installations, generated types and populated migration replay. [Lifecycle fixtures](../supabase/tests/database/lifecycle.sql) verify balances, payload rejection, historical FX, pair membership, openings, previews and injected failures. [Concurrent sessions](../scripts/races.ts) exercise conflicting writes and changed fee membership. |
| Authorization | `npm run test:rls` probes owner, foreign, anonymous and service roles and compares database snapshots. `npm run test:auth` checks session lifecycle, revocation and the existing throttling risk. See [RLS probes](../scripts/check-rls.ts) and [Auth checks](../scripts/check-auth.ts). |
| Browser | [Playwright](../tests/e2e/accounts.spec.ts) exercises stale reload and zero cancellation. `npm run test:e2e:auth` uses [real local Auth and PostgreSQL](../scripts/check-browser.ts) to drop a committed edit response, recover after PIN, verify paired removal and restoration, balances, filters and session lockout. |

## Review boundary

Keep ADR-013/014, RISK-015-01, RISK-009-01, TD-001, BUG-007-01, TL-008-01, TECH-015-01, UX-017-01, auth throttling and [deferred DEV-017 financial UAT](23_DEV-017_UAT.md) open. All existing pre-Production obligations remain.

### Contract

- [019 migration](../supabase/migrations/20261230001900_lifecycle.sql) adds an authenticated, read-only `read_transaction(payload)`. Its bound helper checks the active owner and returns a version guard, the selected row, the transfer and relevant fee, applied quote values and a projection of that transaction's audit actions, versions and timestamps. No direct audit access. No new tables, grants for DML or new write endpoints.
- The existing `create_transaction` accepts type `lifecycle` with owner, guard, action and changes. The guard includes the selected ID/version, root ID/version and active or parent-deleted fee ID/version, including explicit nulls. Independently removed fees occupy no slot. The existing hash input and recovery seal remain unchanged. A new `changed` receipt carries action, target and resulting version. Recovery after reload still requires the existing session and PIN checks. Only the owner-scoped key is stored.
- Transfer edits can add a fee, update the active one or keep it unchanged. To remove just the fee, open it and confirm deletion. An independent fee edit cannot change the transfer date. A parent restore only includes a marked fee. Neither timestamps nor descriptions determine membership. The original deferred pair constraints and immutable cause trigger remain enabled.
- Opening and adjustment stay on their original account. Adjustment previews use the optional `exclude` ID, checked against an active adjustment of this owner and account. A zero-difference deletion carries the preview for a fresh comparison. A general explicit deletion is independently available. Changes to one side do not alter another side's stored valuation. A missing quote remains missing until a relevant financial change or confirmed completion.
- [History](../src/features/history/HistoryPage.tsx) retains applied filters and refreshes from the first page after confirmation. The detail screen reloads from the server with balances. Uncertain replies use the existing resolver in «Внести». Rejected edits offer a fresh read. History and balances are derived from committed rows. No separate statistics engine, audit browser or offline financial store was introduced.

## Approved acceptance scenarios

The four UAT references in the criteria identify the scenarios below. All four were executed as Automated Acceptance.

Use synthetic Local data only after the migration has been authorized for that environment. Keep the deferred DEV-017 protocol separate.

1. В «Истории» откройте расход, смените категорию и счёт. Проверьте оба остатка, фильтры, комментарий и версию. Во второй вкладке сохраните другое изменение. Устаревшую карточку обновите после отказа.
2. У перевода с комиссией проверьте обе суммы и курс. Измените описание после появления нового курса. Удалите комиссию отдельно, удалите и восстановите перевод. Комиссия должна остаться удалённой. Восстановите её отдельно и повторите удаление пары.
3. Измените знак начального остатка. Попробуйте дату позже первой операции, затем ноль и отмену удаления. Сверьте корректировку без её собственного влияния. Измените остаток в другой вкладке перед подтверждением и проверьте отказ.
4. После подтверждённой записи сравните остатки и историю. Отдельно проверьте запрет восстановления при архивном счёте или категории. Убедитесь, что отказ не меняет ни одну сторону перевода.

At this stage physical iPhone Safari, Android Chrome, installed PWA, full accessibility, independent review and manual UAT were unverified. No commit, push, merge, Preview or Production authorization is implied.

## Automated verification · 30 December 2026

| Local gate | Evidence |
| --- | --- |
| npm run check | PASS. ESLint with zero warnings, 140/140 Vitest tests, TypeScript, Vite build, 64/64 Playwright tests. Includes a 320 px opening edit, stale version reload and cancellation of zero deletion. |
| npm run test:db:rebuild | PASS. Two matching builds, type parity, repeated migration, 70 race cases, 011–019 upgrade with legacy replay, isolated FX chain. New cases reject unexpected fee membership and a concurrent stale pair delete. |
| npm run test:rls | PASS. All 18 table snapshots unchanged on denied mutations, new detail and lifecycle probes, 39/39 integration tests. |
| npm run test:auth | PASS. Existing throttling risk reproduced with 31 failed password grants without HTTP 429. |
| npm run test:e2e:auth | PASS. Real local Auth and PostgreSQL. Lost edit response recovered after PIN, paired deletion and restoration, filtered history and balances, zero correction cancellation, session lockout and revocation. The first run used an ambiguous fee label. The final assertion checks the deleted row, account and amount. |

The initial structure assertion omitted the new read function. A SQL fixture variable conflicted with an ID column. The new race reused an existing fee fixture. Those were corrected and the rebuild rerun. Additional SQL assertions for missing FX and exact old/new account deltas ran in the later RLS and Auth gates. The request digest and insertion, ordinary creation and request completion blocks were also compared to 017 with LF normalization. No change was found in those blocks.

## Independent Architecture Re-review v3 · 31 December 2026

The v2 reviewer independently verified the baseline and context files, 21 candidate snapshots, checksums and patch replay. The verdict was **CONDITIONAL PASS**. The following changes address the three blocking findings. Their acceptance remains with the independent reviewer.

### AR-019-01 · Linked transaction details

The [detail RPC](../supabase/migrations/20261230001900_lifecycle.sql) now includes the ID, name, currency and type of each referenced account in the owner's transaction snapshot. [UI-08](../src/features/history/TransactionDetail.tsx) displays both signed sides from those references. It uses the cash overview for current cash balances and editable account choices only. It never substitutes zero for an unavailable debt balance. The linked-payment and sale restrictions still apply to every generic mutation. No debt module or new write permission was introduced.

[SQL coverage](../supabase/tests/database/lifecycle.sql) checks the referenced bank and loan accounts of the linked principal. [Browser coverage](../tests/e2e/accounts.spec.ts) verifies a wallet-to-loan payment at 320 px with only the wallet in the overview, both original amounts and missing-rate status visible and no generic actions. These checks cover AC-019-01 and AC-019-14.

### AR-019-02 · Validate the entire card before display

[Detail validation](../src/features/history/detail.ts) shares DEV-018 field, UUID and calendar checks. It requires the complete envelope, transaction rows, guard, account references and event fields. It validates source, timestamps, categories, directions, distinct transfer accounts, per-side FX status and exact EUR values against the selected row's quotes. BigInt verifies rounded decimal strings. PostgreSQL remains the financial authority. Related rows must agree on membership, versions, fee payer, date and deletion cause. An independently removed historical fee may predate a later parent edit.

A missing or inconsistent account, category or financial field prevents the whole card from rendering. A new read is offered. [Unit tests](../tests/unit/history.test.ts) exercise valid and malformed cases. Playwright rejects four invalid replies before a valid retry. This extends AC-019-01, AC-019-09, AC-019-10, AC-019-16 and AC-019-18.

### AR-019-03 · Concurrent lifecycle writes

[Two-session runner](../scripts/races.ts) checks that the first session is idle inside its uncommitted transaction and that PostgreSQL reports its PID blocking the contender before releasing it. [Fixtures](../supabase/tests/database/lifecycle-races.sql) isolate each case. [Postconditions](../supabase/tests/database/lifecycle-results.sql) check the winning key and audit entry, absence of the losing key, exact balance, version, account archive state, deletion state, stored EUR value and transaction count. The runner also compares aggregate request, audit and transaction count deltas. This extends AC-019-12 and AC-019-15 through AC-019-17.

| First session | Contender | Expected contender outcome | Final balance | Original row version |
| --- | --- | --- | --- | --- |
| Archive | Restore | stale_account | 0 EUR | 1 |
| Restore | Archive | nonzero_balance | −10 EUR | 2 |
| Complete FX | Delete | stale_transaction | −10 USD | 2 |
| Delete | Complete FX | stale_fx | 0 USD | 2 |
| Delete | Restore | stale_transaction | 0 EUR | 2 |
| Restore | Delete | stale_transaction | −10 EUR | 2 |
| Record expense | Edit adjustment | stale_preview | −11 EUR | 1 |
| Delete | Identical delete, same key | Identical receipt | 0 EUR | 2 |

The eight cases must produce exactly eight completed requests, eight audit records and one new transaction. Both callers in the last case compare their response to the same exact receipt.

### Fresh v3 verification · 31 December 2026

| Gate | Result |
| --- | --- |
| npm run check | PASS. Lint, TypeScript, Vite, 144/144 Vitest tests and 65/65 Playwright tests. |
| npm run test:db:rebuild | PASS. All 78 two-session cases including eight new outcomes and exact postconditions. Two matching builds, type parity, populated upgrade, legacy replay and isolated FX chain. |
| npm run test:rls | PASS. 39/39 integration tests. Owner-scoped reads, denied mutations and unchanged table snapshots. |
| npm run test:auth | PASS. The existing throttling risk remains open. The local service returned no HTTP 429 for 31 rejected password grants. |
| npm run test:e2e:auth | PASS. Local PostgreSQL and Auth, paired edit and recovery through PIN, deletion and restoration, balances, history, zero cancellation and three-tab lockout. |

The full baseline patch includes the revised 019 migration. Only the temporary schema-test databases were reset under the owner's permission. The v3 package includes fresh gate logs and file hashes comparing the candidate to v2. At v3 submission no Product Owner UAT, deployment, commit, push or merge had taken place. Accepted progress then stood at 18/48 (37.50%), additional costs €0. All listed risks, deferred DEV-017 UAT and pre-Production obligations remain open.
