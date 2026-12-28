# DEV-017 · Acceptance and integration decision

**Manual UAT — WAIVED by the Product Owner for DEV-017 integration on 28 December 2026.** Manual UAT was not fully executed. The previous 14/14 PASS declaration is withdrawn. No manual result is credited. The owner authorized integration based on successful automated verification and the final independent Architecture Review. All nine review findings are closed. Deployment is outside this authorization.

Branch `dev-017-balances-reconciliation` · baseline `e95f9ef1455359242552bcdf70fa3286869f7c05` · €0 additional cost.

## Mandatory pre-Production acceptance · OPEN

Before Production, the Product Owner must complete the [12 original exercises and two supplements](22_DEV-017_Reconciliation.md) against an identified isolated environment with synthetic data. Record the tested revision, environment, dates, devices, actual results and explicit owner decision for each exercise. Check the relevant balances, transaction and audit counts, FX completion, income and expense aggregates and duplicate protection. Retain sanitized evidence and resolve any blocking discrepancies before release. This waiver does not carry forward to Production.

## Acceptance register

The mapping below covers all 15 approved requirements in Section 7 of the technical plan. It describes planned coverage. WAIVED applies to the integration decision only.

| Exercise | Owner verdict | Approved UAT IDs | Acceptance check |
|---|---|---|---|
| 1 | WAIVED | 03 | Decrease the actual balance, cancel once and then confirm the debit. |
| 2 | WAIVED | 04 | Equal balances produce no transaction or financial creation audit. |
| 3 | WAIVED | 02, 05, 15 | Save a negative balance and then increase it. Ordinary income and expense totals remain unchanged. |
| 4 | WAIVED | 08 | A historical adjustment changes subsequent balances and retains later operations. |
| 5 | WAIVED | 09, 10 | Reject dates before opening and after today. Allow the opening date. |
| 6 | WAIVED | Regression | Future ordinary expenses retain their effective date and prevent premature archive. |
| 7 | WAIVED | 06 | Preserve native USD through exchange, fee and reconciliation. |
| 8 | WAIVED | 07, 14 | Preserve native RUB without an applicable quote and show incomplete valuation where required. |
| 9 | WAIVED | 11 | A second-tab movement invalidates the first preview and requires a fresh confirmation. |
| 10 | WAIVED | Regression | Validate precision, invalidate changed drafts and restrict archived accounts. |
| 11 | WAIVED | 13 | Recover an interrupted request without duplication across reload, PIN and screen changes. |
| 12 | WAIVED | Accessibility | Keyboard navigation, visible errors and narrow layout. No device-specific claim. |
| Supplemental UAT-01 | WAIVED | 01 | Check a combined income and expense against the account list, card and reconciliation. |
| Supplemental UAT-12 | WAIVED | 12 | A double confirmation produces one write, one adjustment and one creation audit. |

### Evidence boundary

The dedicated UAT database had no accounts or transactions at shutdown. A read-only check of an isolated copy found zero recorded inserts or deletes in both tables. The only request initialized categories and all five audit rows concerned category creation. This evidence cannot substantiate manual financial acceptance. The automated results below come from separate isolated tests.

## Independent review and verification

The Product Owner communicated the final independent verdict and closure of every finding below.

| ID | Status | Scope and supporting evidence |
|---|---|---|
| AR-017-01 | CLOSED | Concurrent writes and stale previews. The server recomputes under locks and rejects changed state. |
| AR-017-02 | CLOSED | Atomic transaction, audit, idempotency, lookup and rollback after failures. |
| AR-017-03 | CLOSED | Inclusive historical balances, opening boundary, Nicosia dates and later movements. |
| AR-017-04 | CLOSED | Exact decimal arithmetic, single-sided adjustments, native currencies and historical FX. |
| AR-017-05 | CLOSED | Shared owner-scoped pending key and recovery across Accounts and Transactions. |
| AR-017-06 | CLOSED | Zero difference leaves the financial ledger and audit unchanged. |
| VER-017-01 | CLOSED | Four additional real PostgreSQL races covered income, transfer with fee, rename and a changed quote with the same rounded EUR value. |
| VER-017-02 | CLOSED | A 123.45 RUB adjustment retained its native value after explicit completion at 1.23 EUR. Positive and negative adjustments preserved ordinary counts and sums. |
| VER-017-03 | CLOSED | The real Edge double-click check matched one browser write to one adjustment and one creation audit by request key after lost response and PIN recovery. |

Recorded targeted results were 102/102 Vitest tests, 59/59 Playwright tests and 68/68 database races. Lint, typecheck, build, rebuild, populated upgrade, FX and real Auth/PIN browser checks passed. Earlier isolated and existing Local integration suites each passed 38/38. These figures describe the local verification runs.

## Non-blocking backlog

**UX-017-01 · Consistent Back navigation · OPEN.** Apply a consistent Russian “Назад” action across nested screens. Return to the preceding screen with context preserved, avoid submitting a form on Back and retain recovery for any pending financial request. Confirm the detailed UX and scheduling separately. No navigation change was made during acceptance.

## Environment and risk register

The test Edge session and Vite runner were stopped. Supabase stopped normally for the dedicated UAT project. Main Local and the schema-test project were already stopped. No project containers or listeners remained on checked development, test and database ports. The same eight project volumes were present before and after shutdown. No reset, volume deletion, personal-data update, Preview change or Production deployment was performed.

- RISK-015-01 remains a Production blocker for tab closure or lost session storage before resolution.
- BUG-007-01 remains open for Docker port exposure. The UAT gateway published on all interfaces with Windows Firewall enabled. Remote reachability was not tested.
- TD-001 remains open for reassessment before DEV-020. TL-008-01 retains the READ COMMITTED requirement. TECH-015-01 retains Windows Playwright/Vite shutdown tracking.
- Authentication throttling remains tracked. Existing ADR-013, ADR-014 and prior risk decisions remain unchanged. See the [project registers](../README.md).
- Physical iPhone Safari, Android Chrome, installed PWA, full assistive technology coverage, live midnight transition and large-ledger performance remain unverified.

## Integration and closure

**DEV-017 closed on 28 December 2026 · 17/48 (35.42%) · €0 additional cost.** The Product Owner authorized integration under the waiver above. The pre-Production manual financial UAT gate remains open. UX-017-01 stays in the backlog.

The ADR-014 audit covered the complete 151-file index, the 22-file staged change, filenames, commit message and public author and committer identities. Manual review resolved the automated matches as public references, integrity hashes, templates and synthetic fixtures.

[Implementation 5097648](https://github.com/glebianenko-tech/personal-finance/commit/509764869cea563e86771a5f3396f785a743846c) passed both application and database jobs on the [development branch](https://github.com/glebianenko-tech/personal-finance/actions/runs/52374253569). Protected main advanced by fast-forward from e95f9ef. [Main CI](https://github.com/glebianenko-tech/personal-finance/actions/runs/52375497744) passed both jobs, including cleanup. No deployment was performed.

### Integration controls

The approved baseline was reproduced from the two reviewed patches and all 19 code, migration and test files matched. Acceptance corrections affect documentation only. ADR-014 applies before every commit. Both application and database must pass for the exact branch commit before fast-forward and again on main. Keep the existing branch protections and deployment restrictions.
