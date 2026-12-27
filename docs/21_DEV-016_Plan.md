# DEV-016 — Transfers and currency exchange

**DEV-016 Done · Product Owner UAT 15/15 · targeted UAT 3/3 · independent architecture re-review passed**

27 December 2026 · branch `dev-016-transfers` · base `b285cad02dfbe2d2f8ad3daaa91b3cfbfb1a29c1` · 16/48 complete (33.33%). Synthetic data only. Additional cost €0.

## Scope and acceptance criteria

[Implementation Plan](06_Implementation_Plan_v1.0.md) · [US-013, US-017](02_Product_Backlog_v1.0.md) · [FR-TRX-003/004, FR-CUR-001, BR-001/002 and FR-TRX-001 for fees](01_SRS_v1.0.md) · [Architecture and ADR-014](03_Solution_Architecture_v1.0.md) · [ERD §§4.7, 6.2](04_ERD_v1.0.md) · [UI-06, UX-F06/F07](05_UI_UX_Prototype_v1.0.md).

One explicit save in “Внести” creates one manual transfer between two distinct owner accounts. Both balances change on the same effective date. The transfer contributes zero income and zero expense. Only an explicit fee contributes an expense. Preserve both original amounts and currencies, even without exchange rates. Failure rolls back the entire command. Retrying one command produces at most one transfer and one fee.

The application UI stays in Russian. Technical material stays in English. Exclude DEV-017 reconciliation, history, editing, debt workflows, text entry and new providers. DEV-019 is a compatibility check only. This proposal leaves approved specifications unchanged.

## Approved decisions

The Product Owner approved independent fee editing and removal. This decision supersedes the proposed lifetime limit.

| ID | Approved behavior |
|---|---|
| P-016-01 | Allow active bank, cash, wallet and savings accounts. A transfer or fee may leave a negative balance, consistent with DEV-015. |
| P-016-02 | Allow one optional positive fee on the transfer date. Explicitly select either participant as the fee account. Use its currency and an active expense category, including a parent category. Show the category path. No fee means no expense. A third account, further fees or another date require independent manual expenses outside this command. |
| P-016-03 | Enter the transfer amounts before the separate fee debit. Preview the net change per account. If only final exchange amounts are known and no fee is itemized, record those amounts without inventing a fee. Unequal same-currency amounts require a breakdown. |
| P-016-04 | Enter both exchange amounts manually. No separate deal-rate input or derived second amount. Optional description up to 500 characters, blank stored as NULL. Use “Комиссия за перевод” for the fee description. |
| P-016-05 revised | Add nullable `transactions.parent_transaction_id` to the fee expense only. Reserve the link for one transfer and its optional fee. Keep the link through soft deletion. Preserve both IDs in the receipt and a common request ID in audit. |

If the source statement shows 1,002 EUR including a 2 EUR fee, enter 1,000 EUR principal and a 2 EUR source fee. If the destination receives 1,077 USD after a 3 USD fee, enter 1,080 USD gross and a 3 USD destination fee. These are separate examples.

## AR-016-01 — Relationship design

### Recommendation and alternatives

Use a nullable UUID on the expense. The [existing table](../supabase/migrations/20261213000400_transactions.sql) already has a unique (user_id, id) key, mandatory expense categories, a single debit side for expenses and two distinct sides for transfers. A reverse lookup through a unique index finds the fee directly, even when starting from the transfer. No extra table or public endpoint is needed.

| Option | Assessment |
|---|---|
| Shared audit request and receipt only | Useful for replay and traceability. Cannot enforce ownership, cardinality or lifecycle on transaction rows. A later edit has its own request. Reject as the sole link. |
| Nullable parent_transaction_id on the expense | Recommended. The fee identifies its parent directly and the database can enforce one active fee per transfer. The name is generic, so constrain the only allowed meaning explicitly. |
| fee_transaction_id on the transfer | Similar storage cost. Still needs reverse validation on expense updates and uniqueness. Requires creating the fee first or updating the transfer after insertion. No integrity advantage. |
| Dedicated link table | Adds a nineteenth application table, access policies and export handling. Cross-row role checks would still be needed. No current requirement for several relationship types. |

### Database invariants in migration 016

