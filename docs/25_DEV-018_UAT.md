# DEV-018 · Local acceptance record

**29 December 2026 · Independent Architecture Re-review PASS · Product Owner accepted 3 of 3 scenarios.** The owner reported acceptance of AR-018-01 through AR-018-09 with no remaining architecture blockers. Integration and deployment were outside this session.

## Candidate and environment

- Branch `dev-018-transaction-history` based on `e96491bc170ed8a9fcdf76189f533d2bb851984f`. The candidate included uncommitted changes. Before recording the results, all 16 reviewed snapshots matched the local files after LF normalization.
- Reviewed ZIP SHA-256 `04992b5fdd95b76077b66ab305bcd3ac6f924489f4cfcf7621a00051915281cf`.
- Windows desktop, Microsoft Edge, disposable browser contexts, local Vite, isolated Supabase Auth and PostgreSQL project `personal-finance-uat018-29a`. API, database and UI bound to loopback. Synthetic owner and fixtures only. No paid services.
- The [approved scenarios](24_DEV-018_History.md) were presented one at a time in Russian. The owner explicitly accepted each one. The observations below separate owner decisions from browser automation and database checks.

## Results

| Scenario | Product Owner response | Assisted checks |
|---|---|---|
| 1 · Amounts and classification | “Да, принимаю сценарий 1” | Ten displayed records matched stored decimal strings. The transfer showed −90 EUR and +100 USD valued at +90 EUR. The linked fee was a separate −1 USD valued at −0.90 EUR. A missing quote remained distinct from a rounded 0.00 EUR. Opening +100, income +25, expense −9, adjustments +7 and −3 and asset sale +450 EUR had the expected types and directions. |
| 2 · Combined filters | “Да, принимаю сценарий 2” | The prepared search for “ёж%_” with both dates set to 15 February 2026, archived account and category, expense and deleted status returned only “Ёж%_ · точно”, marked deleted, −12 EUR. Near matches and adjacent dates were excluded. The owner confirmed the empty active result, reset and the same transfer under either account with the transfer type selected. |
| 3 · Pagination and recovery | “Да, принимаю сценарий 3” | The browser runner verified the ordered sequence 01–50 and then 01–51 with no further page. The first 50 timestamps tied and the last was one microsecond earlier. The owner accepted the paging and receipt demonstration. The separate observer for the owner's final click did not capture a page-51 marker. The sequence check is credited to automation. |

### Supporting evidence

For scenario 1 the runner inserted a newer USD quote of 0.80 EUR after the 0.90 EUR quote, without backfilling history. It reloaded the page and reapplied the same date filter. The ten-row text and list screenshots matched before and after the change. Both screenshots had SHA-256 `7aace342e00bd83e34fbf9504346990c43552865365b723954d45cb8f9ff569f`.

For scenario 3 the runner interrupted the history request until the error was visible and retried successfully. It switched sections, held a real history response until logout, released it and verified login without the ledger, including after reload. A preliminary one-request interruption did not reliably show the failure state in development mode.

The first recovery fixture used a deterministic account ID outside the existing receipt validator's UUID version and variant requirements. The write persisted once but the confirmation timed out. That attempt was excluded from the passing result and its synthetic record was retained. No receipt validation or application code was changed.

The repeat used a separate account with a database-generated UUID and a distinct expense description in a fresh session. The runner dropped the reply after the server saved the 2.50 EUR expense. History showed the pending notice and retained the key with zero lookups and zero additional writes. Returning to “Внести” made one lookup with the original key, displayed the receipt and cleared the pending key. SQL confirmed exactly one matching expense, one creation audit and a completed request. The final database check counted one 2.50 EUR debit on the repeat account.

## UAT session boundaries

The test browser, server and isolated containers were stopped. The database volume was retained. No commit, push, merge, Preview or Production deployment took place during UAT. DEV-019 was not started.

This local desktop acceptance does not cover physical iPhone Safari, Android Chrome, installed PWA, full accessibility, remote CI or Production readiness. All [existing registers](../README.md), UX-017-01, RISK-015-01, TD-001, BUG-007-01, TL-008-01, TECH-015-01 and authentication throttling remain in force. The [deferred DEV-017 manual financial UAT](23_DEV-017_UAT.md), restore testing and all pre-Production obligations remain open. Repeat ADR-014 checks before any commit.

## Integration and closure

**29 December 2026 · DEV-018 Done · 18/48 (37.50%) · €0 additional cost.** The Product Owner authorized integration after independent re-review PASS and UAT 3/3. AR-018-01 through AR-018-09 are closed. UAT-03 remains a mixed result. The owner accepted the demonstration and automation verified the 51-row sequence, failure handling and recovery. No independent observation of the final manual click is claimed.

The approved ZIP digest and manifest matched. Replaying its full patch against the approved baseline reproduced all 16 snapshots. The 14 implementation, migration and test files in the Git index matched the reviewed files exactly. Only documentation changed after re-review.

The implementation ADR-014 audit covered all 159 indexed files, the 17-file staged change, paths, subject and public author and committer identities. Manual review resolved the automated findings as test fixtures, precision boundaries, storage identifiers, configuration examples, public references and integrity hashes.

| GitHub Actions push | Revision | Result |
|---|---|---|
| [dev-018-transaction-history](https://github.com/glebianenko-tech/personal-finance/actions/runs/52587897883) | [a0c0922](https://github.com/glebianenko-tech/personal-finance/commit/a0c09221a062691438d9fcb2aaac3ae9baacc889) | application and database passed, including cleanup |
| [main](https://github.com/glebianenko-tech/personal-finance/actions/runs/52589837114) | a0c0922 | application and database passed, including cleanup |

Protected main advanced by fast-forward from `e96491b` to the identical implementation commit. [Ruleset 30070900](https://github.com/glebianenko-tech/personal-finance/rules/30070900) requires both GitHub Actions checks with a current base and linear history. It prohibits deletion and non-fast-forward updates. No bypass actors were configured. No protection changes or deployment were made.

The [multi-tab PIN investigation](24_DEV-018_History.md#ar-018-07--concurrent-pin-lockout) remains tracked. The original uninstrumented timeout has no conclusive attribution. Keep the parallel lockout regression and separate authentication throttling follow-up. RISK-015-01 remains a Production blocker and TD-001 requires reassessment before DEV-020. The UAT session boundaries and outstanding release obligations above still apply.
