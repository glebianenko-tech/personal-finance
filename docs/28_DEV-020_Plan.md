# DEV-020 · Audit, idempotency and core tests

**Final decisions · 1 January 2027.** Architecture Re-review v2 PASS. Independent Automated Acceptance 6/6 PASS. AC-020-01–20 and AR-020-01–08 CLOSED. The [acceptance and integration register](29_DEV-020_Acceptance.md) supersedes pending statuses and earlier progress figures below. The original implementation plan and candidate evidence are retained as history.

## Historical implementation authorization

Implementation authorized against ba1b6ba8cc45cddd00c06d8b4afef7761d3dd1d9. Architecture Plan Review CONDITIONAL PASS. US-027, US-058, FR-DAT-002, FR-TRX-009, UI-08 and UX-F16. Project progress remains 19/48 (39.58%), additional costs EUR 0. No integration or release approval.

## Approved decisions and protocol before implementation

D-020-A01–A08 and D-020-P01–P07 approved with AR-020-01–04. Reuse operation_requests and audit_log. Preserve READ COMMITTED, active owner checks, RLS, RPC permissions, optimistic guards, historical FX, numeric strings and established lock order. No new financial write path or server-side pre-reservation. Preserve existing updates including version increments and audit when values match. Keep TD-001 open. npm metadata and the [support matrix](https://typescript-eslint.io/users/dependency-versions/) agree on typescript-eslint 8.79.0 requiring TypeScript >=4.8.4 <6.1.0. Project TypeScript 7.0.2 is outside that range. Keep Babel, ESLint 10.17.0, tsc, Node 26.15.0 and the lockfile unchanged.

### AR-020-01 · PostgreSQL protocol

Additive migration 020 appends nullable constrained request_family to operation_requests (ERD §4.18 addendum). Tag only new reservations inside the existing writers. Values are account, category, initialization, fx and manual. NULL means legacy. Do not backfill. Retain all original digests, including category name trimming, JSONB ordering, decimal string representations and the manual recover flag. Keep the unique owner/key pair, original result, completion timestamp, audit and financial changes in the same transaction. Same-command replay returns the original receipt before rechecking mutable references. Different valid command or payload conflicts. A failed write rolls back its reservation. An incomplete result remains blocked.

Keep create_transaction and resolve_transaction unchanged on the wire. The latter accepts owner only in payload and returns the original saved, changed or unchanged receipt or the exact not_saved tombstone. Retain legacy manual validation. The fixed initialization key is reserved for initialize_categories. Repeat that RPC with its original fixed key only. Never tombstone it. Its receipt is initialized=true whether five seed rows or zero were inserted.

New authenticated RPC resolve_command(request_key uuid, payload jsonb) accepts exactly owner (active auth.uid as text) and family (account, category or fx). No table access or payload lookup for clients. Reject other operations, the reserved initialization key, wrong owners and malformed input. On key absence atomically insert a completed family-tagged tombstone with a distinct resolver digest. The same unique index makes it wait for an in-flight winner. Re-read in a fresh statement on conflict. Return only {family,state}. State saved means a completed command with an audit event, unchanged means a legitimate successful no-op, not_saved means the resolver closed the key first. A late write conflicts. No business audit on resolver, replay, rejection or genuine no-op. Wrong family raises payload_conflict. Raise incomplete_request for incomplete rows and legacy_unresolved for untagged non-manual recovery. Never infer a legacy family from a receipt. Keep the marker on any unknown outcome. Reconcile with authenticated history including future movements, affected accounts, categories and rates. Have an authorized operator verify the exact owner/key, completion and linked audit privately before any manual remediation. Never clear a key on a balance check or timeout alone. Exact historical replay remains available with the original payload.

### AR-020-02 and AR-020-03 · Browser

One durable owner slot per origin and browser storage partition. IndexedDB read/write transactions serialize acquisition and conditional cleanup. The random request UUID identifies the generation. Store only technical owner, UUID and family under a versioned schema. Keep financial commands in current-session memory only. Import legacy manual sessionStorage UUIDs before writes, preserve distinct pending keys until resolved. A Web Lock protects an active submission from other tabs including resolvers. No network activity inside an IndexedDB transaction. BroadcastChannel only signals changes. Always re-read authoritative state. No timeout release or automatic replay of a lost payload. Allow an exact retry only in the initiating session with its original key. A blocked submission must never turn into a delayed new command.

Gate implicit initialization too. Recovery uses the existing manual lookup or the minimal command resolver. Do not submit a new draft while resolving. Refresh server data after confirmation. Fail closed on unavailable synchronization, corrupt records, storage errors, invalid replies and session changes. Preserve only technical markers across logout and five-attempt PIN lockout under D-020-P03, an explicit narrow clarification to FR-AUTH-002/D-09. Clear credentials and access grants as before. Require authentication as the same owner and the existing PIN gate before recovery. Never publish financial data through notifications, storage or logs.

### AR-020-04 · Remaining risk

RISK-015-01 stays open for Production. Clearing or eviction of website data, loss of a profile, different devices, private contexts and separate installed-PWA/browser partitions can erase or isolate a marker. A missing marker cannot prove non-delivery. Check history including future entries and seek reconciliation before re-entry if uncertain. No guarantee across partitions or against deliberate local tampering. Old tabs must finish outstanding work before upgrading. No financial cache or offline success.

## Sequence and acceptance

1. Extend SQL reservations and resolver, schema dictionary, type generation and grants. Verify populated upgrades and historical replay without editing migrations 001–019.
2. Coordinate all owner writes, initialization and recovery. Preserve the existing active-owner, session, PIN and retry boundaries.
3. Exercise SQL fixtures, two real sessions with pg_blocking_pids, RLS, Vitest and browser barriers. Only positively identified disposable DEV-020 test databases may be reset. Never reset Main Local, persistent, Preview or Production databases.
4. Run check, test:db:rebuild including FX, test:rls, test:auth and test:e2e:auth. Verify types and cleanup. Submit sanitized review evidence. Independent review and Automated Acceptance remain separate gates.

| AC-020 | AA-020 | Required evidence |
| --- | --- | --- |
| 01–02 | 01 | Nonzero opening creates one account, one transaction and two linked audits. Check old/new snapshots, immutable IDs, amounts and versions. |
| 03–04 | 01 | No partial visibility. Inject audit and result failures. Zero net changes to requests, transactions, balances and audits. |
| 05 | 01 | Zero adjustment and existing manual quote add one request but no audit. Identical accepted category update increments version and creates one audit. |
| 06–07 | 02 | Two identical calls share one ID, receipt and audit. Changed payload and cross-command reuse leave all rows unchanged. |
| 08 | 02 | Blocked concurrent duplicate returns winner receipt. From 100.00/50.00 EUR a 20.00 transfer with a 1.00 fee yields 79.00/70.00, two IDs, two audits, one request. |
| 09 | 06 | Verify populated upgrade hashes, receipts, old rows and exact replay. Unknown history stays unresolved. |
| 10 | 02 | Lost reply after 12.50 expense leaves 87.50 EUR. Resolver first leaves 100.00, one tombstone and zero financial effects. |
| 11–12 | 03–04 | Close tab and restart browser with same profile. No duplicate key or implicit write. Barrier tests protect live requests and late responses. |
| 13 | 05 | Deny submission on storage failure, corrupted markers or unknown status. Test logout, expiry and restart. |
| 14–15 | 06 | Check decimal balances and historical 90.00 EUR for 100.00 USD at 0.90 after a new 0.80 quote. Missing FX stays NULL until confirmed completion. |
| 16 | 06 | One optimistic winner. No audit or financial effect for stale guards and previews. |
| 17–18 | 05 | Reject anonymous, foreign, expired and revoked sessions. Verify effective grants, system table isolation, minimal storage and parallel PIN lockout. |
| 19 | 01–06 | All five gates, FX, type parity, cleanup and security regression. |
| 20 | 01–06 | Independent Architecture Review and independent Automated Acceptance on the exact candidate with reproducible evidence. |

Keep ADR-013/014, D-02 as tightened by D-10, protected main, RISK-009-01 target-environment verification (Frankfurt test closure only), BUG-007-01, TL-008-01, TECH-015-01, UX-017-01, deferred DEV-017 manual financial UAT (12+2), DEV-019 integration-only waiver, backup, restore, mobile devices, PWA, accessibility and all other release obligations. No future feature implementation.

## Decision register and scope

| Approval | Implementation boundary |
| --- | --- |
| D-020-P01 | Account creation, editing and archival, category seeding, creation, editing, archival and restoration, manual rates and missing FX completion, all manual transaction commands including lifecycle and reconciliation share recovery. Scheduled system jobs keep their own contracts. |
| D-020-P02 | One pending writer for an owner in a shared storage partition. No queued second click or initialization around it. |
| D-020-P03 | Logout removes access. Only the technical owner key and request key/family survive in the recovery database. The legacy per-tab manual UUID remains compatible. |
| D-020-P04 | Local coordination only. A server reservation first occurs inside the writer or a deliberate recovery call. See AR-020-04. |
| D-020-P05 | Preserve idempotent repeats, valid no-ops and audited updates as distinct outcomes. |
| D-020-P06 | Reproducible tests and sanitized evidence go to independent review. Independent Automated Acceptance is pending. |
| D-020-P07 | Use a positively identified disposable stack only. No Main Local reset or environment promotion. |

Migration variant B. The discriminator is server assigned. A fixed-key initialization replay has only its historical acknowledgement and never goes through resolve_command. In the non-manual resolver, saved requires an associated audit. Only a completed FX quote receipt with an ID can produce unchanged without one. A submitted decimal string is part of the existing command hash. Even equivalent numbers with different textual representations may conflict. Preserve normalized category names. Index arbitration precedes business locks. No financial operation is retried by a timer.

The recovery database is personal-finance.recovery.v1, object store pending. A strict read/write transaction checks the slot before inserting. The Web Lock of the same name suffixed by the owner spans the network request. A second tab cannot take it while occupied. A notification contains only the word changed. A surviving key after the lock is lost blocks new commands. Reopen «Внести» for lookup. A legacy manual key can also select this page on sign-in. If the resolver wins before delayed delivery, its completed not_saved row irrevocably closes that key. If the writer wins, the resolver reads the committed outcome. If one writer rolls back, a waiter may proceed. Only a live scope with a matching session identity, verified user and matching slot head can settle a result. Distinct imported manual keys are reconciled one at a time. Return to «Внести» for any remaining key. A separate intentional command must have its own key.

## Verification map

The entries below describe executable assertions. Independent verdicts are reserved for the reviewer. AA-020-01 covers audit and atomicity, 02 replay and ordering, 03 restart, 04 cross-tab coordination, 05 security and failure handling, 06 financial and migration regressions.

| AC-020 | AR-020 | Evidence in the candidate |
| --- | --- | --- |
| 01 | 01 | scripts/check-recovery.ts joins the original key, account ID, opening ID and both creation events. |
| 02 | 01 | recovery.sql in supabase/tests/database checks old and new category snapshots, transfer and child fee snapshots and parent identity. |
| 03 | 01, 02 | scripts/races.ts uses pg_blocking_pids and a separate observer before release. Check committed counts again after release. |
| 04 | 01 | recovery.sql aborts at audit insertion and result update for account, category, FX and expense. Compare every row of six tables. |
| 05 | 01 | Same-name category update v1 to v2 has an event. Same manual rate with a different key has none. reconciliation.sql covers zero adjustment. |
| 06 | 01 | Exact receipt and ledger equality on repeated expense, transfer and account commands. Normalized category replay is identical. |
| 07 | 01 | Changed decimal representation, wrong family, wrong command and invalid recovery rejected. No extra effect on late delivery. |
| 08 | 01, 02 | Duplicate and conflicting writes, two resolvers and two rollback races. Check scripts/races.ts and the rebuild log. |
| 09 | 01 | scripts/database.ts compares populated pre/post-020 ledgers, all old request fields, audit and exact five-family replay. Unknown rows retain NULL. |
| 10 | 01, 02 | recovery.sql checks resolver-first then fresh-key delivery and lookup. Browser blocks the reply after a real commit. |
| 11 | 02, 03, 04 | scripts/check-recovery.ts closes both pages and process, restarts the same profile and requires PIN before recovery. |
| 12 | 02 | Second tab tries an account submission, lookup and category initialization during the barrier. A replaced generation survives a late response in accounts.spec.ts. |
| 13 | 02, 03, 04 | Invalid markers, unavailable locks or IndexedDB, mismatched response and storage exceptions retain protection. |
| 14 | 01 | EUR 79.00 and 70.00 with a linked fee, EUR 87.50 after a recovered expense. Check exact PostgreSQL numeric values. |
| 15 | 01 | recovery.sql verifies USD 100.00 frozen at EUR 90.00. fx.sql checks missing valuation and explicit completion. |
| 16 | 01, 02 | Lifecycle races verify exact versions, stale preview and archival conflicts. Two browser tabs reject obsolete account and category changes. |
| 17 | 01, 03 | structure.sql, check-rls.ts and integration tests verify effective privileges, RLS, failed RPCs, session revocation and no system row leaks. |
| 18 | 02, 03, 04 | Exact marker shape, foreign marker preservation, lockout, logout and reauthentication. No credential grants through recovery. |
| 19 | 01–04 | See the five gate logs, generated types, FX checks, cleanup and Git evidence in the review package. |
| 20 | 01–04 | OPEN. Both independent decisions are required on the reviewed candidate. No closure or release inferred. |

## Historical v1 implementation report · 31 December 2026

Branch dev-020-audit-idempotency, working tree candidate. Candidate v1 included the additive resolver, durable browser coordination, session-bound conditional cleanup, new database types, cross-family and recovery regressions. All five local gates passed. No remote CI run or integration. The independent review package contains the exact inventory, patch, before/after snapshots, writer comparison, environment and gate logs.

| Gate | Observed result |
| --- | --- |
| npm run check | PASS. ESLint, 146 unit tests, TypeScript, build, 70 browser tests. |
| npm run test:db:rebuild | PASS. Two matching builds, type parity, populated upgrade through 020, all five families replayed, 86 two-session checks and FX including signed scheduled requests. |
| npm run test:rls | PASS. Four roles, table snapshots, denial paths and 40 integration tests. |
| npm run test:auth | PASS. Session and revocation tests passed. Local returned no 429 across 31 rejected password grants. Retain the target-environment requirement. |
| npm run test:e2e:auth | PASS. Real Auth and PostgreSQL, Edge process restart, in-flight barrier, PIN, parallel lockout and exact database assertions. |

All eight new blocking checks passed with a separate visibility probe. Eight keys resulted in five EUR 1.00 openings, ten matching audits and three tombstones. In the restart case the live SQL delta was one account, one EUR 100.00 opening v1, two matching audits and one completed request. No duplicate or implicit command was observed. The isolated test stack was stopped, its temporary volumes and profile removed. Main Local was never reset. The previous DEV-019 UAT containers were stopped for local port isolation with data preserved.

The gates establish local implementation evidence only. Independent review and independent Automated Acceptance remain pending. Progress stays at 19/48 (39.58%). Additional costs EUR 0.

## Candidate v2 · Findings and review boundaries

The independent v1 verification established the integrity and replayability of the archive. It did not repeat the live suite. The v1 verdict was CHANGES REQUIRED. The following entries are submitted for independent re-review. No finding is independently closed here.

| Finding | Change | Evidence and expected invariants |
| --- | --- | --- |
| AR-020-05 | Resolve the IndexedDB operation on commit before attempting either notification. Isolate channel and local event errors. Refresh on focus and always read under the owner lock. | accounts.spec.ts injects reservation and settlement failures separately. check-browser.ts and check-recovery.ts throw from real channel delivery during both phases. Committed outcomes remain confirmed. Failed durable operations still block. |
| AR-020-06 | Each local process draws a fresh 96-bit random project suffix. No CLI target name is read from the caller. A separate read-only integration probe receives the validated parent project name. CI retains its isolated namespace. | disposable.test.ts models foreign and stopped resources, wrong mounts, changed daemon, volume, network and container identities, missing ownership and permitted replacement. Live gate logs record preflight, every authorized reset and cleanup. |
| AR-020-07 | In the live browser, lose the server reply only after successful delivery. Reconcile category and quote retries and manual expense and transfer lookups against SQL. Also exercise category and FX lookup after page reload and PIN. | Tables and audit snapshots are joined through original keys and receipt IDs. One expense yields USD -1234.61. A separate EUR 10.00 to USD 12.00 transfer and USD 1.00 fee yield EUR -10.00 and USD -1223.61. Category and manual rate recovery add no transactions. |
| AR-020-08 | D-10 takes precedence in AGENTS.md, README and documents 01–07. Historical wording stays visible with explicit supersession. | Permanent EUR 0. No budget increase, billing, paid model or external activation. No DEV-021–028 implementation. |

### Disposable test boundary

Run gates sequentially in a trusted, exclusive local Docker environment. Do not mount persistent data. A new process inspects the local socket and daemon plus project containers including stopped ones, volumes and networks before startup. A second empty check precedes CLI start. A live proof binds the network, resource set, running DB container and local data volume. The DB identity may change only across an authorized reset. Recheck the CLI configuration and binding before reset and cleanup. Never adopt a leftover stack. A gate releases its own resources with stop --no-backup and checks emptiness. The next gate must establish ownership independently. If ownership cannot be proven, stop and investigate privately. Do not delete unknown resources to make preflight pass. These controls assume a trusted local daemon and no hostile administrator replacing resources during a CLI call.

### Remaining risk register

- RISK-015-01 remains open. Browser storage eviction or deletion, loss of a profile, distinct devices, private modes and separate PWA storage still require reconciliation. A lost notification can delay a banner until focus or another refresh. Every financial command checks the durable slot independently.
- RISK-009-01 remains a target-environment obligation. Its prior Frankfurt test disposition is unchanged. Preserve BUG-007-01, TL-008-01, TECH-015-01, UX-017-01, TD-001 and all prior technical debt. No dependency change.
- ADR-013 and ADR-014 remain mandatory. No Production readiness inferred. Preserve backup and restore drills, security checks, real-device and accessibility checks, mandatory DEV-017 manual financial UAT and the integration-only scope of the DEV-019 waiver.
- Independent Architecture Re-review and Independent Automated Acceptance are pending. The archive verifier checks integrity and patch reproduction offline. It cannot certify live financial execution. Progress 19/48 (39.58%). Additional costs EUR 0.

### Candidate v2 verification record

Targeted runs passed before the final gates. Five Vitest checks used simulated guard inputs and marker validation. Seven browser tests used mocked application transport. A separate live guard run and a live four-family notification run used disposable Docker projects. Final local results follow.

| Gate | Result |
| --- | --- |
| npm run check | PASS. ESLint, TypeScript, build, 149 unit tests, 72 Playwright tests. |
| npm run test:db:rebuild | PASS. Two matching builds, type parity, 86 concurrency cases, populated migration, five-family replay, FX and signed scheduled requests. |
| npm run test:rls | PASS. Four roles, effective privileges, snapshots and 40 integration tests. |
| npm run test:auth | PASS. Session and revocation tests. Local again recorded 31 failed password grants without HTTP 429. |
| npm run test:e2e:auth | PASS. Real Edge and PostgreSQL. All four notification fault cases matched their expected ledger and audit deltas. Additional category and FX reload cases each had one original write, one lookup, one audit and zero new transactions. |

Seven live disposable projects including the two targeted probes completed cleanup. The v2 package includes the full baseline patch, the v1 delta, the logs and an offline verifier. No branch or main CI run was triggered.