1. Add nullable parent UUID without backfill and a boolean deleted_with_parent defaulting to false. Composite FK `(user_id, parent_transaction_id) REFERENCES transactions(user_id, id)` with ON DELETE RESTRICT and ON UPDATE RESTRICT. A NULL parent leaves independent transactions valid. A missing or foreign parent fails. No cascading delete or automatic unlink.
2. A row CHECK allows a non-null parent only for an expense whose ID differs from its parent ID. A unique partial index on `(user_id, parent_transaction_id) WHERE parent_transaction_id IS NOT NULL AND deleted_at IS NULL` allows one active fee and retains deleted fees.
3. Enforce the parent role and paired fields in the database. A linked expense must reference a transfer with no parent. An active fee requires an active parent, the same date and a debit account on one of its two sides. A transfer cannot itself be a child, which rules out chains and cycles of any length. Independent expenses keep NULL. Disallow changing an existing link, attaching an existing expense, or clearing a link by update. No application hard-delete path.
4. Extend the [009 integrity checks](../supabase/migrations/20261213000900_cross_table_integrity.sql) with a dedicated constraint trigger on inserts and relevant updates. Validate from both directions, including changes to parent type, sides, date, ownership or deletion state. Re-read final rows by ID in a deferred check so a legitimate paired edit can pass through intermediate states. Reject an inconsistent final pair before commit. Guard link immutability immediately. Existing account, opening, FX, category and debt guards remain in force. Reject debt-payment role reuse in either insertion order, including assignment through debt_payments. No debt features are added.
5. Serialize link creation and paired mutations on the parent row before checking the child. Use the same lock order across authorized writers. For debt-role checks, coordinate on the referenced transaction rows and recheck after waiting. The FK and unique index remain authoritative under concurrent inserts. A deferred read alone cannot serialize competing writers. Test both commit orders with independent database connections.

### DEV-019 compatibility

[DEV-019](06_Implementation_Plan_v1.0.md) covers US-018/019/032/057 and UI-08. Proposed future contract for review only.

- Opening either member identifies the complete pair without audit access. Resolve the parent first, lock the parent then its fee, compare expected membership and both versions, and reject stale edits, including a fee added since loading. FX completion may change one version independently.
- A fee may be edited or soft-deleted independently. Its parent remains active. Independent restore requires an active parent, a free active fee slot and valid account, date and category. Historical independently deleted fees need not match a later edit to the parent until restored.
- On transfer deletion mark only its then-active fee deleted_with_parent. On transfer restore restore only that marked fee and clear the marker. Never infer intent from timestamps. At most one marked fee per deleted parent. Revalidate both rows and reject conflicts atomically. DEV-016 provides storage and database invariants only. DEV-019 will perform these actions and audit changes.

### Migration, access and ADR-014

Existing rows remain unlinked, including historical transfers, standalone expenses, debt payments and deleted rows. Never infer links from dates, descriptions or audit. Preserve the 18-table model. Validate the FK and index on fresh and populated local databases. Check migration lock duration on synthetic data. Regenerate database types and review explicit projections, exports and restore ordering (parent before fee). The existing fx_snapshot serializes the whole row, so new snapshots include the nullable field. Older audit JSON and cached receipts remain readable without it. Preserve all historical amounts, versions, balances and hashes.

[DEV-010](10_DEV-010_RLS.md) grants table-level SELECT to authenticated users under owner RLS. The new ID is therefore visible to the active owner. The composite FK prevents a cross-owner pointer. Preserve policies, deny direct DML, restrict internal functions, fix search_path and check auth.uid() and active session in the RPC. Accept no client-supplied parent ID. Validate only with synthetic local identities. Keep public RPC signatures stable.

ADR-014 remains unchanged. Before any separately authorized commit, inspect the file list, full index, diff, author and message, scan and manually resolve findings, and repeat after any index change. Exclude secrets, personal or real financial data, local artifacts and database dumps. No Preview or Production changes. Public deployment remains subject to separate approval and RISK-009-01.

## Implementation sequence

