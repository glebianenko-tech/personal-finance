# DEV-020 · Acceptance and integration register

1 January 2027 · The Product Owner confirmed independent Architecture Re-review v2 PASS and Independent Automated Acceptance PASS, closed AC-020-01–20 and AR-020-01–08, and authorized integration. No blocking findings remain. [Plan and traceability](28_DEV-020_Plan.md).

## Accepted evidence

| Group | Verified scope | Decision |
| --- | --- | --- |
| AA-020-01 | Audit snapshots, visibility, rollback, no-op and version semantics | PASS |
| AA-020-02 | Replay, payload conflicts, original keys, tombstones and concurrent duplicates | PASS |
| AA-020-03 | Tab closure, browser restart and PIN before lookup | PASS |
| AA-020-04 | Live submission barrier, cross-tab coordination and conditional cleanup | PASS |
| AA-020-05 | Authorization, isolation, lockout, storage and notification faults | PASS |
| AA-020-06 | Exact balances, historical FX, migration compatibility and optimistic conflicts | PASS |

The acceptance execution used Edge, local Auth and PostgreSQL on synthetic data. All 21 read-only browser observations reconciled. The last observation contained 25 completed keys and 32 audit events across the whole fixture. A separate concurrent transfer probe returned equal receipts, one request, two transactions and two matching creation events. EUR 100.00 and 50.00 became 79.00 and 70.00 with a EUR 20.00 transfer and a EUR 1.00 linked fee. Six disposable projects were cleaned up. The independent verdict was supplied separately from execution.

| Approved input | SHA-256 |
| --- | --- |
| Candidate v2 | `c9f20c41e07b4ca3a9a24273286fa68f4fa2022d2b486789121d780f58e165cc` |
| Automated Acceptance | `4a3eec6ae5b319a372ac991074ca6dd68329333fb06a61423c2e888c813ad8f6` |

## Integration

The implementation [1ad4e98](https://github.com/glebianenko-tech/personal-finance/commit/1ad4e98f4fa81dfef48150b9bbc114258e149e3b) matches all 42 reviewed snapshots. Protected main advanced directly from `ba1b6ba8cc45cddd00c06d8b4afef7761d3dd1d9`. Both required jobs passed on the [development branch](https://github.com/glebianenko-tech/personal-finance/actions/runs/53043338705) and on [main](https://github.com/glebianenko-tech/personal-finance/actions/runs/53044429117).

ADR-014 covered the complete 178-file implementation index, paths, diff, message and identities. The separate documentation commit requires its own audit and the same branch and main checks. The final closure report records both commits and all four workflow runs. The total becomes **20/48 (41.67%)** only after successful documentation integration and final main CI. Additional cost EUR 0.

## Remaining obligations

- **RISK-015-01 remains open.** Clearing or losing storage, browser eviction and distinct profiles, devices or PWA partitions can remove or isolate a marker. Reconcile unresolved outcomes before re-entry. A delayed notification can postpone a banner. The durable slot is checked on each write.
- **RISK-009-01 remains a target-environment requirement.** Frankfurt test approval is limited to that environment. Local again returned no HTTP 429 across 31 rejected password grants. Verify rate limiting, recovery and session controls before Production.
- Keep TD-001, BUG-007-01, TL-008-01, TECH-015-01, UX-017-01 and all other open technical debt, defects and risk dispositions. Preserve ADR-013, ADR-014 and ADR-015.
- DEV-017 manual financial UAT remains mandatory before Production. The DEV-019 manual waiver covers integration only. Preserve security, encrypted backups, restore drills, accessibility, physical-device, PWA and release requirements.
- D-10 fixes AI spending permanently at EUR 0. No paid fallback or billing activation. The first personal functional milestone remains DEV-028 followed by mandatory Production readiness. No deployment or subsequent task is authorized by this record.
