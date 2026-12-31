# DEV-019 · Acceptance and integration

## Acceptance register · 31 December 2026

Independent Architecture Re-review v3 passed. AR-019-01 through AR-019-03 are closed. The Product Owner authorized integration after independent verification of Automated Acceptance (4/4 PASS). The earlier manual UAT-01 PASS was withdrawn. Manual DEV-019 UAT is waived for integration only. No manual PASS or Production readiness approval is recorded.

| Automated Acceptance | Verified result |
| --- | --- |
| 01 · Expense | Account, category, description and filters updated. Balances changed from 87.50 and 50.00 EUR to 100.00 and 37.50 EUR. A stale edit was rejected and the latest version 3 reloaded. |
| 02 · Transfer | The 90 EUR to 100 USD transfer retained its historic 0.90 rate after a newer 0.80 quote. Independent fee deletion survived parent restoration. Paired deletion and restoration finished at versions 6 and 5 with 109 EUR and 100 USD. |
| 03 · Reconciliation | Sign change, invalid opening date rejection and cancellation of zero deletion passed. A competing purchase invalidated the preview. Recalculation excluded the adjustment and changed −112 EUR by −3 EUR to −115 EUR. |
| 04 · Restoration | History and accounts agreed after a confirmed update. Archived account and archived fee category attempts left all three balances at 120, 20 and 0 EUR with both transfers and the fee deleted. |

Real Edge with two tabs and isolated PostgreSQL, synthetic data only. The independent reviewer checked archive integrity, reran the offline verification scripts and verified 20 snapshots and integrity of 33 screenshots. Live browser and database execution was performed in the original run only. Individual visual inspection of all screenshots was outside independent verification. The 14 transaction identities were unchanged, with 13 successful commands, five expected rejections, 40 completed requests with distinct keys including setup and 15 new transaction audit entries. No duplicates, partial changes or balance discrepancies were found.

| Local evidence | SHA-256 |
| --- | --- |
| Architecture Re-review v3 | `adcb4385fc579f2f2f93adfa4e91f878ddaf60b6b1e9eef26edabee2fbe308b0` |
| Automated Acceptance | `b37517051569eda82bc06f693e75a49d46d86b24dc98aaeb99de9c23f8c74523` |

## Release obligations

All existing risks, debt and pre-Production obligations remain open, including RISK-015-01, RISK-009-01, TD-001, BUG-007-01, TL-008-01, TECH-015-01, UX-017-01, authentication throttling, parallel PIN lockout regression and the [deferred DEV-017 manual financial UAT](23_DEV-017_UAT.md). Preserve ADR-013 and ADR-014. Reassess TD-001 before DEV-020. No Preview or Production deployment is authorized.

## Integration

**DEV-019 Done · 19/48 (39.58%) · additional costs €0.** The Product Owner authorized fast-forward integration after independent verification. The implementation commit [6726c0f](https://github.com/glebianenko-tech/personal-finance/commit/6726c0fa1dc100a34941df9efd2277460c462470) matches all 24 reviewed v3 snapshots. Protected main advanced from `a17685a751b54f20834822401e58f31422160842` to this commit by fast-forward. [Ruleset 30070900](https://github.com/glebianenko-tech/personal-finance/rules/30070900) required a current base, linear history and both GitHub Actions checks. No protection changes or bypass were used.

The ADR-014 implementation audit covered the 167 indexed files, staged changes, paths, subject and public author and committer identities. Manual review resolved the findings as synthetic fixtures, numeric boundaries, identifiers, configuration references, links, ignore rules and checksums. Local acceptance evidence stayed outside Git.

| GitHub Actions push at 6726c0f | application | database |
| --- | --- | --- |
| [dev-019-transaction-lifecycle](https://github.com/glebianenko-tech/personal-finance/actions/runs/52859425657) | PASS | PASS |
| [main](https://github.com/glebianenko-tech/personal-finance/actions/runs/52866032400) | PASS | PASS |

Both runs included the five [verification gates](26_DEV-019_Plan.md) and test environment cleanup. The implementation and acceptance history remain separate from this documentation update.