1. [Migration 016](../supabase/migrations/20261226001600_transfers.sql) implements the schema addendum above. The existing SQL function fx_snapshot depends on the transactions row layout. Recreate it in the same migration with its restricted grants. The [catalog check](../scripts/schema.ts) records the two approved fields and FK separately from the original ERD.
2. Extend [manual_transaction](../supabase/migrations/20261226001500_manual_transactions.sql) behind create_transaction and resolve_transaction. Preserve legacy payloads, hashes, keys and receipt formats. Validate exact fields for transfer type, owner, account IDs and expected snapshots, both currencies and amounts, date, description and optional fee with account, amount, category ID and version. Reject extra or inconsistent fields, including supplied EUR values and rates. Compare account metadata as in [DEV-012](15_DEV-012_Accounts.md), since accounts lack a version column. Do not compare computed balances.
3. Under READ COMMITTED, claim the unique owner/key request, then lock FX (13,1), owner profile, accounts in UUID order and fee category if present. Recheck ownership, eligibility, snapshots, opening dates, currency and category version under lock. Insert the transfer first. Use its server-generated ID for the fee in the same SQL transaction. Write one create audit event per transaction, one request result and one receipt with both sides, date, currencies, EUR values and optional fee details including ID. Any failure, including a deferred constraint error, rolls back all rows. Never issue two client saves.
4. Replay identical payloads from the original receipt. Reject a changed payload under the same key, including any fee change. Distinct keys can represent legitimate identical transfers. Do not deduplicate on amounts or date.
5. Update [UI-06](../src/features/transactions/TransactionPage.tsx) and [receipt validation](../src/features/transactions/api.ts). Show one amount for equal currencies and two for exchange. Revalidate amounts when accounts change. Preview net deltas using integer minor units with BigInt. SQL remains authoritative. Show direction, date, fee, missing rates, inline errors and unavailable accounts or categories. Disable double submission. After confirmed success retain type and accounts in session memory, clear amounts, description and fee, and reset the date to today.
6. Preserve [AR-015-01](20_DEV-015_Income_Expenses.md). Store only the UUID in owner-scoped sessionStorage before sending. Block submission if storage is unavailable. After a lost response retry the original in-memory payload and key. After a definitive write rejection stop sending payloads and resolve the same key. After reload resolve after Auth and PIN. The unique request row serializes create and resolve. A valid saved receipt confirms success. Only a verified not_saved result seals an unused key against late delivery and permits corrected entry under a new key. A failed lookup, even with error text not_saved, or a malformed resolution keeps the key and permits lookup only. RISK-015-01 remains if the tab closes or storage is cleared.

## Money and date rules retained

- [DEV-008](07_DEV-008_Decisions.md) and [DEV-013](17_DEV-013_Exchange_Rates.md) cover EUR, USD and RUB. Normalize decimal commas. Validate positive decimal strings with up to 16 integer and two fractional digits before conversion. Reject excess precision. Keep amounts, rates and EUR values as strings in JSON, including audit. No JS Number for money. PostgreSQL numeric(20,4) for originals, numeric(24,12) for rates and numeric(20,2) for EUR. Overflow aborts the command.
- Require equal principal amounts in one currency. For exchange, preserve both entered values. Never infer a fee from a spread or EUR valuation difference. Independently round each side and fee using round(amount × rate_to_eur, 2), ties away from zero. EUR uses 1 without a rate row. Use the latest available rate on or before the operation date, preferring API on ties. For future dates use only available quotes. Freeze applied IDs and values. Missing quotes leave NULL ID and valuation. Two, one or zero known transfer valuations yield complete, partial or missing. The fee has its own status. First fill requires confirmation. Current balance revaluation stays independent.
- DD.MM.YYYY in the UI, ISO in RPC, DATE in PostgreSQL. Today follows Europe/Nicosia. Use the later of the two active opening dates as the inclusive lower bound. An account without opening adds no bound. Future entries receive a receipt immediately and affect current balances from their date inclusive.

## Automated verification plan

| ID | Layer | Required evidence |
|---|---|---|
| A01 | Migration and structure | Fresh install and upgrade from 015 with populated synthetic data. Compare row counts, balances, versions, old receipts and audit. All legacy parent IDs NULL. Check validated composite FK, restrictive actions, partial unique index, triggers, 18 tables, unchanged policies, grants and public RPC count. |
| A02 | PostgreSQL integrity | Using privileged fixtures isolate FK, CHECK and trigger failures. Reject nonexistent, foreign, self, non-transfer, chained and cyclic parents, non-expense children, duplicate active fees or invalid deletion markers, wrong account/date, relinking and debt-role overlap in both orders. Verify parent hard-delete restriction. Assert failures at commit or force deferred constraints before rolling back fixtures. |
| A03 | Paired lifecycle contract | Exercise synthetic SQL changes only. Reject parent-only date, type or incompatible account changes, an active orphan and half-restore of a marked pair. Accept independent fee edits, soft deletion, replacement and valid restoration, consistent paired date changes, deletion and restoration. Check stable IDs and exact balance deltas. A blocked restore rolls back both rows. No DEV-019 endpoints or UI. |
| A04 | RPC and rollback | Verify no-fee and both fee directions. Count transfer, expense, audit and request rows and compare IDs. Inject failure at fee insertion, second audit, result persistence and deferred validation. Verify no partial writes or saved receipt. |
| A05 | Idempotency and [races](../scripts/races.ts) | Concurrent same key, changed fee under one key, distinct keys, both create/resolve orders, competing fee inserts, parent mutation versus fee creation, opposite transfers, account archive or currency change, stale category and FX fill. Check final state, conflicts, no duplicates or deadlocks. |
| A06 | RLS and RPC access | Test anonymous, expired, wrong owner and active owner sessions. Verify no foreign link exposure, no direct DML, no callable private bypass, no forged parent, amount type, rate, category or owner. Test existing income and expense requests and recovery. |
| A07 | Vitest and SQL | Decimal commas, zero, sign, excess digits, limits, overflow, exact large values, half-cent rounding, net preview, equal-currency mismatch, both fee currencies, all FX states, API tie priority, confirmed fill of two sides and independent fee fill. Check date boundaries and mixed opening dates. |
| A08 | Playwright and Vitest | Russian mobile and desktop UI, empty states, offline, storage failure, double click, reload, delayed first delivery, rejected retry, saved and not_saved resolution, malformed receipt and failed lookup. Verify only UUID persistence and DEV-015 regressions. |

Before acceptance run all required local project checks, build, accessibility checks and UAT. Record actual device coverage and any unverified scenarios. Browser mocks alone cannot establish database integrity.

## Initial automated results before remediation

All eight groups ran on synthetic fixtures. Local database checks used the isolated Docker stack unless specified. No remote environment was used.

| Group | Evidence |
|---|---|
| A01 | Two fresh rebuilds matched, including generated types. The [populated upgrade](../supabase/tests/database/upgrade-transfer.sql) preserved existing rows, audit, requests and replay. Local upgraded from 015 without reset. Schema and type checks passed with 18 tables, 159 columns and 39 foreign keys. |
| A02–A03 | [Constraint and lifecycle fixtures](../supabase/tests/database/transfers.sql) passed. Includes independent edits and deletion, replacement, duplicate restore, a deleted parent, protected deletion cause, and selective paired restoration. These are database checks only. |
| A04 | Same SQL suite passed fee insertion, second audit, result persistence, deferred constraint and numeric overflow failures. No partial operation or completed request survived. |
| A05 | All 54 two-session races passed, including 12 added for transfers, fee uniqueness, recovery, account/category changes and FX confirmation. Four isolation levels checked by the existing suite. |
| A06 | RLS, direct writes, foreign links, revoked sessions and private function grants passed. Integration 37/37 on both isolated and existing Local. Auth regression passed with the known Local throttling warning below. |
| A07 | Vitest 101/101 across the project. SQL covered precision, half-cent rounding, opening and future dates, both missing FX sides, confirmed fill and an independent fee valuation. Local FX chain passed. |
| A08 | ESLint, TypeScript and build passed. Playwright Edge 52/52. The separate [real Auth browser check](../scripts/check-browser.ts) dropped a committed exchange response and verified PIN recovery, the fee and both balances. |

A test exposed two immediate clicks sending two identical requests before the disabled state rendered. The synchronous guard now prevents the second submission. The server still enforces idempotency independently.

Known limitations — RISK-015-01 applies after tab closure or storage loss. The existing Local password-grant test recorded 31 refusals without HTTP 429. No change to ADR-013 or ADR-014. Real iPhone Safari, Android Chrome, full assistive technology coverage, a live midnight transition and migration lock duration on large datasets remain unverified.

## UAT checklist — 15/15 PASS

On 27 December 2026 the Product Owner confirmed that U01–U15 passed and approved DEV-016 in UAT. No additional UAT defects were reported.

Start Docker Desktop, then run the following in PowerShell from the project root.

```powershell
npm.cmd run db:start
npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open [Local](http://127.0.0.1:5173/) with the existing test owner. Use “Внести” → “Перевод”. Check the net changes, select “Сохранить”, then verify “Счета”. Use the automated evidence for cases requiring controlled failures, other identities or direct database inspection. Do not remove quotes or change system time on the UAT database. Stop Vite with Ctrl+C and run `npm.cmd run db:stop` after the session.

Use independent synthetic fixtures. A and B hold EUR, C holds USD, D holds RUB. Report changes from starting balances. Use “Счета” and receipts for visible results. A reviewer verifies internal IDs and counts locally where indicated.

| ID | Action | Expected result |
|---|---|---|
| U01 | A → B, 500 EUR | A −500, B +500. One transfer, no fee or parent link, zero income and expense. |
| U02 | A → C, 1,000 EUR → 1,080 USD, source fee 2 EUR | Preview and final deltas −1,002 EUR and +1,080 USD. Only 2 EUR expense. One receipt, two audit events under one request. Fee points to that transfer. |
| U03 | Same principal amounts with only a 3 USD destination fee | A −1,000 EUR, C +1,077 USD. Original 1,080 USD retained. Only 3 USD expense. |
| U04 | A starts at 5 EUR. Send 10 EUR to B with 1 EUR source fee | A ends at −6 EUR, B gains 10 EUR. |
| U05 | Try identical accounts, zero, negative, 1.001, missing exchange amount or fee category | Clear Russian errors and unchanged balances. Disabling the fee leaves no fee fields in the saved command. |
| U06 | C → D with zero, one and two known rates. Confirm missing valuations later | missing, partial and complete respectively. Original amounts and known valuations stay fixed. Fee status is independent. |
| U07 | Exchange 1.01 USD at reference rate 0.5 EUR per USD. Separately transfer 9,007,199,254,740,993.01 EUR | Historical value 0.51 EUR. The large transfer retains every cent. |
| U08 | A opens 10 Dec and B opens 12 Dec of a past year. Try 11 and 12 Dec. Repeat without openings | Reject 11 Dec, accept 12 Dec. Without openings allow dates before account creation. |
| U09 | Save tomorrow’s transfer with fee in a different browser time zone | Immediate receipt. After refresh across Nicosia midnight both legs and fee affect balances exactly once. |
| U10 | Archive an eligible zero-balance account or change the fee category in another session before saving | Entire stale command rejected. Refresh after key resolution. No orphan fee or transfer. |
| U11 | Double-click, lose the response, retry and reload | After Auth/PIN recover one receipt with the same transfer and fee IDs. No duplicate debit. |
| U12 | Delay first submission, reject retry, fail lookup, then resolve separately as saved and not_saved | Only lookup remains available while uncertain. Saved returns original IDs. Late delivery after not_saved has no effect. |
| U13 | Create two identical transfers with fees as separate actions and an unrelated expense of the same amount | Reviewer finds two distinct pairs. Each fee points only to its own transfer. The ordinary expense remains unlinked. |
| U14 | In a local test fixture force fee or audit failure and resolve the key | No success message, balance changes, orphan rows or partial audit. Confirmed not_saved permits a fresh command. |
| U15 | On a populated local upgrade inspect prior operations and open the app as another test identity | Prior entries and balances are unchanged. No foreign transaction or parent ID is visible. |

Future DEV-019 UAT only — independently edit, delete and restore a fee. Verify that transfer restoration brings back only the fee deleted with it, that a new active fee blocks a conflicting restore and that failed restores are atomic. These interactions are outside DEV-016 acceptance.

## Architecture findings register — 27 December 2026

The original UAT acceptance remains 15/15. The initial independent implementation review returned CONDITIONAL PASS. Two separate read-only reviewer contexts rechecked the corrections and returned PASS for AR-016-02/03 and AR-016-04/05 respectively. Their first pass identified malformed HTTP error handling and an invalid SQL test delimiter. Both were corrected before the final verdict. The reviewers inspected source and tests independently. The implementation session ran the automated suites.

| Finding | Severity | Status | Correction and evidence |
|---|---|---|---|
| AR-016-01 | Design | Resolved | The direct fee relationship and independent deletion provenance remain unchanged. |
| AR-016-02 | High | Closed in code review | [TransactionPage](../src/features/transactions/TransactionPage.tsx) retains the original command and rejection in session memory across lookup attempts. A confirmed unsaved transfer clears both accounts, amounts and fee fields. A new command requires explicit confirmation, which further edits reset. [Edge tests](../tests/e2e/accounts.spec.ts) change the destination currency or category version, fail the first lookup, then verify the reset and a fresh UUID. |
| AR-016-03 | Medium | Closed in code review | [Receipt validation](../src/features/transactions/api.ts) checks UUIDs, real calendar dates, currencies, canonical exact strings, EUR identity, feasible historical valuations and a common fee/payer rate. Compares every shared command field when available. Invalid receipts, invalid JSON and malformed write errors retain the key and allow lookup only. [Unit tests](../tests/unit/transactions.test.ts) include precision limits and mismatched receipts. |
| AR-016-04 | Medium | Closed in code review | [Migration 01610](../supabase/migrations/20261227001610_fee_snapshot.sql) replaces only the existing trigger function, retains permissions and calls require_fresh_snapshot. [Races](../scripts/races.ts) cover both fee/debt orders and frozen snapshots at REPEATABLE READ and SERIALIZABLE. |
| AR-016-05 | Low | Closed in code review | [SQL assertions](../supabase/tests/database/transfers.sql) check specific SQLSTATEs and constraint names or trigger messages. Race checks tie each request key to its receipt, transfer, fee and audit entities. [Upgrade checks](../scripts/database.ts) compare the actual [legacy receipt](../supabase/tests/database/upgrade-transfer.sql) at 015, 016 and 01610 as well as persisted state. |

### Recovery contract

Only the owner-scoped UUID is persisted in sessionStorage. A transport failure before an answer permits resending the identical in-memory command with the same key. A definitive rejection switches to lookup. A malformed response permits only lookup. Only a verified saved result or explicit lookup result of not_saved releases the UUID. Reloading loses the in-memory command, so the client then validates the server receipt independently after authentication and PIN. The receipt contains no category, description or rate ID. These remain protected by server-side payload matching and audit. The client checks possible valuation consistency using integer bounds and does not replace the historical quote or calculate balances.

### Remediation verification — 27 December 2026

| Checks | Final result |
|---|---|
| Targeted recovery | 4/4 transaction unit tests and 12/12 Edge cases passed. The full suite also exercised the final valuation bounds. |
| Application | ESLint, TypeScript and build passed. Vitest 101/101 and Playwright Edge 57/57 passed. |
| Database | Two clean rebuilds matched. All 58 concurrency cases passed. Populated 015 → 016 → 01610 upgrades preserved rows, audit, request state and exact receipt output. FX regression passed. |
| Permissions and sessions | RLS and Auth passed with the existing Local throttling warning. Isolated integration 37/37. Real Auth and PIN recovered a committed transfer and fee exactly once after a lost response. |
| Existing Local | Verified migration history through 016, applied only 01610 without reset. Schema, permissions, generated types and integration 37/37 passed. Local stopped with volumes preserved. |

No Preview or Production changes. The limitations recorded in the initial results still apply.

### Targeted UAT — 3/3 PASS, separate from U01–U15

On 27 December 2026 the Product Owner confirmed UAT-R01 and UAT-R02 passed and accepted UAT-R03 based on automated verification. The original 15/15 acceptance stands.

1. **Изменение счёта.** Подготовьте обмен с комиссией. Во второй вкладке измените валюту счёта зачисления без истории. В первой вкладке сохраните перевод. После подтверждённого отказа проверьте, что счета, суммы и комиссия сброшены.
2. **Изменение категории.** Измените категорию комиссии во второй вкладке перед сохранением. После отказа заполните перевод заново. Кнопка «Сохранить» должна оставаться недоступной до явного подтверждения. Измените сумму и убедитесь, что подтверждение сброшено.
3. **Сбой проверки.** По протоколу автоматических тестов проверьте отказ первого запроса результата и некорректную квитанцию. До подтверждения доступна только кнопка «Проверить результат». Повторного списания нет. После подтверждения несохранённой операции новый ввод получает новый ключ.

## Final acceptance and integration

The Product Owner and architect approved DEV-016 on 27 December 2026. AR-016-01 was resolved in design and AR-016-02 through AR-016-05 were closed after remediation. The independent re-review passed.

The ADR-014 inspection covered the complete index, staged diff, filenames, public author and committer aliases, and commit message. [Implementation bd7182f](https://github.com/glebianenko-tech/personal-finance/commit/bd7182f7659f604dfd40c415841ef983ffa6b7b4) passed both application and database on the [working branch](https://github.com/glebianenko-tech/personal-finance/actions/runs/52094733400) and [main](https://github.com/glebianenko-tech/personal-finance/actions/runs/52095523058). Protected main advanced by fast-forward from `b285cad`. Local and remote tips matched. Vite and Local were stopped with volumes preserved.

All existing risks and technical debt remain tracked, including BUG-007-01, TL-008-01, TECH-015-01 and the Local authentication throttling limitation. Reassess TD-001 before DEV-020. RISK-015-01 requires resolution before Production. No deployment was performed.
