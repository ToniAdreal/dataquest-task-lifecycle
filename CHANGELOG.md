# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the version below is the version declared in `package.json`. Every entry
summarizes one or more commits in this repository's `git log`, grouped by
change type; no entry describes a feature that is not in the history.

## [Unreleased]

### Added

- Contributor tax reporting (2027-01-01, backlog #1975): new `src/taxReporting.ts` adds `ContributorTaxReporting`, the year-end payout reporting surface. Payouts are recorded once under a caller payout id (duplicates are a named conflict), signed minor units carry reversals, and reimbursements are tracked but excluded from the reportable net. Annual summaries are per contributor, UTC tax year, and currency with gross/reversals/net, a 12-month breakdown, threshold-crossing date (default 60000 minor units), and a named `dropped_below_threshold` status when a reversal pulls a crossed contributor back under. W-9/W-8 profiles store only the TIN's last four digits (a full TIN is rejected); missing profile/TIN, expired W-8, and backup-withholding notices name their withholding reasons with an estimated withholding amount (default 24%). Issued reports are versioned snapshots; later ledger changes surface as a pending correction and re-issuing creates a corrected version naming the delta. `annualCsv` exports a year's summaries. `test/taxReporting.test.ts` adds 12 cases. Also defuses a real-clock test in `test/isOverdueInvalidNow.test.ts` whose fixed future deadline expired on 2027-01-01, by making it relative to now.

- Submission originality and duplicate detection (2026-12-31, backlog #1955): new `src/originality.ts` adds `SubmissionOriginalityIndex`, the pre-acceptance fraud screen for marketplace submissions. Text is normalized (Unicode NFKC, case folding, punctuation/whitespace collapsing) so respelling cannot launder a copy; exact duplicates match on the SHA-256 of the normalized text, near duplicates score exact Jaccard similarity over word shingles (default 5-grams, unigram fallback for short submissions) with a deterministic 64-slot MinHash signature whose agreement rate estimates the same similarity for pre-screening, reported next to the exact score. Verdicts are relationship-aware (`original` / `review` >= 0.5 / `duplicate` >= 0.8 by default): a same-task self revision never convicts, cross-task recycling and cross-contributor copying are named relationships with explainable reasons, shared-shingle counts, an append-only audit trail, and stats counters. Invalid input and policy fail closed with named `OriginalityError` codes. `test/originality.test.ts` adds 13 cases (normalization, exact/near/review/unrelated bands, self-revision vs recycled vs cross-contributor, self-revision not masking a copy, short-text fallback, MinHash tracking exact Jaccard, check-and-register stats/audit, validation, custom thresholds). README gains a "Submission originality and duplicate detection" section with a verified near-copy example (similarity 0.829, MinHash estimate 0.828) and the lexical-only honest boundary.

- Agent harness priority aging (2026-12-23, backlog #1867): `AgentTaskQueue` gains base scheduling priorities with waiting-time aging so low-priority agent tasks cannot starve under continuous high-priority load. Each task declares an integer `priority` at enqueue (default 0, higher leases first, equal effective priority leases in enqueue order via a monotonic enqueue sequence that survives log replay and snapshots); a waiting task's effective priority rises one point per `priorityAgingIntervalMs` waited since it became leasable (default 60000, `0` disables aging), capped at `maxPriorityAgingBonus` (default 10). Aging never bypasses the other gates: approval-gate and retry-backoff time does not age a task, and an expired lease ages from its expiry while reclaimable. New observability: `effectivePriority(id)` and `schedulingStats()` (leasable count, longest wait, aged-task count, total and max aging bonus). Priority is persisted in the JSONL log and snapshots (legacy logs and snapshots without it read as 0; corrupt values fail closed), and re-enqueueing an idempotency key with a different priority is an `IDEMPOTENCY_CONFLICT`. `test/agentPriorityAging.test.ts` adds 12 cases (static priority with FIFO ties by enqueue order rather than id, the exact-interval starvation boundary, the cap honestly still starving a wider gap, disabled aging and the 60s/10 defaults, approval-gate and backoff non-aging, scheduling-stats recomputation, expired-lease aging, validation, idempotency conflict, log replay with legacy and corrupt logs, snapshot round-trip with corrupt priority). README gains a "Priority aging (queue fairness)" bullet with a verified starvation worked example and the in-process / cap honest boundaries. Mutation check: zeroing the aging bonus in an isolated scratch turns 8 of the 12 cases red. Test count 2941 -> 2953.

- Seeded property-based fuzz harness for the task-lifecycle state machine (2026-12-21, backlog #1839): new `src/fuzz.ts` generates deterministic, fully serializable step tables (mulberry32-seeded; legal and illegal events mixed with progress-weighted legal picks, logical-time advances, duplicate deliveries under idempotency keys, stale `expectedSeq` conflicts, wrong-sum splits) and executes them against real tasks under tight resubmit/dispute/visit budgets, checking invariants after every step — history as a walk over an independent oracle copy of the 24 transition edges (never read from `transitionTable()`, so a relaxed guard cannot ratify itself), contiguous seq and continuous from/to links, canonical non-decreasing timestamps, hash-chain verification, rejection purity, exactly-one append per accepted dispatch, exact no-op for consumed-key duplicates, money conservation in integer minor units against an independent recomputation (quote, cumulative installments, split sums, `remainingOwed`), budget counters within budget and monotonic, time-is-advisory, and end-of-run `fromHistory` / snapshot rebuild equivalence. Failures throw `FuzzInvariantError` carrying the seed and the reproducing step prefix; `shrinkFuzzSteps` greedily minimises a repro. New `npm run fuzz` CLI (`src/fuzzCli.ts`): default 20 seeds × 240 steps (4,800 steps, 645 tasks, 14/14 states, 24/24 edges, all four terminal states, rejection classes invalid-transition / seq-conflict / budget / settlement-gate all exercised), `--long` 200 seeds × 400 steps (80,000 steps, 9,606 tasks, 80,000 invariant checks, ~7 s, same full coverage), `--seeds` / `--steps` / `--json` overrides, exit 1 with the repro printed on failure. `test/propertyFuzz.test.ts` adds 9 tests (default-set coverage, seed determinism, replay equivalence, generator mix, oracle agreement, injected illegal transition / split-sum / hash-chain tampering caught by name, failure repro + shrink minimality, CLI parsing and exit codes). README gains a "Property-based fuzz testing" section with the measured coverage and the honest in-process boundary. Test count 2932 -> 2941.

- Tamper-evident settlement report envelope capability pins (2026-12-19, backlog #1816): `test/keyedTaskSettlementsSummary.test.ts` adds 20 behaviour pins for the keyed summary envelope (`KeyedTaskSettlementsSummaryJson`) beyond the round-trip suite — the MAC golden over the literal canonical bytes (sorted keys, no whitespace) and render byte-identity under any caller key order; forgery shapes rejected as `mac mismatch` (a tamper of each of the eight summary fields in turn, an arithmetic-consistent edit moving `quotedTotal` and `gap` together, and a summary re-MACed under a guessed secret); transport spellings that keep verifying (pretty-printed documents, envelope keys reordered, summary keys reversed by a JSON round-trip, version spelled `1e0`) against version `0` rejected; MAC format gates (overlong, non-hex, empty, and non-string digests) and a truncated-then-padded digest decided as a constant-time mismatch; fail-closed edges (a valid MAC over a `null` or nested-object summary reporting the shape error after the MAC gate, a `1e999` figure refused by canonicalization instead of MACed as `null`, non-finite and `undefined` figures refused at render before any document exists, an empty `Buffer` secret a configuration error on both sides, an explicit `undefined` secret read as the plain form at runtime); and secrecy and purity (the secret and its hex/base64 encodings absent from the rendered text, render snapshotting the input, the all-zero summary round-tripping and still catching its tamper). The README gains a "Tamper-evident settlement reports" capability section: the integrity narrative, the three-field envelope table, the reading rules (direction-specific check order, constant-time comparison, canonicalization refusal, no-downgrade forms, the MAC-is-not-a-signature limit), and a generate-tamper-reject worked example verified against the built library. Mutation check: making canonicalization preserve insertion order in an isolated scratch turns 3 of the 20 cases red (the MAC golden, the key-reorder verification, and the nested-figure shape error). Test count 2901 -> 2921.

- Payout event idempotency engine capability pins (2026-12-19, backlog #1813): `test/payoutEventDedupeEngine.test.ts` adds 13 behaviour pins for `PayoutEventDedupe` beyond the existing dedupe / clock / has / stats / snapshot suites — the defaults pinned at their boundaries (`ttlMs` exactly one hour with the exactly-`ttlMs` expiry, `maxEntries` exactly 10_000 with the 10_001st id evicting the least recently seen); capacity reclamation that is position-independent (an expired entry at the LRU tail, refreshed there by a hit before it expired, is reclaimed before a live head entry is evicted) and stops as soon as room exists (the next miss reclaims the next expired entry, eviction counts 1 then 2); a duplicate hit at capacity triggering no reclamation; the capacity-1 degenerate case (alternating ids evict each other, hits 1 / misses 4 / evictions 3); exactly one clock read per clock-reading call and zero reads for `has(id, explicitNow)` and `clear()`; repeated hits at `ttlMs - 100`, `- 50` and `- 1` never extending the window; exactly-once ingestion end to end (a ledger credited only on first sightings stays at `{ evt-1: 5000, evt-2: 7000 }` across duplicate deliveries and a snapshot restart, and honestly credits again once the TTL lapses); LRU order surviving a snapshot restart as the post-restore eviction order; an id re-recorded after eviction starting a fresh TTL window; `checkAndRecord` accepting an id at exactly `MAX_EVENT_ID_LENGTH` and rejecting one character more while recording and counting nothing; and a fractional `ttlMs` (1500.5) compared in fractional milliseconds. The README gains an "Idempotent payout event handling" capability section: the engine guarantees (first-seen window end, position-independent reclamation, fail-closed single-read clock, restart-safe exactly-once inside the window, bounded memory with the eviction boundary stated), the three-field `PayoutEventDedupeOptions` table checked against `src/settlementWebhook.ts`, and the ledger worked example. Mutation checks: making the TTL comparison inclusive in an isolated scratch turns 4 of the 13 cases red; disabling expired-entry reclamation in `prune` turns the tail-reclamation case red. Test count 2888 -> 2901.

- Payout webhook retry engine capability pins (2026-12-19, backlog #1810): `test/payoutWebhookOutboxRetryEngine.test.ts` adds 8 behaviour pins for `retryPayoutWebhookOutbox` beyond the existing runner / dry-run / clock suites — an abort fired while a delivery is in flight finishes the whole round snapshot (every pair attempted once, the round's acknowledgement kept) and then stops with `aborted: true` and no second round; a pair acknowledged in round 1 is never called again by later rounds; the summary counts and per-pair attempt counts are identical at `maxConcurrency` 1 and 3 over the same mixed-outcome scenario (success, persistent failure, throwing transport, second-round success: 7 attempts, 2 acknowledged, 2 still pending); a pair that becomes pending mid-run is picked up by the next round's fresh `pending()` snapshot; the injected `sleepImpl` receives the runner's own `AbortSignal`; a dry run still validates `maxRounds` / `backoffMs` before selecting; the backoff keeps doubling across four rounds (`[500, 1000, 2000]` at `backoffMs: 500`); and the README worked example reproduces exactly (500, sleep 1000, 500, sleep 2000, 200 → `{ attempted: 3, acknowledged: 1, stillPending: 0, deadLettered: 0, aborted: false }`). The README gains a "Reliable payout webhook delivery" capability section: the engine guarantees (per-round ledger re-read, deterministic exponential backoff, round-boundary abort, concurrency-invariant counts, fail-closed round clock, validation-preserving dry runs), the eight-field `PayoutWebhookOutboxRetryOptions` table checked against `src/settlementWebhook.ts`, and the worked example. Mutation check: flattening the backoff exponent in an isolated scratch turns the sequence cases red. Test count 2880 -> 2888.

- Agent task harness (2026-12-18, backlog #1820): new `src/agentHarness.ts` adds `AgentTaskQueue`, a durable execution layer for agent subtasks on top of the lifecycle's business state machine — the lifecycle judges results, the harness decides who runs what, when, and how often. Enqueue is idempotent on a caller-supplied key (same key and canonical-JSON-equal payload returns the existing task with `deduplicated: true` and appends nothing; the same key with a different payload throws `IDEMPOTENCY_CONFLICT`), workers lease the earliest available task under an expiring lease with heartbeats (an expired lease is reclaimed by the next grant, which counts the next attempt, and the superseded worker's late completion, failure, or heartbeat throws `LEASE_LOST` and stores nothing), completion is idempotent per task (a retry after a crash replays the stored result), and failures retry with the outbox runner's exponential schedule (`backoffMs * 2^(attempt-1)`, capped, leasable exactly at the boundary) until the attempt cap dead-letters the task for human handling. Every state change appends to a JSONL log with gapless sequence numbers; `fromLog` replays it deterministically without reading a clock, tolerating exactly one half-written final line (dropped and counted) while rejecting mid-log corruption by line number, and `recoverFromSnapshotAndLog` folds a snapshot plus only the log tail. Non-JSON payloads and results, bad options, and a non-finite clock reading fail closed with named `AgentTaskError` codes; returned records are detached copies. `test/agentHarness.test.ts` adds 15 cases (happy path and stats, idempotent enqueue including payload key-order insensitivity, conflict rejection, duplicate-completion replay, lease expiry reclaim with late-completion rejection at the exact boundary, heartbeat extension, the `[1000, 2000, 4000]` backoff sequence with boundary leasability, the capped schedule into dead-lettering, log replay rebuilding identical state and continuing sequence numbers, half-written-tail tolerance versus mid-log corruption, snapshot and snapshot-plus-tail recovery, validation, detached copies, deterministic lease ordering, and a completed agent result driving a lifecycle task to `SUBMITTED`). The README gains an "Agent task harness" section with the division of labor, the lease/idempotency/retry/recovery rules, a crash-recovery worked example, and the options table. Mutation check: disabling the idempotency-key dedupe in an isolated scratch turns exactly the 2 idempotency cases red. Test count 2865 -> 2880.

- Payout webhook fetch type table (2026-12-18, backlog #1807): the Payout webhooks section gains a collected "Payout webhook fetch types" contract for `PayoutWebhookFetchImpl` checked line by line against `src/settlementWebhook.ts` — the injection seam itself (the global `fetch` satisfying the `(url, init) => Promise<Response>` shape and serving as the default through a two-argument wrapper when `fetchImpl` is omitted or `undefined`; a non-function value, `null` included, throwing the named `fetchImpl must be a function` configuration error with zero fetch calls), the call shape (exactly two arguments once per attempt; the normalized URL string with a bare origin gaining its trailing `/`; an `init` of exactly five fields — `POST`, a fresh plain-object headers literal per attempt carrying `content-type`, the build-time `X-Hub-Signature-256` signature, the `Idempotency-Key` / `X-Event-Id` event-id hints, and `X-Key-Id` only on the Ed25519 path, the canonical-JSON body byte-identical to the signed bytes, a fresh composed `AbortSignal` per attempt that the per-attempt timeout, the caller's signal, and the overall deadline all abort, and `redirect: "manual"`), the settled-value reading table (truthy `ok` trusted as-is and never recomputed from `status`, so a cast `{ ok: true, status: 500 }` succeeds reporting 500; 429 retryable with `headers.get("retry-after")` read for the hint; 500–599 retryable with `headers` never touched; every other status, 600 included, an immediate not-retried failure; rejections and synchronous throws reported as retryable network failures with the `Error` message or `String(err)` and no `status` key, except that a rejection arriving after the attempt signal fired has its reason discarded for the timeout / abort / deadline attribution, which keys on the signal's state and never the error's name; a non-`Response` resolution left uncontained, `undefined` rejecting the delivery with a `TypeError` and `{}` reading as a not-retried failure naming `status undefined`), the minimal fake contract (resolve `{ ok, status }` plus `headers.get` returning a string or `null` on a 429 — a headers-less 429 rejecting with a `TypeError` and a non-string hint with the parser's named error, neither reported as a result; numeric `status`, the strict 429 match versus the coercing 5xx range sending a cast `"503"` into retries while `"429"` misses the hint branch; prompt rejection when `init.signal` aborts, a signal-ignoring implementation that resolves late winning over timeout and abort alike; one call per attempt up to `maxAttempts`), and the fan-out resolution (call-level `fetchImpl` validated once up front and throwing before any request even when every endpoint overrides; a per-endpoint override winning, a non-function endpoint override reported per-endpoint at `attempts: 0` without blocking siblings), closing with the fake/real equivalence boundary (the real `fetch`'s DNS/TLS handling, status-derived `ok`, and case-insensitive `headers.get` all lying outside the surface delivery reads), a scripted 500-then-200 worked example (`{ ok: true, attempts: 2, status: 200 }`, the captured body verifying under the signature), and the signal-honoring hanging-fake shape (timeout reported after exactly one call at `timeoutMs: 50, maxAttempts: 1`). The `fetchImpl` row in "Delivery option types" now cross-references the new section. Every claim was re-verified programmatically against the built library (68 checks). Documentation only; no code or test changes, test count unchanged (2865).

- Payout webhook outbox stats shape pins (2026-12-17, backlog #1804): `test/payoutWebhookOutboxStats.test.ts` gains 12 shape pins under an explicit `PayoutWebhookOutboxStats` type reference — the exact four-field key order (`size` / `pending` / `deadLettered` / `totalAttempts`) with integer values and a fresh object per call, the `size = pending + deadLettered` identity and agreement with `pending()` / `deadLetter()` lengths and their attempts sum held across a scripted sequence, the inclusive boundary at `maxAttempts: 1` (first failure already dead) with a redriven 0-attempt pair staying pending under that cap and counting from 1 again, failures past the cap refreshing `lastError`/`lastAt` while `totalAttempts` stays frozen, restore re-deriving the boundary under a looser cap (dead under 3 pending again under 5) and an over-cap restored entry (attempts 7 under cap 3) counting dead at its full recorded value, `stats()` never reading the clock (counting clock and NaN clock), rejected attempts and untracked successes moving no counter, counters staying out of the snapshot with smuggled counter fields rejected by name at the top level and inside entries, dead-first capacity eviction reflected in the counts immediately, and counting restarting from zero after `clear()`. Every pin was verified programmatically against the built library first (24 checks). The README stats table now states the over-cap restore seam honestly and gains the reading rules with a worked example (`{3,2,1,6}` -> `{3,1,2,7}` -> redrive -> `{3,2,1,4}`). Mutation check: changing the stats boundary `>=` to `>` in an isolated scratch turns 11 of the 22 stats tests red. Test count 2853 -> 2865; no `src/` change.
- Combined filter type table (2026-12-17, backlog #1801): the batch-filter prose gains a collected "Combined filter types" contract for `TasksByFiltersOptions` checked line by line against `src/taskLifecycle.ts` — all five fields in declaration order (`state` current-state equality with terminal states filtering like any other and unknown spellings rejected by name; `actor` exact case-sensitive history matching with a multi-entry task selected once, anonymous entries never matching, the non-empty-string gate rendered by `JSON.stringify`, and no filter-side length cap so an over-long actor — recorded actors being capped at `MAX_ACTOR_LENGTH` (256) by dispatch — simply matches nothing; `event` history matching with terminal history counting and state names such as `"DISPUTED"` rejected as unknown events; `payoutRef` matching only the `PAYOUT_COMPLETE` entry so a request-only reference never settles, with the same non-empty gate and no filter-side cap; `overdue` judged by `isOverdue(task, now)` against the current state's deadline — non-terminal, deadline set, and `now >= deadline` with exactly-at counting — `false` keeping the no-deadline / terminal / still-ahead complement, non-booleans rejected by name), together with the reading rules: AND intersection in one pass preserving input order and task identity in a fresh array, purity (no mutation, dispatch, or reorder), an empty condition object selecting every task, the fixed validation order (instance-strength batch guard naming the offending index — a shape-only stand-in rejected here where the shape-guarded `tasksByActor` / `tasksByEvent` / `tasksByPayoutRef` accept one — then the `filters` object shape naming what was passed, the fail-closed unknown-key scan reporting a `states` typo as itself, the fields in declaration order, and the `now` clock read only when the `overdue` axis is present, a broken clock failing even an empty batch under the axis and never failing a call without it; a later-axis typo throwing even when an earlier axis would select nothing), runtime `undefined` reading as omitted field by field (typed callers held to omission-only by `exactOptionalPropertyTypes`), and the division of labor with the single-axis selectors (one-condition calls selecting the same set as the corresponding selector, chained intersections matched without re-scanning, `overdue: true` equal to the `expiredTasks` set and `overdue: false` expressing the complement no watchdog screen returns), closing with a three-task worked example (exactly-at-deadline selected under `overdue: true`, the complement under `false`, the `states` typo thrown). Every claim was re-verified programmatically against the built library (60 checks). Documentation only; no code or test changes, test count unchanged (2853).

- Quorum config type table (2026-12-17, backlog #1798): the Arbitration quorum section gains a collected "Quorum config types" contract for `QuorumConfig` checked line by line against `src/quorum.ts` — all six fields in declaration order (`threshold` integer ≥ 1 bounded by the signer count, validated after the signer list; `signers` a non-empty array of unique non-empty ids capped at `MAX_ACTOR_LENGTH` (256) as audit data, with the `:` separator bar and per-id check order non-empty → length → `:` → duplicate, export order preserved with a set match on restore; `now` defaulting to `Date.now` with the non-function gate and the finite-reading guard — a `NaN` / infinite / non-number reading throwing the named finite-number error before anything is recorded, fractional readings truncating to whole milliseconds; `maxApprovalAgeMs` positive-finite with fractional values accepted and `0` / negatives / `NaN` / strings / `null` rejected, the exactly-at-window inclusive boundary, strictly-older expiry that never erases the log, and future-dated approvals counting; `signerPublicKeys` an object keyed by signer id with per-entry unknown-signer → `KeyObject` → Ed25519-public checks rejecting private, RSA/EC, and non-`KeyObject` values at construction, only listed signers able to `approveSigned()`, keys never entering a snapshot; `statementContext` non-empty, at most 256 characters, `:`-free, binding the canonical statement so a contextless or differently-contexted signature fails verification and records nothing, unset keeping the signer-only statement), together with the reading rules: the fixed validation order (plain-object config shape naming what was passed, the fail-closed unknown-key scan reporting a `threshhold` / `maxApprovalAge` typo as itself before any field is read, signer list, threshold, `now` type, expiry window, context, keys — every shape error at construction, only a bad clock reading surfacing later), the `:` separator rule (the `mod-1` + `x:y` vs `mod-1:x` + `y` statement collision the bar prevents, enforced at construction and at the `approvalStatement` mint point), the clock-read placement (the record path always reads it; counting reads it only with a window set and entries to age — no-window and empty-log counting, `revoke()`, `approvalLog()`, and `snapshot()` never read it), explicit `undefined` reading as omitted on all four optional fields, and the snapshot-carriage division (`threshold` / `signers` / `maxApprovalAgeMs` carried and matched exactly on restore; `now` / `signerPublicKeys` / `statementContext` never carried, so a restored quorum verifies under the restoring config while recorded `verified` flags survive), closing with a 2-of-3 worked example (exactly-at-window counts, one millisecond past expires, the typo'd option reported as itself). Every claim was re-verified programmatically against the built library (81 checks). Documentation only; no code or test changes, test count unchanged (2853).

- Payout dedupe snapshot type table (2026-12-17, backlog #1795): the Payout webhooks section gains a collected "Payout dedupe snapshot types" contract for `PayoutEventDedupeSnapshot` checked line by line against `src/settlementWebhook.ts` — the two fields (`v` the literal `1` with missing and string spellings rejected by name; `entries` live-only pairs in LRU order, a duplicate hit moving its entry to the tail without moving its timestamp, detached copies in both directions) and the pair positions (`eventId` non-empty and at most 256 characters, rejected never truncated; `seenAtMs` the original first-seen millisecond timestamp, finite and non-negative with fractional, zero, and future values accepted verbatim), together with the reading rules: no configuration or counters carried (restoring `opts` re-derive liveness against their own `ttlMs` and clock, a shorter restoring TTL expiring an entry at load and a longer one still counting from the original timestamp), the shared exactly-`ttlMs` expiry boundary on export exclusion and load drop, the fixed load shaping (expired dropped first, duplicates collapsing to their last live occurrence with an expired later duplicate never displacing a live earlier one, over-capacity trimming by oldest `seenAtMs` with survivor-order tie-breaking, kept order becoming the restored LRU order, load drops never counted as evictions), member-order-insensitive restore with normalized re-export, counter-neutral export and the fail-closed non-finite clock on both sides, the strict validation order (plain object, unknown-field scan ahead of the version gate, `v`, `entries`, per-entry `entries[i]` checks, then restoring-options construction so a malformed snapshot beats a bad option), and the trust division (the signed envelope wrapping exactly this snapshot, the two forms rejecting each other, the same load shaping after a signed restore, and the single-process boundary with diverging restores), closing with a two-event worked example. Every claim was re-verified programmatically against the built library (87 checks). Documentation only; no code or test changes, test count unchanged (2853).

- Payout webhook delivery option type table (2026-12-17, backlog #1792): the Payout webhooks section gains a collected "Delivery option types" contract for `DeliverPayoutWebhookOptions` checked line by line against `src/settlementWebhook.ts` — all ten fields with defaults, validation, and clamping (`timeoutMs` 5000 finite-positive with fractions accepted and the armed timer clamped to the Node `setTimeout` ceiling `2^31 - 1` while the timeout text reports the configured value; `maxAttempts` 3 positive-integer with `1` disabling retries; `backoffMs` 1000 finite-non-negative with the `backoffMs * 2^(n-1)` schedule and ceiling-capped waits an injected `sleepImpl` observes capped; `maxRetryDelayMs` 60000 capping only the 429 hint via `Math.min`, `0` retrying immediately; `jitterMs` 0 adding a `Math.random() * jitterMs` de-synchronization spread over `[backoff, backoff + jitterMs)` and never touching a 429 hint; `allowInsecureHttp` false with the pre-fetch plaintext rejection and the no-certificate-validation honest limit; `fetchImpl` / `sleepImpl` function gates with the manual-redirect POST wire shape and the ref'd default sleep; `signal` the `instanceof AbortSignal` gate with pre-aborted zero-fetch reporting and mid-delivery aborts keeping attempts and status; `overallDeadlineMs` unset by default, positive-integer despite its "positive number" wording, ceiling-clamped arming, first-wins composition with `signal`, and the `deadlineExceeded` flag present only when the deadline stopped the delivery), together with the reading rules: the fixed validation order (webhook object, options object, fields in declaration order, pre-aborted early return, then URL parse, protocol, and the `http:` gate — invalid options throwing even under a pre-aborted signal while a pre-aborted signal with an invalid URL returns the aborted result unparsed), unknown keys ignored so a `timeoutMS` typo silently keeps the default (typed callers held to omission-only by `exactOptionalPropertyTypes`, runtime `undefined` reading as omitted), the retry classification with its exact result texts (2xx success; 429/5xx/network retried; other 3xx/4xx `not retried`; exhausted HTTP failures reporting `server responded with status <s>` with `status`, exhausted network failures reporting the cause with no `status` key), the 429-hint boundary (hint honored on 429 only, delay-seconds and HTTP-date forms, past dates at `0`, absent/unparsable/signed hints falling back to backoff, a 503 hint ignored), and the fan-out inheritance (`DeliverPayoutWebhookToManyOptions` extending this interface with call-level validation up front, nine per-endpoint overrides, and no per-endpoint deadline), closing with a 429-then-500-then-200 worked example (waits `[5000, 2000]` capped, `[30000, 2000]` under defaults). Every claim was re-verified programmatically against the built library (99 checks). Documentation only; no code or test changes, test count unchanged (2853).

- Quorum snapshot type table (2026-12-17, backlog #1789): the Arbitration quorum section gains a collected "Quorum snapshot types" contract checked line by line against `src/quorum.ts` — `QuorumSnapshot`'s five fields (`v` the literal `1` with missing and string spellings rejected by name; integer `threshold` bounded by the signer count; `signers` in config order on export with an order-insensitive set match on restore and re-export in the config's order; optional `maxApprovalAgeMs` omitted entirely when unconfigured, explicit `undefined` reading absent, fractional values accepted, and an exact config match required in both directions; `approvals` in record order with non-decreasing timestamps, exact-duplicate rejection even when evidence differs, same-signer-different-timestamp legitimacy, latest-entry counting, and no revocation tombstone) and the `ApprovalLogEntry` entry shape (known-signer and canonical-ISO `at` gates with `approvals[i]` tags, the 32,768-character evidence cap rejected never truncated, `verified` present only as `true`), together with the reading rules: detached export and restore with member-order-insensitive reads and normalized re-export, configuration (`now` / `signerPublicKeys` / `statementContext`) never carried so a restored quorum verifies new signatures under the restoring config while recorded flags survive, the fixed restore validation order (config first, then plain-object, unknown-field scan ahead of the `v` gate, threshold, signer list, window, per-entry approvals, then the threshold / signer-set / window config match — with the honest seam that the 256-character cap and `:` bar arrive via config validation plus set match while the config-less diff shape bar accepts such ids), inclusive expiry counting from the original timestamp (`now - at <= maxApprovalAgeMs`, strictly older expired, future-dated counted, restore never refreshing an age), and the trust division (structural validation only — a hand-built consistent snapshot with a forged `verified: true` restores silently; the signed envelope wrapping exactly this snapshot with MAC-before-parsing and the two forms rejecting each other; `diffQuorumSnapshots` applying the same shape bar minus the config match, signer-set comparison, absent-vs-set window as a change, signer-plus-timestamp approval identity, and `v` unreported), closing with a 2-of-3 worked example. Every claim was re-verified programmatically against the built library (90 checks). Documentation only; no code or test changes, test count unchanged (2853).

- Payout webhook outbox snapshot type table (2026-12-17, backlog #1786): the Payout webhooks section's Outbox types subsection now documents `PayoutWebhookOutboxSnapshot` — the `{ v: 1, entries }` persisted form `exportSnapshot()` produces and `restore()` / `fromSnapshot()` consume — checked line by line against `src/settlementWebhook.ts`: the two fields with the literal-`1` version gate, endpoint-bucketed export order (pairs recorded `A/e1`, `B/e1`, `A/e2` export as `A/e1`, `A/e2`, `B/e1`) with detached copies in both directions, the boundary re-derivation against the restoring outbox's `maxAttempts` (the snapshot carrying no configuration or derived counts; restore accepting an over-cap `attempts` unclamped so it reads dead-lettered and counts in full toward `totalAttempts` until its next failure re-caps it), `attempts: 0` as a redriven pair that has not failed again rather than a missing record (a succeeded pair has no entry at all), the `lastError` absence rules (an errorless failure clearing an earlier message, a supplied empty string stored present and surviving restore, explicit `undefined` reading absent, the 1024 truncation as a record-time rule restore does not re-apply), the strict restore validation with named `entries[i]` errors, duplicate pairs collapsing to their last occurrence in record and bucket position, over-capacity trimming by oldest `lastAt` with snapshot-order tie-breaking, and the division with the signed envelope (the envelope wrapping exactly this snapshot, the two forms rejecting each other, boundary re-derivation applying after a signed restore too), closing with a one-snapshot-two-caps worked example. Every claim was re-verified programmatically against the built library (41 checks). Documentation only; no code or test changes, test count unchanged (2853).

- Remaining-owed reading shape pins (2026-12-16, backlog #1783): new `test/remainingOwed.test.ts` (18 cases) pins `RemainingOwed` against `src/taskLifecycle.ts` — the exact three-field key order (`quoted` / `paid` / `remaining`) with every field an integer minor-unit count, the `remaining = quoted - paid` identity, an exact settlement reporting `remaining: 0` as a result while `payoutMismatch` answers `undefined` on the same task, underpayment positive and overpayment negative unclamped, installments shrinking the balance while the task is still `PAYOUT_PENDING` (presence-based, including a negative balance once installments pass the quote) and summing in minor units so `0.1 + 0.2` settles a `0.3` quote to exactly zero, the two absence conditions separately (no `ACCEPT` quote; no settled amount recorded) with a recorded 0 never counting as an absence, the last-`ACCEPT`-wins quote reading (a later quoteless `ACCEPT` replacing the quote with "no quote", pinned on a stand-in since `ACCEPT` fires from `OPEN` only), a shape-valid stand-in reading with amountless payout entries contributing nothing, legacy sub-cent amounts rounding per entry, legacy giants throwing the converter overflow (payout entries converting during the history scan, the quote only after the absence check, so a giant quote with nothing settled still answers `undefined` while a giant payout throws even quoteless), the named fail-fast message on non-task inputs, a `SPLIT_SETTLED` task reporting `undefined` (the division rides as `splitCents`, not a payout amount), and purity (a fresh detached object per call, the task untouched). Every pin was verified programmatically against the built library first (43 checks). The README reconciliation section gains the `RemainingOwed` field table with these reading rules. Mutation check: returning float major units in an isolated scratch turns 12 of the 18 pins red. Test count 2835 -> 2853; no `src/` change.

- Payout event dedupe stats shape pins (2026-12-16, backlog #1780): new `test/payoutEventDedupeStats.test.ts` (16 cases) pins `PayoutEventDedupeStats` against `src/settlementWebhook.ts` — the exact four-field key order and all-zero fresh reading, miss/hit counting per `checkAndRecord` step, `has()` / `stats()` / `exportSnapshot()` as counter-neutral pure reads, `size` counting live entries only with the exactly-`ttlMs` boundary expired and agreeing with the `size` getter at every step, an expired id's re-record counting as a miss rather than an eviction, no expired reclamation below capacity, expired reclamation and LRU eviction both counting as evictions at capacity (a duplicate hit refreshing recency so the eviction victim changes), a mixed sequence tracked counter by counter, the returned stats object as a detached fresh copy, `clear()` dropping entries and zeroing all counters, a throwing `checkAndRecord` counting nothing, and snapshot restore (unsigned and signed) keeping live entries while restarting counters at zero with load-time drops — expired or over-capacity — never counted as evictions. Every pin was verified programmatically against the built library first. The README dedupe section gains the `PayoutEventDedupeStats` counter table with these reading rules. Mutation check: making `size` count every tracked entry (expired included) in an isolated scratch turns the live-size pins red. Test count 2819 -> 2835; no `src/` change.

- Quorum signed snapshot option type tables (2026-12-16, backlog #1777): the Arbitration quorum section gains a collected "Quorum signed snapshot option types" contract checked line by line against `src/quorum.ts` — `QuorumExportSignedSnapshotOptions` (canonical-ISO-only `expiresAt` with date-only / no-milliseconds / offset spellings and non-strings rejected by name, a past value exporting an already-expired envelope; positive-finite `maxAgeMs` resolving through `new Date(now + maxAgeMs).toISOString()` with fractional truncation and the bare `RangeError` on `Date`-range overflow; millisecond `now` meaningful only with `maxAgeMs`, `null` rejected where the restore side coalesces it), `QuorumRestoreSignedSnapshotOptions` (the clock read only on expiring envelopes, the inclusive exactly-at boundary with fractional-past expiry, the named finite-number error after the MAC), the envelope shapes (`{ v: 1, snapshot, mac }` vs `{ v: 1, snapshot, expiresAt, mac }`, `expiresAt` inside the MAC, present-but-`undefined` fields counting as unset), the fail-closed unknown-key scans on both sides contrasted with the dedupe/outbox options' ignored keys and function clock, the fixed validation orders (export: quorum shape, secret, options, unknown keys, mutual exclusion, `now` checks, spelling/positivity; restore: options and unknown keys before the secret, envelope spelling before the MAC, expiry after the MAC and before snapshot parsing — a non-canonical tamper reporting spelling, a canonical tamper reporting MAC mismatch, an expired envelope beating a malformed snapshot), the consume-nothing retry reading, and the escrow twin boundary (identical names, fields, wordings, and boundary; escrow's unsigned restore strips `verified` flags where this repo's keeps them and the signed restore delegates directly), closing with a worked boundary example. Every claim was re-verified programmatically against the built library (67 checks). Documentation only; no code or test changes, test count unchanged (2819).

- Restore signed snapshot option pins (2026-12-16, backlog #1774): new `test/restoreSignedSnapshotOptions.test.ts` (24 cases) pins `TaskLifecycleRestoreSignedSnapshotOptions` against `src/taskLifecycle.ts` — the millisecond `now` clock (inclusive expiry boundary on both restore spellings, fractional readings, `null`/`undefined` falling back to `Date.now()`, the named finite-number error for `NaN`/infinities/strings/`Date`/`BigInt`/clock functions on expiring envelopes, and the clock never being read on non-expiring ones), the fixed validation order (envelope secret, shape, MAC, then clock and expiry, then snapshot parsing and gate validation — a MAC-valid malformed snapshot reporting expiry past the boundary and its broken chain at it), the loosely shaped options object (omitted/`{}`/`null`/non-object/frozen all restoring plainly, caller options and envelope unmutated, a failed expired attempt consuming nothing), unknown keys ignored with no constructor whitelist (a `noww` typo falling back to the real clock, contrasted with the constructor and `fromHistory` throwing `unknown option`), the `auditSecret` passthrough (keyed chain restoring only under its own secret, re-attached for later dispatches, `Buffer` equivalence with a defensive copy, the named invalid-secret errors), the four gate overrides (`requireActor` and `requirePayoutRef` observed behaviorally in both directions, explicit `undefined` not overriding, all four landing in `toJSON()`, non-boolean values as the constructor's named error), and the inert inherited fields (budgets, `maxVisitsByState`, `rolePolicy`, `slaDeadlines`, and idempotency seeding keeping the snapshot's values valid or invalid alike, an exhausted resubmit budget staying exhausted, and `requireArbitrationEvidence` never re-attached by a signed restore while `fromHistory` re-enables it). Every pin was verified programmatically against the built library first (129 checks). The README's Persistence section gains a "Restore signed snapshot option types" subsection with the field table, the four reading rules, and a worked example. Mutation check: making the expiry boundary exclusive (`>=`) in an isolated scratch turns the boundary pins red. Test count 2795 -> 2819; no `src/` change.

- Arbitration dispatch type tables (2026-12-16, backlog #1771): the Arbitration quorum section gains a collected "Arbitration dispatch types" contract checked line by line against `src/arbitration.ts` — `ArbitrationOutcome`'s three rulings mapped to their dispatched events and resulting states (`approve` → `ARBITRATE_APPROVE` → `APPROVED` with `REQUEST_PAYOUT` / `EXPIRE` remaining, `reject` → `ARBITRATE_REJECT` → `REJECTED` with `RESUBMIT` / re-`DISPUTE` remaining, `split` → `ARBITRATE_SPLIT` → terminal `SPLIT_SETTLED`, the three also being `DISPUTED`'s only outgoing edges) and `ArbitrationDispatchOptions`' seven fields (the `Pick<DispatchOptions, …>` five — canonical-ISO `at` with the equal-to-previous boundary and fingerprint exclusion, caller-asserted `actor` under the `requireActor` / `rolePolicy` gates, verbatim `evidence` under the `requireArbitrationEvidence` gate, `idempotencyKey` consumed only on a successful dispatch with a same-fingerprint replay returning the task's current state and a different fingerprint conflicting, and `expectedSeq` pre-checked before the quorum gate and re-checked by the dispatch — plus gate-only `requireVerifiedApprovals`, stripped before forwarding with the verified-only recount leaving quorum reporting unchanged, and `split`, forwarded as `splitCents`, required on a split ruling and refused on the others with the `BigInt` sum check against the last `ACCEPT` quote), together with the fixed guard order (outcome lookup, task and quorum shape guards, flag type check, `expectedSeq` pre-check, quorum gate, then the dispatch's own checks — a stale seq beating a below-threshold quorum, a below-threshold quorum beating invalid options and invalid transitions, and the re-check catching a seq moved by a reentrant quorum callback), the replay-passes-the-gates rule (a dropped quorum or stale seq on a retry throws instead of no-oping), the rest-spread forwarding reading (typed callers held to seven fields; a JavaScript caller's `note` / `payoutRef` / `splitCents` still reaching the dispatch, unknown keys failing closed after the gate, `split` winning over a simultaneously passed `splitCents`), the outcome-lookup wart (`BigInt` / circular outcomes dying as a bare `JSON.stringify` `TypeError`, inherited `Object.prototype` names slipping past the lookup to fail as `invalid transition` inside the dispatch), the no-quorum-note contrast with escrow, and a retry-safe worked example (seq 7 → ruling entry seq 8 → same-key no-op at the fresh seq, conflict at the stale one). The quorum section's entry-point signature now names all three outcomes. Every claim was re-verified programmatically against the built library (94 checks). Documentation only; no code or test changes, test count unchanged (2795).

- Payout outbox re-delivery callback type table (2026-12-16, backlog #1768): the Payout webhooks section's Outbox types subsection now documents `PayoutWebhookOutboxDeliverOne` — the `(endpoint, eventId) => Promise<boolean>` callback `retryPayoutWebhookOutbox` drives — checked line by line against `src/settlementWebhook.ts`: the pair-key-only argument contract (exactly two arguments, no entry, attempt count, clock, or payload; rebuilding and signing the webhook is the callback's job, usually by wrapping `deliverPayoutWebhook` and returning `result.ok` with `maxAttempts: 1`), the four outcome readings (`true` acknowledges and clears the pair; `false` records a failed attempt stamped with the round's resolved clock and clears `lastError`; a throw or rejection records the message — non-`Error` throws via `String(err)` — truncated to 1024 characters ending in `…[truncated]`, with a synchronous throw treated like a rejection; a non-boolean resolution records the named `deliverOne must resolve to a boolean, got <typeof>` error, `null` reporting `object` and a truthy `1` counting as failure, never acceptance), and the reading rules (every call counts in `attempted`, only `true` in `acknowledged`; one shared round clock for a round's failures; the fixed validation order — outbox instance, then the `deliverOne must be a function` throw, then `opts` — before any pair is touched; dead-lettered pairs never called and a mid-run dead letter not revisited; dry runs never calling the callback; and the abort signal stopping at round boundaries without cancelling an in-flight call). The runner prose now names the non-boolean reading alongside the throwing one. Every claim was re-verified programmatically against the built library (36 checks). Documentation only; no code or test changes, test count unchanged (2795).


- `TaskEventListener` callback shape pins (2026-12-15, backlog #1765): new `test/taskEventListener.test.ts` (17 cases) pins the subscription callback's shape against `src/taskLifecycle.ts` — exactly four arguments with the delivered entry's key order (`seq`, `event`, `from`, `to`, `at`, `prevHash`, optional payload fields, `hash`) and hash-chain linkage from the `GENESIS_PREV_HASH` anchor, notification after the append (state and history already updated inside the callback), one frozen detached entry object shared by every listener in a round, the `onError` context as exactly `{ event, from, to }` with the exact thrown value (non-`Error` throws verbatim) and a throwing hook swallowed, the named `invalid subscribe: …` validation errors with failed subscribes registering nothing, `{}` / runtime-`undefined` options equivalence and unknown-key ignoring (a misspelled `onerror` subscribes hookless), identity-based unsubscribe (the same function twice is two registrations; each unsubscribe call removes the first remaining one), snapshot rounds (mid-round subscribe/unsubscribe affect later dispatches only), reentrant dispatch completing its round before the outer round continues, the synchronous contract (an `async` listener is not awaited), silence on failed dispatches and idempotent replays, zero listeners after rehydration, and the shallow-freeze limit (`splitCents` shared with the history entry, pinned as-is). Every pin was verified programmatically against the built library first (46 checks). The README's Dispatch subscriptions section gains a Callback shape subsection with the argument table and these rules. Test count 2778 -> 2795; no `src/` change.

- Expire-overdue and settlement-complete option type tables (2026-12-15, backlog #1762): the SLA watchdog and settlement sections gain collected option contracts checked line by line against `src/taskLifecycle.ts` — `ExpireOverdueTasksOptions` (the optional fourth argument of `expireOverdueTasks(tasks, now, at, opts)`; `dryRun` the only field, omitted/`{}`/`{ dryRun: undefined }`/`{ dryRun: false }` all running live, a dry run screening the same set in batch order and dispatching nothing with `wouldExpire` on every result and `entry` never present, unknown keys ignored so a misspelled `dryrun` runs live, and the audit pin deliberately positional rather than an options field — the one structural difference from escrow's `ExpireOverdueEscrowsOptions`, which carries `at` inside its third argument, with an `at` key placed in this `opts` ignored and the screening `now` still stamped), the fixed validation order (options shape and `dryRun` boolean — rendered with `JSON.stringify`, so a `BigInt` surfaces the serializer's bare `TypeError` — then the `at` pin, then the batch guard, then the clock, the reverse of escrow's clock-before-pin order), the mode-disjoint result shapes, and the one reporting divergence between rehearsal and live run (a backdated pin on an unexpirable task predicts the clock error, while the live failure path classifies by edge presence and reports `unexpirable: true`; both leave the task untouched) — and `IsSettlementCompleteOptions` (`exact` the only field, presence-only by default, exactness requiring the cumulative settled amount — every `PARTIAL_PAYOUT` installment plus the final `PAYOUT_COMPLETE` amount — to equal the last `ACCEPT` quote in integer minor units, a quoteless last `ACCEPT` never exactly complete, unknown keys ignored so `exactt` stays presence-only, the non-boolean error rendered with `String(...)`), the fixed reading order (task shape guard, then options, then the non-`PAID` verdict with no history scan, then the per-entry object guard naming `entry[N]`), the literal presence gate (`!== undefined`, 0 counts, installments alone never complete), last-`ACCEPT`-wins quote reading, per-entry minor-unit rounding with converter overflow throwing only under `exact: true`, and the escrow twin boundary (same field name and error wordings, different question: conservation to the cent there, settled-equals-quoted here), closing with rehearse-then-expire and presence-vs-exact worked examples. Every claim was re-verified programmatically against the built library (55 checks). Documentation only; no code or test changes, test count unchanged.

- Payout signing key and signed snapshot option type tables (2026-12-15, backlog #1759): the Payout webhooks section gains a collected "Signing key and signed snapshot types" contract checked line by line against `src/settlementWebhook.ts` — `PayoutWebhookSigningKey` (`keyId` a non-empty string with no length cap and whitespace accepted, travelling as the webhook's `keyId` field and the `X-Key-Id` delivery header; `privateKey` an Ed25519 private `KeyObject` that is never copied into the payload, webhook, or its JSON form), the exactly-one-credential rule (a present `signingKey` requires the positional secret to be `undefined`, an empty secret included in the both-credentials throw; neither credential throws the required-secret error, with the batch build surfacing the secret guard's wording), the scheme-independent payload and deterministic `ed25519=<base64>` signature over the same canonical bytes as HMAC, the shape guard's fixed order (`signingKey must be an object`, then `keyId`, then `KeyObject`, then Ed25519-private) with extra fields inside the key object ignored while a typo'd `signingkey` option still throws, and the validation order (unknown options, then `PAID` state, then credential selection, then `now`; the batch validates the key once up front, before `eventIdFactory`, `now`, and the duplicate-`taskId` scan) — and `SignedSnapshotExportOptions` for the `PayoutEventDedupe` / `PayoutWebhookOutbox` signed envelopes (`expiresAt` canonical ISO-8601 UTC only, a past value exporting an already-expired envelope; `maxAgeMs` positive-finite with sub-millisecond fractions lost in `Date` resolution and a `Date`-range overflow surfacing as a bare `RangeError`; `now` finite and only meaningful with `maxAgeMs`), the fixed resolution order with the secret validated first and unknown option keys ignored (a misspelled `maxAge` silently exports a non-expiring envelope), the `{ v: 1, snapshot, mac }` vs `{ v: 1, snapshot, expiresAt, mac }` envelope shapes with `expiresAt` inside the MAC, and the restore order (malformed `expiresAt` before the MAC comparison, tampered `expiresAt` as MAC mismatch, expiry after the MAC with the exactly-at boundary succeeding, the restore clock a `now` function, and envelope expiry distinct from entry TTL), closing with the `TaskLifecycleExportSignedSnapshotOptions` twin boundary, cross-references from the Persistence and dedupe/outbox expiry paragraphs, and a sender/receiver/export worked example. Every claim was re-verified programmatically against the built library (107 checks). Documentation only; no code or test changes, test count unchanged.

- Stale task action type tables (2026-12-15, backlog #1756): the SLA watchdog section gains a collected stale-action contract checked line by line against `src/taskLifecycle.ts` — `StaleTaskAction` as a one-argument synchronous callback (`(task: TaskLifecycle) => void`, called once per selected task in batch order with the batch's own task object, its return value ignored, and `undefined` selecting the default `ABANDON` dispatch under the `system` actor while any other non-function, `null` included, throws `invalid action: expected a function (task) => void`), the positional `at` pin's semantics (a `Date` normalized with `toISOString()`, a string held to the canonical round-trip rule so date-only, no-milliseconds, and offset spellings are rejected, an omitted pin staying the screening `now` as one pin string for the whole batch, the pin never affecting screening, a backdated pin landing as the per-task `is earlier than the previous entry's at` failure, and a custom action's own timestamps recorded as-is with the pin still validated fail-fast), and `ActOnStaleTasksOptions`' single `dryRun` field (the exact `{ task, acted: false, wouldAct: true }` rehearsal shape with `wouldAct` answering only "selected" — a stale SUBMITTED task rehearses `true` although the live default ABANDON then fails on it — the omitted/`{}`/`undefined`/`false` equivalence, the named non-boolean throw with the honest `BigInt`/circular bare-`TypeError` wart, and unknown keys ignored with no unknown-key gate). Four reading rules are spelled out: the fixed validation order (`opts` shape, action, `at` pin, then screening's batch/budgets/`now` checks, any throw leaving every task untouched and an invalid `now` never surfacing as a bare `RangeError`), the synchronous action contract (an `async` action reported `acted: true` immediately, its post-`await` dispatch uncaptured and its late rejection unhandled rather than caught), the `entry` rule (present exactly when the action grew the history, as a frozen detached copy; notify-only successes exactly `{ task, acted: true }`), and per-task failure isolation (exactly `{ task, acted: false, error }`, non-`Error` throws stringified, a dispatch-then-throw keeping its dispatch with no rollback), closing with a rehearse-then-act worked example. Every claim was re-verified programmatically against the built library (123 checks). Wording aligned with escrow's stale escrow action types (#1755) where the shapes agree, with the deliberate contrasts named (no context argument, the pin positional rather than an options field, and a default action where escrow has none). Documentation only; no `src/` change; test count unchanged (2778).

- Split settlement cents type tables (2026-12-14, backlog #1753): the Arbitration quorum section's split-ruling subsection gains a collected type table for the `settleArbitrationSplitCents` input/result pair checked line by line against `src/taskLifecycle.ts` — `ArbitrationSplitSettlementInputsCents` (both fields required non-negative safe-integer cents, the worker share capped at the gross) and `ArbitrationSplitSettlementCents` (the two inputs echoed verbatim, `refundCents` as the exact integer remainder the refund leg absorbs in full, and `balanced` true on every returned result because conservation-breaking inputs throw instead of returning `false`) — plus the reading rules: no rounding, percentages, or fee fields (the escrow port's fee leg is vacuous here); the guard order (shape first, unknown own fields rejected by name before any value is read, gross gated before worker, over-gross last; a missing field reports `got undefined`, with the honest wart that a `BigInt` or circular field value dies as a bare `JSON.stringify` `TypeError` instead of the named error); the clean boundaries (zero worker share as a full refund, worker equal to gross refunding nothing, zero gross settling 0/0/0, `-0` passing and echoing); the pure, fresh-result guarantee; and the division of labor with the dispatch side, whose `BigInt` sum check against the last `ACCEPT` quote remains the enforcement the pure helper cannot provide, closing with the golden 10630/7441 → 3189 worked example. Every claim was re-verified programmatically against the built library (45 checks). Documentation only; no `src/` change; test count unchanged (2778).

- Settlement report diff and summary CSV type tables (2026-12-14, backlog #1750): the Settlement section gains two collected type tables checked line by line against `src/settlementSummary.ts` — `TaskSettlementReportDiff`'s seven optional `{ from, to }` fields (absent means unchanged and identical reports diff to `{}`; presence itself is a move on the five optional dimensions, with quoted/settled 0 distinct from `undefined`; `remainingChanged` reported separately from its two sides so an equal move on both leaves it absent; `payoutRefChanged` as its own entry so a re-settlement against a new transfer shows even when every figure agrees; `mismatchChanged` comparing by the three carried figures with detached copies, settling exactly as quoted reporting `to: undefined`; and the flip-only presence verdict `completeChanged`, which a money move alone never flips), together with the shape-first throws (`invalid task settlement report diff: …`, the cross-task identity throw), the comparison-not-validation contract (a well-shaped but arithmetically wrong pair still diffs), and a worked installment example; and `TaskSettlementsSummaryCsv`'s eight columns in canonical order (the alias carries the whole summary, unlike escrow's subset CSV, with the single-report `TaskSettlementReportCsv` whole-value contrast; canonical integer spellings with `5.0` / `1e3` / `007` / `-0` / `+5` rejected; the safe-integer bound behind the byte-identical round-trip; `gap` as the only negative-capable column; the gap identity and four cross-field consistencies enforced in both directions; exactly two records with BOM/CRLF/trailing-blank transport tolerance; and the keyed `#mac:v1:` trailer under its own domain tag, checked in constant time before parsing, never cross-verifying with the single-report tag, with correctly-signed arithmetic errors still reported as arithmetic). Every claim was re-verified programmatically against the built library (75 checks). Wording aligned with escrow's settlement report diff types (#1749) where the shapes agree. Documentation only; no `src/` change; test count unchanged (2778).

- Snapshot diff type tables (2026-12-14, backlog #1747): the Persistence section gains a Snapshot diff types subsection documenting the three exported diff shapes checked line by line against `src/taskLifecycle.ts`, `src/quorum.ts`, and `src/settlementSummary.ts` — `TaskSnapshotDiff`'s ten optional fields (the settled amount read verbatim from the last `PAYOUT_COMPLETE` entry so installments alone never move it and the closing entry's amount, not the cumulative total, is reported; the quote read from the last `ACCEPT` entry with quoted 0 distinct from no quote; the whole-map SLA compare with an absent field equal to the empty map; the idempotency boolean folding fingerprint-binding moves into the same field, unlike escrow's separate field; and the four flip-only gates with absent equal to explicit `false`), `QuorumSnapshotDiff`'s seven fields (the always-present `approvalsChanged` master switch making identical snapshots diff to `{ approvalsChanged: false }`, signer-set comparison with reordering ignored, the `undefined` expiry-window move, and the `signerId` + `at` approval identity under which a fresh vote, a revoke, an expired re-approval, and an in-place `verified` upgrade each report exactly once, with this port's flag-keeping restore never manufacturing a modified entry), and `TaskSettlementsSummaryDiff`'s eight `{ from, to }` pairs (exact integer comparisons, the gap reported separately from its two totals, count and money companions such as `unquotedPaid` / `unquotedPaidTotal` moving independently, shape enforced while gap-identity consistency is not, and no batch identity guard), together with the shared absent-means-unchanged rule, the task diff's append-only divergence and cross-task throws, and a worked example across all three layers. The Persistence gate paragraph now names all four snapshotted gates, and the quorum and summary sections point at the collected tables. Every claim was re-verified programmatically against the built library (32 checks). Wording aligned with escrow's snapshot diff types (#1746) where the shapes agree. Documentation only; no `src/` change; test count unchanged (2778).

- Payout outbox type tables (2026-12-14, backlog #1744): the Payout webhooks section now documents the four exported outbox types checked line by line against `src/settlementWebhook.ts` — `PayoutWebhookOutboxEntry`'s five fields (the `(endpoint, eventId)` pair key with the 256-character `MAX_EVENT_ID_LENGTH` rejection, `attempts` capped at `maxAttempts` with post-cap failures still refreshing `lastError`/`lastAt` and `0` occurring only for a redriven pair, `lastError` present only when the most recent failure supplied one and truncated to exactly 1024 characters ending in `…[truncated]`, and `lastAt` carrying the redrive time for a redriven pair), `PayoutWebhookOutboxStats`' four fields (`size` always `pending + deadLettered` and equal to the `size` getter, `totalAttempts` summing capped attempts over every tracked pair), `PayoutWebhookOutboxRetrySummary`'s six fields (`attempted` counting throwing and non-boolean `deliverOne` calls and able to exceed the starting pending count across rounds, `deadLettered` read at run end including pre-existing dead letters, and `wouldRetry` present on dry runs only), and `PayoutWebhookOutboxRetryDryRunEntry`'s three fields (the literal `wouldRetry: true` answering only "would be attempted"), together with the attempt-input distinction (`status` validated but never stored, `at: undefined` taking the outbox clock), the `{ v: 1, entries }` snapshot wrapper with its restore-time boundary re-derivation, the `acknowledged + stillPending + deadLettered` closure over the pairs tracked at run start, and the `attempts`/`attempted` and dual `deadLettered` name disambiguations. Every claim was re-verified programmatically against the built library (80 checks). Wording aligned with escrow's webhook outbox types (#1743) where the shapes agree. Documentation only; no `src/` change; test count unchanged (2778).

- Reconcile payout result type tables (2026-12-14, backlog #1741): the Settlement payout references section now documents the three exported reconcile result types checked line by line against `src/taskLifecycle.ts` — `ReconcilePayoutsResult`'s five always-present groups (`matched` / `taskOnly` / `ledgerOnly` / `amountMismatch` / `unreconciled`, input order within each group, the caller's own task and ledger objects, the four task-group lengths summing to the batch's `PAID` count with non-`PAID` tasks in no group, and `ledgerOnly` also collecting rows whose reference appears only on an unreconciled or non-`PAID` task), `ReconcileAmountMismatch`'s five fields (`taskAmount` from the completion entry only and never `undefined`, `ledgerAmount` never `undefined`, and the optional `groupAmount` present exactly when a shared reference was checked as a batch total, with every group member getting its own entry), and `PayoutMismatch`'s three fields (`quoted` from the last `ACCEPT`, `paid` cumulative across installments but verbatim for a legacy sub-cent completion, and `delta` an exact minor-unit multiple that is never 0 in a returned object), together with the `LedgerPayout` ledger-row shape. Three reading rules are spelled out: the ledger axis and the quote axis are independent verdicts with different amount bases (a 40 + 60 installment settlement reports no `PayoutMismatch` yet reconciles on its 60 completion amount), the group basis counts pairing tasks only (an amountless member lands in `unreconciled` and does not turn its sibling into a group), and a missing amount is asymmetric by side (ledger-missing pairs as a reference-only match, task-missing never pairs). Every claim was re-verified programmatically against the built library. Wording aligned with escrow's reconcile result types (#1740) where the shapes agree. Documentation only; no `src/` change; test count unchanged (2778).

- Payout aging type tables (2026-12-14, backlog #1738): the Settlement payout references section now documents the three exported aging result types checked line by line against `src/taskLifecycle.ts` — `PayoutAgingResult`'s four always-present buckets (`0 <= ageDays < 7` / `7 <= ageDays < 30` / `ageDays >= 30` with exactly 30 included / `unknown`, input order within each bucket, the four lengths summing to the batch's unreconciled count), `PayoutAgingEntry`'s two fields (`id`, and `ageDays` floored to whole days from the last `PAYOUT_COMPLETE` entry with future timestamps clamped to 0, and no state/amount/task reference), and `UnknownPayoutAgingEntry`'s single `id` field with deliberately no `ageDays` or reason (both routes into `unknown` defensive, since validated construction guarantees a canonical completion entry). Three reading rules are spelled out: the completion entry is the only age origin (installments and request references never re-age a payout), only the unreconciled population ages (reconciled and non-`PAID` tasks, including `SPLIT_SETTLED`, appear in no bucket), and the fail-fast guard order is `now` first, batch second (the reverse of the escrow counterpart), with an empty batch returning four empty buckets and every call returning fresh arrays of fresh entries. Wording aligned with escrow's settlement aging types (#1737) where the shapes agree. Documentation only; no `src/` change; test count unchanged (2778).

- README transition table shape (2026-12-14, backlog #1735): the State machine section now documents the `TransitionEdge` / `transitionTable()` contract checked line by line against `src/taskLifecycle.ts` — the three always-present fields (`from: TaskState`, `event: TaskEvent`, `to: TaskState`, with `transition(from, event) === to` and the single `PARTIAL_PAYOUT` self-loop from `PAYOUT_PENDING` as an ordinary `from === to` edge, 24 edges in total), the legal-pair versus dispatch-payload distinction (an edge means the state/event pair is legal; amount, budget, evidence, and role-policy rules can still reject a particular dispatch), declaration-order semantics (states in table order with the four terminal states contributing no edges, events in declaration order within a state, `allowedEvents(state)` returning exactly that state's edge events in the same order), the fresh-array guarantee (the underlying table is module-private and unexported), the single-source guarantee across `transition()` / `allowedEvents()` / `transitionTable()` / `stateDiagram()` (a `direction LR` header, the first declared state as start, one rendered line per edge, and no closing lines for terminal states), and `transitionTableJson()` as the canonical-JSON form pinned by the committed `test/__snapshots__/transitionTable.snapshot.json` snapshot, closing with a worked `PAYOUT_PENDING` edge-filter example. Wording aligned with escrow's transition table shape (#1734) where the shapes agree. Documentation only; no `src/` change; test count unchanged (2778).

- Scheduler result type table (2026-12-13, backlog #1732): README's SLA deadlines section gains a Scheduler result type subsection naming `NextSlaDeadline`, the exported return type of `nextSlaDeadline()` whose name previously never appeared in the README — both fields (`task`, the same input-array object rather than a copy; `deadline`, the canonical ISO string for the task's current state), the absence of a `state` field contrasted with `NextTaskDeadline`, the `undefined` no-qualifier cases, the three exclusions (state already left, terminal task, already overdue with the exactly-at-`now` boundary), input-order tie keeping, the `expiredTasks` / `tasksApproachingDeadline` / `nextSlaDeadline` division of labor, and the fail-fast batch-before-`now` guard ordering. Every row was checked against `src/taskLifecycle.ts`. Documentation only; test counts unchanged (2778); no `src/` or bench change.

- Payout batch result types tables (2026-12-13, backlog #1729): README's Payout webhooks section gains a Batch result types subsection collecting the two exported batch result types whose names previously never appeared in the README — `BuildPayoutWebhooksResult` (the discriminated union where exactly one of `webhook` / `error` is set, with the `"unknown"` taskId for malformed entries, the duplicate-`eventId` failure that is never signed, the failed-build-never-claims-its-id rule, and the call-level throws including the duplicate-`taskId` whole-batch abort) and `DeliverPayoutWebhookToManyResult` (all 4 aggregate fields, the `delivered + failed === results.length` invariant, and the always-present aggregate `deadlineExceeded: boolean` contrasted with the optional per-endpoint flag), together with the 5 fields of its element type `DeliverWebhookResult` (the `attempts: 0` pre-flight and queued-past-deadline semantics, `status` present only when a response was received, `error` only on failure with the deadline text replacing the plain abort text, and the index-only join back to endpoints — no `url` field, unlike escrow's counterpart). Wording aligned with escrow's delivery result types table (#1728) where the shapes agree. Every row was checked field by field against `src/settlementWebhook.ts`. Documentation only; test counts unchanged (2778); no `src/` or bench change.

- Core types tables (2026-12-13, backlog #1726): README's State machine section gains a Core types subsection collecting the three exported core types whose names previously never appeared in the README — `TaskState` (the full 14-state string union, with the four terminal states, the `DRAFT` start, and the `PARTIAL_PAYOUT` self-loop), `TaskLifecycleOptions` (all 14 constructor fields in declaration order, each with its type, default, and semantics: the `Infinity` retry/dispute budgets, the positive-integer visit budgets, the payout/actor/evidence gates, the cumulative exact-payout and payout-cap comparisons, the idempotency seed and fingerprint re-attachment rules, the never-snapshotted `requireArbitrationEvidence` and `auditSecret`, and the snapshotted advisory `slaDeadlines`), and `DispatchOptions` (all 10 per-dispatch fields, with the length caps, the minor-unit amount validation, the arbitration-only `evidence`/`splitCents` scoping, the dedupe ordering, and the `expectedSeq` guard checked before every other validation). Both option interfaces' fail-closed unknown-key rejection is stated as implemented. Every row was checked field by field against `src/taskLifecycle.ts`. Documentation only; test counts unchanged (2778); no `src/` or bench change.

- Genesis prev-hash anchor tests (2026-12-13, backlog #1723): new `test/genesisPrevHash.test.ts` (13 cases) pins `GENESIS_PREV_HASH` as the audit hash chain's anchor — the constant's literal value (`"GENESIS"`), a dispatch-built history's first entry linking to it, and the verdicts when that first `prevHash` is rewritten: an arbitrary string, a plausible 64-hex digest, the entry's own hash, and a case-mangled value each fail `verifyHistoryChain` and are named by `parseHistory` at `entry[0]` / seq 1 (including when a later entry is also tampered, so the genesis break is reported first). Empty and single-entry boundaries are pinned (empty verifies vacuously; a single entry anchors and verifies, and its rewritten anchor fails at entry 0), a hashless legacy history is pinned as carrying no anchor to check, and a keyed (HMAC) chain anchors identically under its secret. Mutation check: changing the constant's value in an isolated scratch copy turns the new tests red (restored; the main checkout was untouched). Test counts 2765 -> 2778; pure tests, no `src/` or bench change.

- Payout webhook options tables (2026-12-13, backlog #1720): README's Payout webhooks section gains three collected option tables — `BuildPayoutWebhookOptions` (4 options), `BuildPayoutWebhooksOptions` (4 options), and `VerifyPayoutWebhookOptions` (9 options, with a Strict column for `verifyPayoutWebhookStrict`) — replacing the scattered narrative mentions the strict-mode switches, freshness windows, and key-binding options previously had. Every row lists the option name, its default, and its semantics (including the inclusive freshness boundaries, the mutual-exclusion and dual-credential composition rules, and the fail-closed versus throws split), each checked field by field against `src/settlementWebhook.ts`: the strict defaults (`STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS` 300000, `STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS` 60000, `requireEventId: true`), the anti-downgrade guard on explicitly disabling a freshness window together with `requireEventId: false`, the 256-character `MAX_EVENT_ID_LENGTH` cap, and the unknown-option-key configuration errors are all stated as the source implements them. Documentation only; test counts unchanged; no `src/` or bench change.

- PayoutWebhookPayload shape demo segment (2026-12-12, backlog #1717): `src/demo.ts` gains a segment right after the main HMAC payout webhook that prints the complete `PayoutWebhookPayload` JSON of the same fixed signed webhook — the exported payload type had 40 unit-test mentions but no demo, bench, or README appearance, and the demo previously printed only verdicts and delivery results, never the wire body a receiver copies. The builder constructs the payload in canonical (sorted) key order, so `JSON.stringify(payload)` is exactly the signed bytes: the segment prints `{"at":"2026-03-09T10:00:00.000Z","event":"PAYOUT_COMPLETE","eventId":"evt_demo_main_webhook_001","payoutAmount":10098.5,"payoutRef":"xfer-88f2","taskId":"DEMO-001"}`, the six-field set in that order (`quotedAmount` omitted — the main task's ACCEPT entry carries no quote), and a signature-coverage line stating the HMAC-SHA256 signs exactly those JSON bytes — every payload field, not the signature itself or delivery headers — with the JSON string itself verifying `true` through the raw-body path and the same JSON with `payoutAmount` 10098.5 -> 10099.5 verifying `false`. The segment's hand-pinned fixture check pins the key order, every value and JSON type, and the exact JSON text, so a drifted payload shape fails the demo itself. `DemoResult` gains `payoutPayload` / `payoutPayloadJson` / `payoutPayloadKeys` / `payoutPayloadJsonVerified` / `payoutPayloadTamperedJsonVerified`; `PayoutWebhookPayload` is imported as a type into `src/demo.ts`. `test/demo.test.ts` (2 cases) pins the field set and key values, the JSON round-trip, independent string- and object-path re-verification, the tamper rejection, the printed lines and segment position, and two-run byte-identical output; the golden output grows by 5 lines (1248 -> 1253). Mutation check: changing the pinned `payoutAmount` expectation in the compiled demo makes it exit 1 at the segment's fixture error (restored). Test counts 2763 -> 2765; README demo narrative and test counts aligned; no bench or library change.

- Input length-limit summary table (2026-12-12, backlog #1714): README gains an "Input length limits" section collecting every exported `MAX_*` cap in one table — constant, limit in characters, the field it applies to, and the entry points that enforce it — replacing the scattered one-to-three mentions each cap previously had. All eight exported caps are listed (`MAX_TASK_ID_LENGTH`, `MAX_ACTOR_LENGTH`, `MAX_NOTE_LENGTH`, `MAX_EVIDENCE_LENGTH`, `MAX_PAYOUT_REF_LENGTH`, `MAX_IDEMPOTENCY_KEY_LENGTH`, `MAX_EVENT_ID_LENGTH`, `MAX_OUTBOX_ERROR_LENGTH`), each row cross-checked against `src/taskLifecycle.ts`, `src/settlementWebhook.ts`, `src/settlementSummary.ts`, and `src/quorum.ts`: exactly-at-cap values are accepted and one character over is rejected with a named error at every listed entry point (constructor, `dispatch()`, `parseHistory()`, snapshot parsers, `reconcilePayouts()`, webhook build/dedupe/outbox, quorum checks), with the single documented exception that `MAX_OUTBOX_ERROR_LENGTH` truncates with the `…[truncated]` marker instead of rejecting. The section also records the two deliberate non-caps (read-only lookups such as `tasksByPayoutRef()` and `rolePolicy` actor names). Documentation only; test counts unchanged (2763); no `src/` or bench change.

- Strict payout webhook future-skew boundary demo readings (2026-12-12, backlog #1711): the demo's strict verification segment now reads the named future-side default constant itself — `STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS` (60000) is imported into `src/demo.ts` (previously the segment printed the 60-second guard as a hard-coded literal and the constant had no demo appearance, while its bench row landed under backlog #1690 and the max-age twin under #1699) and the same fixed signed notification is verified under injected receiver clocks with its payload 30 seconds ahead (verifies), exactly at the future-skew boundary (verifies, inclusive), and 1 ms past it (fails closed, signature alone still verifies), alongside the existing fresh / max-age boundary / 10-minute-stale / keyless readings. `DemoResult` gains `strictMaxFutureSkewMs` / `strictWithinFutureSkew` / `strictAtFutureSkewBoundary` / `strictPastFutureSkewBoundary`; the segment's hand-pinned fixture check pins the constant's value and all three future-side verdicts, so a drifted default fails the demo itself. `test/demo.test.ts` pins the new readings, independent re-drives at 30 seconds / exactly 60 seconds / 1 ms past / 61 seconds ahead, the printed future-skew boundary line and two-run byte-identical output; the golden output grows by 1 line (1247 -> 1248). Test counts unchanged (2763); README demo narrative synced; no bench or library change.

- Task-id and event-id length-guard throughput baselines (2026-12-12, backlog #1708): `bench/bench.ts` gains two rows in the `MAX_NOTE_LENGTH` guard's 2-case corpus shape, closing the length-guard group — `MAX_TASK_ID_LENGTH taskId guard (2-case corpus)` measured at ~2,063 ops/sec (484.64 µs/op) and `MAX_EVENT_ID_LENGTH eventId guard (2-case corpus)` at ~2,071 ops/sec (482.93 µs/op), against ~1,726 ops/sec for the note guard, ~2,136 ops/sec for the actor guard, and ~1,051 ops/sec for the idempotencyKey guard in the same run. Both caps had unit tests and demo length-limit probes but no throughput baseline, while their five sibling length guards (note, evidence, payoutRef, actor, idempotencyKey) each had one. An exactly-at-limit task id (256) constructs a task in DRAFT storing the exact id and its PUBLISH lands OPEN with 1 entry, and 257 characters is refused verbatim before any task exists; an exactly-at-limit eventId (256) builds the fixed PAID fixture's signed webhook with its payload fields and deterministic HMAC signature pinned (the pinned signature is also verified once outside the timed loop), and 257 characters is refused verbatim before signing with the task untouched in PAID. The hand-pinned limits, rejection texts, and zero-residue readings are self-checked on every iteration, so a drifted cap or message fails the bench itself; filler strings are presented only by length, never printed. Mutation check: corrupting the expected task-id rejection text in the compiled bench makes it exit 1 at fixture load (restored by rebuild). Test counts unchanged (2763); README Benchmarks gains the two measured rows (160 -> 162 paths, prose count corrected from a stale one hundred fifty-six) with the prose and date footnote synced; no `src/` change.

- Actor and idempotency-key length-guard throughput baselines (2026-12-12, backlog #1705): `bench/bench.ts` gains two rows in the `MAX_NOTE_LENGTH` guard's 2-case corpus shape — `MAX_ACTOR_LENGTH actor guard (2-case corpus)` measured at ~3,274 ops/sec (305.46 µs/op) and `MAX_IDEMPOTENCY_KEY_LENGTH idempotencyKey guard (2-case corpus)` at ~1,686 ops/sec (593.25 µs/op), against ~2,398 ops/sec for the note guard in the same run. Both caps had unit tests and demo probes (DEMO-097 / DEMO-098) but no throughput baseline, while their sibling dispatch guards (note, evidence, payoutRef) each had one. Each case runs on a fresh task inside the timed pass: an exactly-at-limit actor (256) lands OPEN with 1 entry recorded verbatim and 257 characters is refused verbatim with the task untouched in DRAFT; an exactly-at-limit idempotencyKey (256) lands OPEN with 1 entry and its same-key retry is a no-op, and 257 characters is refused verbatim — on re-presentation too, since the length check precedes the dedupe lookup — with the task untouched. The hand-pinned limits, rejection texts and zero-residue readings are self-checked on every iteration, so a drifted cap or message fails the bench itself; filler strings are presented only by length, never printed. Mutation check: corrupting the expected actor rejection text in the compiled bench makes it exit 1 at fixture load (restored by rebuild). Test counts unchanged (2763); README Benchmarks gains the two measured rows (158 -> 160 paths) with the prose and date footnote synced; no `src/` change.

- Evidence and payoutRef length-guard throughput baselines (2026-12-12, backlog #1702): `bench/bench.ts` gains two rows in the `MAX_NOTE_LENGTH` guard's 2-case corpus shape — `MAX_EVIDENCE_LENGTH evidence guard (2-case corpus)` measured at ~2,043 ops/sec (489.47 µs/op) and `MAX_PAYOUT_REF_LENGTH payoutRef guard (2-case corpus)` at ~2,123 ops/sec (471.01 µs/op), against ~2,495 ops/sec for the note guard in the same run. Both caps had unit tests and demo probes (backlog #1693) but no throughput baseline. Each case drives a fresh task to the guarded state (DISPUTED / PAYOUT_PENDING, 7 entries) inside the timed pass: exactly-at-limit evidence (32768) lands APPROVED with 8 entries recorded verbatim and 32769 characters is refused verbatim with the task untouched; an exactly-at-limit payoutRef (256) settles PAID with 8 entries recorded verbatim and 257 characters is refused verbatim with the task untouched. The hand-pinned limits, rejection texts and zero-residue readings are self-checked on every iteration, so a drifted cap or message fails the bench itself; filler strings are presented only by length, never printed. Mutation check: corrupting the expected evidence rejection text makes the bench exit 1 at fixture load (restored). Test counts unchanged (2763); README Benchmarks gains the two measured rows (156 -> 158 paths) with the prose and date footnote synced; no `src/` change.

- Strict payout webhook max-age boundary demo readings (2026-12-12, backlog #1699): the demo's strict verification segment now reads the named default constant itself — `STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS` (300000) is imported into `src/demo.ts` (previously the segment printed the 5-minute window as a hard-coded literal and the constant had no demo appearance) and the same fixed signed notification is verified under injected receiver clocks exactly at the max-age boundary (verifies, inclusive) and 1 ms past it (fails closed, signature alone still verifies), alongside the existing fresh / 10-minute-stale / keyless readings. `DemoResult` gains `strictMaxAgeMs` / `strictAtMaxAgeBoundary` / `strictPastMaxAgeBoundary`; the segment's hand-pinned fixture check pins the constant's value and both boundary verdicts, so a drifted default fails the demo itself. `test/demo.test.ts` pins the new readings, the printed boundary line and two-run byte-identical output; the golden output grows by 1 line (1246 -> 1247). Test counts unchanged (2763); README demo narrative synced; no bench or library change.

- Batch remaining-owed throughput baseline (2026-12-12, backlog #1696): `bench/bench.ts` gains one row, `totalRemainingOwed (6 mixed tasks)`, measured at ~10,102 ops/sec (98.99 µs/op) — the batch form of `remainingOwed` had unit tests, README coverage and a demo segment (backlog #1687) but no throughput baseline while its batch siblings `totalQuoted` / `totalPaidOut` / `summarizeTaskSettlements` each had one. The fixture reuses the demo's six-task mixed batch (exact-paid quoted 120, underpaid 100/90, mid-installment 200 with a 50 `PARTIAL_PAYOUT`, overpaid 80/100, quoted-but-unpaid 60, quoteless-paid 45; readings 0 / 1000 / 15000 / -2000 / undefined / undefined minor units), and every timed iteration self-checks the total against both the hand-computed 14000 and the per-task `remainingOwed` sum, so the identity the helper is defined by is pinned on every pass and the row's cost includes that check; the empty batch is pinned to 0 once, outside the timed loop. Mutation check: changing the expected total from 14000 to 14001 in the compiled bench makes it exit 1 at fixture load (restored). Test counts unchanged (2763); README Benchmarks gains the measured row (155 -> 156 paths) with the prose and date footnote synced; no `src/` change.

- Evidence and payoutRef length-limit demo probes (2026-12-12, backlog #1693): the caller string length-limit demo segment grows from four guard probes to six, adding the two caps that had unit tests but no demo appearance — arbitration `evidence` (`MAX_EVIDENCE_LENGTH`, 32768) and dispatch `payoutRef` (`MAX_PAYOUT_REF_LENGTH`, 256), the dataquest mirror of escrow's note/settlementRef probes (backlog #1692). DEMO-128 is driven to DISPUTED (7 entries), its `ARBITRATE_APPROVE` with 32769-character evidence is refused verbatim (`invalid dispatch options: evidence must be at most 32768 characters, got 32769`) with state and history untouched, and exactly 32768 characters lands APPROVED (8 entries) recorded verbatim; DEMO-129 is driven to PAYOUT_PENDING (7 entries), its `PAYOUT_COMPLETE` with a 257-character payoutRef is refused verbatim (`invalid dispatch options: payoutRef must be at most 256 characters, got 257`) with no residue, and exactly 256 characters settles PAID (8 entries) recorded verbatim. New `DEMO_LIMIT_EVIDENCE_TASK_ID` / `DEMO_LIMIT_PAYOUT_REF_TASK_ID` fixtures; `DemoResult` gains the two probe tasks with their rejection errors and zero-residue readings; the segment header now names all six caps. `test/demo.test.ts` pins both boundaries, the verbatim errors, the printed lines and two-run byte-identical output; the golden output grows by 4 lines (1242 -> 1246). Test counts unchanged (2763); README demo narrative synced; no bench change.

- Strict payout webhook future-skew guard throughput baseline (2026-12-11, backlog #1690): `bench/bench.ts` gains one row, `verifyPayoutWebhookStrict (future-skew guard, payload 30s ahead)` — the dataquest mirror of escrow's strict future-skew row (backlog #1689) — measured at ~128,705 ops/sec (7.77 µs/op), against ~129,369 ops/sec for the signing-clock strict row in the same run: the same three-gate cost with the clock on the other side of the payload timestamp. The injected clock is pinned 30 seconds before the payload `at`, so the payload sits 30 seconds in the future inside the strict default `STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS` (60 seconds) guard and the future-skew gate is the binding one; only `now` is passed, so all three strict defaults resolve on every call. Outside the timed loop, a clock 1 ms before the boundary is pinned to `false` while the signature itself still verifies under the legacy verifier (only the strict future-skew gate rejects it), and a clock exactly at the boundary still verifies (inclusive); the guard window is read off the library default constant, not re-pinned. Mutation check: pushing the fixture clock 1 ms past the boundary makes the bench exit 1 at fixture load (restored). Test counts unchanged (2763); README Benchmarks gains the measured row (154 -> 155 paths) with the prose and date footnote synced; no `src/` change.

- Batch remaining-owed demo segment (2026-12-11, backlog #1687): `src/demo.ts` gains a closing segment for `totalRemainingOwed(tasks)`, the payer-side batch reconciliation reading that had unit tests and README coverage but no demo appearance (only per-task `remainingOwed` and the major-unit `totalQuoted`/`totalPaidOut` pair appeared) — six tasks DEMO-122..DEMO-127 under fixed literal timestamps (exact-paid quoted 120, underpaid 100/90, mid-installment 200 with a 50 `PARTIAL_PAYOUT`, overpaid 80/100, quoted-but-unpaid 60, quoteless-paid 45) read remaining 0 / 1000 / 15000 / -2000 / undefined / undefined minor units and sum to exactly 14000, the overpayment offsetting and the two unobservable balances contributing 0. New `DEMO_BATCH_OWED_INPUTS` fixture; `DemoResult` gains `batchOwedTasks` / `batchOwedReadings` / `batchOwedTotal`; module docstring gains the segment paragraph. `test/demo.test.ts` (2 cases) pins the per-task readings, the total, an independent `totalRemainingOwed`/`remainingOwed` re-drive, the printed lines, the segment's closing position after the settlement report CSV segment, and two-run byte-identical output; the golden output grows by 9 lines (1233 -> 1242). Mutation check: changing the compiled demo's expected total from 14000 to 14001 makes the demo exit 1 at the segment's hand-pinned fixture error (restored). Test counts 2761 -> 2763; README demo narrative and test counts aligned; no bench change.

- Settlement report CSV demo segment (2026-12-11, backlog #1684): `src/demo.ts` gains a closing segment for the single-report CSV form, which had unit tests and bench rows but no demo appearance (the transport segment shows the JSON and NDJSON forms) — DEMO-121, quoted 100 (10000 minor units), settles underpaid at 90 (`xfer-demo-report-csv`) and its PAID `buildTaskSettlementReport()` reads `{ taskId: "DEMO-121", state: "PAID", quoted: 10000, paid: 9000, remaining: 1000, payoutRef: "xfer-demo-report-csv", mismatch: { quoted: 100, paid: 90, delta: -10 }, complete: true }`; `renderTaskSettlementReportCsv` renders it to exactly the pinned two lines (header plus one data row, the mismatch flattened into `mismatchQuoted`/`mismatchPaid`/`mismatchDelta` cells), `parseTaskSettlementReportCsv` parses it back deep-equal across all eight fields, and the re-render is byte-identical. New `DEMO_REPORT_CSV_*` constants; `DemoResult` gains `reportCsvTask` / `reportCsvReport` / `reportCsvText` / `reportCsvParsed` / `reportCsvReRendered`; module docstring gains the segment paragraph. `test/demo.test.ts` (2 cases) pins the report fields, the CSV bytes, the round-trip, an independent parse/render re-drive, the printed lines, the segment's closing position after the quorum snapshot restore segment, and two-run byte-identical output; the golden output grows by 7 lines (1226 -> 1233). Mutation check: changing the compiled demo's settled amount from 90 to 91 makes the demo exit 1 at the segment's hand-pinned fixture error (restored). Test counts 2759 -> 2761; README demo narrative and test counts aligned; no bench change.

- Keyed task settlements summary CSV (2026-12-11, backlog #1681): `renderTaskSettlementsCsv(summary, { auditSecret })` / `parseTaskSettlementsCsv(text, { auditSecret })` gain a keyed mode — the dataquest mirror of escrow's keyed summary CSV (backlog #1680), reusing the single-report CSV trailer format (backlog #1678) with its own domain tag. Keyed rendering appends a `#mac:v1:<hex>` trailer line after the data row, the HMAC-SHA256 digest over the domain-separated input `task-settlements-summary-csv:v1\n` followed by the plain CSV text exactly as rendered; the plain rows stay byte-identical, so the totals remain spreadsheet-readable. Keyed parsing checks the trailer before any CSV parsing — transport noise the plain parser tolerates (BOM, CRLF/CR endings, trailing blank lines) is normalized away and the MAC is compared in constant time (`constantTimeHexEqual`) before the structural and arithmetic checks run, so a correctly-signed but arithmetically wrong CSV still reports the arithmetic error. A wrong secret, a tampered total or MAC, a missing trailer, or a non-`v1` trailer (named in the error) all throw `cannot parse task settlements CSV: …`; the two forms never accept each other, and a trailer signed under the single-report domain tag does not verify, so a signed import cannot silently downgrade or cross documents. The secret is a non-empty string or `Buffer` (a configuration error when empty or mistyped, via the shared `assertSettlementMacSecret`), never written into the text; `opts` reuses the already-exported `AuditChainOptions`, so no new type is exported. The MAC authenticates the CSV text; it does not re-verify the audit histories the summary claims to summarize. `test/taskSettlementsSummaryCsvKeyed.test.ts` (19 cases) pins mixed exact/underpaid/quoteless, exact, and all-zero round-trips with plain rows unchanged, the MAC coverage against a hand-written plain CSV, string/Buffer interchangeability, secret secrecy, tampered total/MAC and wrong-secret rejection, both forms never accepting each other, single-report-tag cross-rejection, correctly-signed arithmetic/structural errors, unsupported-version and malformed-trailer rejection, empty/mistyped-secret configuration errors on both sides, non-string input, BOM/CRLF/trailing-blank-line tolerance, the unkeyed regression, and fresh-object parses. Mutation check: changing the domain tag in the compiled output turns 3 of the 19 new tests red (restored). Test counts 2740 -> 2759; README settlement section and SECURITY.md gain the keyed note; no bench change.

- Keyed single-task settlement report CSV (2026-12-11, backlog #1678): `renderTaskSettlementReportCsv(report, { auditSecret })` / `parseTaskSettlementReportCsv(text, { auditSecret })` gain a keyed mode — the dataquest mirror of escrow's keyed single-report CSV trailer (backlog #1677) and the CSV sibling of the keyed single-report JSON (backlog #1657). Keyed rendering appends a `#mac:v1:<hex>` trailer line after the data row, the HMAC-SHA256 digest over the domain-separated input `task-settlement-report-csv:v1\n` followed by the plain CSV text exactly as rendered; the plain rows stay byte-identical, so the figures remain spreadsheet-readable. Keyed parsing checks the trailer before any CSV parsing — transport noise the plain parser tolerates (BOM, CRLF/CR endings, trailing blank lines) is normalized away, the exact bytes above the trailer are tried before the normalized form so a quoted `payoutRef` carrying its own CRLF still verifies, and the MAC is compared in constant time (`constantTimeHexEqual`) before the structural and settlement-arithmetic checks run, so a correctly-signed but arithmetically wrong CSV still reports the arithmetic error. A wrong secret, a tampered figure or MAC, a missing trailer, or a non-`v1` trailer (named in the error) all throw `cannot parse task settlement report CSV: …`; the two forms never accept each other, so a signed import cannot silently downgrade to the unkeyed form. The secret is a non-empty string or `Buffer` (a configuration error when empty or mistyped, via the shared `assertSettlementMacSecret`), never written into the text; `opts` reuses the already-exported `AuditChainOptions`, so no new type is exported. The MAC authenticates the CSV text; it does not re-verify the audit chain the report claims to summarize. `test/taskSettlementReportCsvKeyed.test.ts` (19 cases) pins exact / underpaid / quoteless round-trips with byte-identical re-render and plain rows unchanged, the MAC coverage against a hand-written plain CSV, string/Buffer interchangeability, secret secrecy, tampered figure/MAC and wrong-secret rejection, both forms never accepting each other, correctly-signed arithmetic/structural errors, unsupported-version and malformed-trailer rejection, empty/mistyped-secret configuration errors on both sides, non-string input, BOM/CRLF/trailing-blank-line tolerance, quoted line-break payoutRefs (LF and CRLF), the unkeyed regression, and fresh-object parses. Mutation check: changing the domain tag in the compiled output turns 3 of the 19 new tests red (restored). Test counts 2721 -> 2740; README settlement section and SECURITY.md gain the keyed note; no bench change.

- Quorum snapshot restore demo segment (2026-12-11, backlog #1675): `src/demo.ts` gains a closing segment for the plain `restoreQuorum` restart path, which had unit tests and a bench row but no demo appearance (the signed-envelope restore was shown under #1539) — a 2-of-3 moderator quorum collects one plain approval (mod-1 at the fixed clock 2026-04-06T09:00:00.000Z, approvalCount 1, hasQuorum false), snapshots to the pinned v1 document, and is restored after a JSON round-trip reading exactly what it read before the restart; mod-2's vote on the restored quorum brings it to approvalCount 2 with hasQuorum true, and restoring under a mismatched threshold 3 is refused with the verbatim `invalid quorum snapshot: threshold 2 does not match config threshold 3`. The printed lines state plainly that the plain snapshot carries no MAC — only trusted snapshots belong in this form, with the signed envelope as the authenticated alternative. New `DEMO_RESTORE_QUORUM_*` constants; `DemoResult` gains `restoreQuorumSnapshot` / `restoreQuorumRestored` / `restoreQuorumReadings` / `restoreQuorumMismatchError`; module docstring gains the segment paragraph. `test/demo.test.ts` (2 cases) pins the snapshot document, the before/restore/second-vote readings, the mismatch error, an independent re-drive through `createQuorum`/`restoreQuorum`, the printed lines, the segment's closing position after the settlement report transport segment, and two-run byte-identical output; the golden output grows by 6 lines (1220 -> 1226). Mutation check: changing the compiled demo's threshold constant from 2 to 3 makes the demo exit 1 at the segment's hand-pinned fixture error (restored). Test counts 2719 -> 2721; README demo narrative and test counts aligned; no bench change.

- Single-task settlement report CSV throughput baselines (2026-12-11, backlog #1672): `bench/bench.ts` gains two rows for the spreadsheet sibling of the single-report JSON transport (backlog #1660), which had no baseline while the JSON pair and the batch summary CSV did — `renderTaskSettlementReportCsv` and `parseTaskSettlementReportCsv` over the same fixed underpaid PAID report the JSON rows use (quoted 100, settled 90, payoutRef "bench-pay-report-json-01", mismatch carried), measured at ~340,233 ops/sec (2.94 µs/op) rendering and ~145,544 ops/sec (6.87 µs/op) parsing. Every timed iteration self-checks against hand-computed expectations (the hand-written two-line CSV text, all eight report fields); render -> parse -> render byte stability is pinned once outside the timed loop. The CSV pair inverts the JSON pair's shape: CSV rendering is the cheap direction (a header plus one row of cells, no canonicalization), while CSV parsing pays the record scanner plus canonical-spelling checks on top of the same shape and arithmetic recomputation. Mutation check: changing the pinned CSV `remaining` cell from 1000 to 1001 in an isolated copy makes the bench exit 1 at fixture load (scratch deleted). Test counts unchanged (2719); README Benchmarks gains the two measured rows (152 -> 154 paths, prose count corrected from a stale 149) with the prose and date footnote synced; no `src/` change.

- Batch outstanding-balance total (2026-12-11, backlog #1669): `totalRemainingOwed(tasks)` in `src/taskLifecycle.ts`, exported from the package root — the batch form of `remainingOwed()`, completing the batch trio with `totalQuoted()` and `totalPaidOut()`. Each task delegates to `remainingOwed()` and its `remaining` figure accumulates in integer minor units, so the result is in minor units (unlike the major-unit quoted/paid pair) and `totalRemainingOwed(tasks) === Σ (remainingOwed(t)?.remaining ?? 0)` holds by construction. Presence-based, not state-based, exactly like `remainingOwed()`: a mid-installment `PAYOUT_PENDING` task contributes its shrinking balance, a quoteless or unpaid task contributes 0, and an overpaid task contributes its negative balance unclamped so overpayments offset underpayments. Fail-fast before any figure is summed, mirroring `totalPaidOut()`: a non-array batch or non-task entry throws `invalid totalRemainingOwed: …`, and a repeated task id throws `invalid totalRemainingOwed: duplicate task "<id>"` covering every state; overflow — a legacy giant whose minor-unit conversion fails, or a batch summing past `Number.MAX_SAFE_INTEGER` minor units — throws `total remaining owed computation overflowed: inputs too large` instead of returning a rounded total. Pure. `test/totalRemainingOwed.test.ts` (12 cases) pins the empty batch, exact/underpaid/overpaid balances, the mid-installment contribution, quoteless/unpaid/no-amount zeros, a mixed batch hand-reconciled against the per-task identity, duplicate-id rejection (including winning over an overflowing sibling), non-array/non-task guards, legacy-giant and accumulation overflow, and purity. Mutation check: clamping each balance at 0 in the compiled output turns the overpaid and mixed-batch tests red (restored by rebuild). Test counts 2707 -> 2719; README settlement section gains the batch-balance paragraph and the fail-fast reader count moves four -> five; no bench change.

- Settlement report transport demo segment (2026-12-11, backlog #1666): `src/demo.ts` gains a closing segment that shows a settlement report leaving the process — DEMO-120, quoted 100 (10000 minor units), pays one `PARTIAL_PAYOUT` installment of 30 (`xfer-demo-report-part`) and its mid-installment `buildTaskSettlementReport()` reads `{ taskId: "DEMO-120", state: "PAYOUT_PENDING", quoted: 10000, paid: 3000, remaining: 7000, complete: false }` with no `payoutRef` yet; `renderTaskSettlementReportJson` renders it as canonical JSON, `parseTaskSettlementReportJson` parses it back deep-equal, and the re-render is byte-identical; the closing `PAYOUT_COMPLETE` of 70 (`xfer-demo-report-final`) lands PAID with the after report reading paid 10000, remaining 0, complete true; `diffTaskSettlementReport(before, after)` reports exactly the five moved fields (state `PAYOUT_PENDING -> PAID`, paid 3000 -> 10000, remaining 7000 -> 0, `payoutRef` appearing, complete `false -> true`) with no `quotedChanged`; and a three-report batch (DEMO-111 exact-payout, DEMO-119 installment, DEMO-120) round-trips through `taskSettlementReportsToNdjson` / `taskSettlementReportsFromNdjson` (three canonical lines printed in full, import deep-equal, re-export byte-identical). New `DEMO_REPORT_TRANSPORT_*` constants; `DemoResult` gains `reportTransportTask` / `reportTransportBefore|Json|Parsed|ReRendered|After|Diff|Batch|Ndjson|Imported|ReExported`; module docstring gains the segment paragraph. `test/demo.test.ts` (2 cases) pins the before/after report fields, the canonical JSON bytes, the five-field diff, the NDJSON line count and round-trip, an independent re-drive of the same installment and closing payment, the printed lines, the segment's closing position after the arbitrated split segment, and two-run byte-identical output; the golden output grows by 11 lines (1209 -> 1220). Mutation check: changing the installment from 30 to 31 in the compiled demo turns the new structured test red with the segment's hand-pinned fixture error (restored). Test counts 2705 -> 2707; README demo narrative and test counts aligned; no bench change.

- Single-task settlement report JSON/diff throughput baselines (2026-12-11, backlog #1663): `bench/bench.ts` gains three rows for the single-report transport forms that had no baseline while their batch twins did — `renderTaskSettlementReportJson` and `parseTaskSettlementReportJson` over one fixed underpaid PAID report (quoted 100, settled 90, payoutRef "bench-pay-report-json-01", mismatch carried), measured at ~112,083 ops/sec (8.92 µs/op) rendering and ~308,136 ops/sec (3.25 µs/op) parsing, and `diffTaskSettlementReport` over an installment before/after pair (70 of a 100 quote landed in PAYOUT_PENDING against the closed PAID report — state, paid, remaining, payoutRef, and complete move, the quote stays), measured at ~1,536,295 ops/sec (0.65 µs/op). Every timed iteration self-checks against hand-computed expectations (the hand-written canonical JSON text, all eight report fields, the five changed diff fields with from/to values); render -> parse -> render byte stability and the identical-pair empty diff are pinned once outside the timed loop. Parsing runs faster than rendering here — rendering pays canonicalization plus the arithmetic recomputation, parsing pays `JSON.parse` plus the same checks — and the diff, a pure field comparison, is the fastest of the three. Mutation check: changing the diff self-check's expected `remainingChanged.from` from 3000 to 3001 in an isolated copy makes the bench exit 1 at fixture load (scratch deleted). Test counts unchanged (2705); README Benchmarks gains the three measured rows (149 -> 152 paths) with the prose and date footnote synced; no `src/` change.

- Single-task settlement report CSV render/parse (2026-12-10, backlog #1660): `renderTaskSettlementReportCsv(report)` / `parseTaskSettlementReportCsv(text)` in `src/settlementSummary.ts` — the bookkeeping-hop sibling of the single-report JSON (backlog #1649) and the single-report mirror of the summary CSV. The header is `taskId,state,quoted,paid,remaining,payoutRef,mismatchQuoted,mismatchPaid,mismatchDelta,complete`: minor-unit columns stay integer minor units, the nested `mismatch` flattens into its three major-unit figures verbatim (legacy sub-cent figures survive), absent optionals are empty cells, the mismatch trio is all-empty or all-present, and `complete` is `true`/`false`; `taskId`/`payoutRef` are RFC 4180-quoted. Both directions run the existing report shape check plus settlement-arithmetic recomputation; import additionally requires the exact header, one data row, and canonical integer/decimal spellings, with BOM/CRLF/trailing-blank-line transport noise tolerated. New type `TaskSettlementReportCsv` exported; the shared CSV record/integer parsers gain an error-prefix parameter (summary messages unchanged). `test/taskSettlementReportCsv.test.ts` (17 cases) pins exact / underpaid / overpaid / quoteless / unsettled / installment / legacy-sub-cent round-trips with byte-identical re-render, quoting survival, transport noise, fresh-copy parses, and strict rejection of wrong headers, extra rows, non-canonical spellings, partial mismatch trios, non-boolean `complete`, tampered arithmetic, and malformed quoting. Test counts 2688 -> 2705; README settlement section gains the CSV paragraph; no bench change.

- Keyed single-task settlement report JSON (2026-12-10, backlog #1657): `renderTaskSettlementReportJson(report, { auditSecret })` / `parseTaskSettlementReportJson(text, { auditSecret })` gain a keyed mode — the report is wrapped in an HMAC-SHA256 envelope `{ v: 1, report, mac }` (same shape as the keyed summary envelope, backlog #1622, and escrow's keyed single-report envelope, backlog #1646; the keyed second step after the plain form, backlog #1649). The MAC covers the canonical JSON of the report (keys sorted, so a reordered document still verifies), is compared in constant time, and the secret (non-empty string or `Buffer`, a configuration error when empty or mistyped) never enters the text. Parse checks the envelope first (exactly the three fields, `v` exactly `1`, `mac` a 64-character lowercase hex string), then the MAC, then the report shape check and settlement-arithmetic recomputation — so a correctly-signed but arithmetically wrong report still reports the arithmetic error, and a report that cannot be canonicalized (a `1e999` figure) is a MAC mismatch, not a leaked canonicalization error. The two forms never accept each other: a keyed document without the secret fails the shape check, and a plain document with the secret fails the envelope check. The MAC authenticates the document; it does not re-verify the audit chain the report claims to summarize. New type `KeyedTaskSettlementReportJson` exported; the shared secret guard is renamed `assertSettlementMacSecret` now that summary and report both use it. `test/taskSettlementReportJsonKeyed.test.ts` (21 cases) pins exact / underpaid / quoteless round-trips and byte-identical re-render, the envelope shape and MAC format with the MAC coverage pinned against a hand-written canonical string, deterministic rendering under shuffled key order, secret secrecy, string/Buffer interchangeability, wrong/missing-secret rejection, both forms never accepting each other, tampered figure/MAC/version/extra-field (including a smuggled secret) rejection, missing-field and malformed-MAC rejection, correctly-signed arithmetic/shape errors, the non-finite-figure MAC mismatch, empty/mistyped-secret configuration errors on both sides, keyed render-time rejection, the unkeyed regression, and fresh-object parses. Test counts 2667 -> 2688; README settlement section and SECURITY.md gain the keyed note; no bench change.

- Installment payout demo segment (2026-12-10, backlog #1653): `src/demo.ts` gains a `PARTIAL_PAYOUT` segment — DEMO-119, quoted 100 (10000 minor units), settles in two tranches of 30 each under distinct payoutRefs (`xfer-demo-part-1` / `xfer-demo-part-2`) with `remainingOwed()` falling 10000 -> 7000 -> 4000 while the task stays `PAYOUT_PENDING` and `isSettlementComplete()` still reads false, then closes with a `PAYOUT_COMPLETE` of 40 (`xfer-demo-part-final`) landing PAID with the final `buildTaskSettlementReport()` reading `{ taskId: "DEMO-119", state: "PAID", quoted: 10000, paid: 10000, remaining: 0, payoutRef: "xfer-demo-part-final", complete: true }` and both settlement-complete readings true. New `DEMO_PARTIAL_PAYOUT_*` constants; `DemoResult` gains `partialPayoutTask` / `partialPayoutOwedBefore|AfterFirst|AfterSecond|AfterClose` / `partialPayoutCompleteAfterSecond` / `partialPayoutReport` / `partialPayoutComplete|CompleteExact`; module docstring gains the segment paragraph. `test/demo.test.ts` (2 cases) pins the tranche amounts and refs, the three remaining readings, the final report fields, an independent re-drive of the same tranches, the printed lines, the segment's position between the exact-payout gate and payout-cap segments, and two-run byte-identical output; the golden output grows by 7 lines (1202 -> 1209). Mutation check: changing the first tranche from 30 to 31 in an isolated copy turns the new structured test red (scratch deleted). Test counts 2665 -> 2667; README test counts aligned, no README section change (the installment semantics were documented under #1635).

- Single-task settlement report diff (2026-12-10, backlog #1650): `diffTaskSettlementReport(a, b)` in `src/settlementSummary.ts` — the single-task mirror of escrow's `diffSettlementReports` (backlog #1292), returning `{ <field>Changed: { from, to } }` per moved field and `{}` when nothing moved (new type `TaskSettlementReportDiff` exported). Fields compared: `state`, `quoted` / `paid` / `remaining` (integer minor units, exact comparison), `payoutRef`, `mismatch` (compared by its three carried figures `quoted` / `paid` / `delta`, so a delta that moved by a cent reports while a mismatch rebuilt with identical figures does not), and `complete`; a field present on one side only is a move. Reports of different tasks throw `task settlement report diff failed: cannot diff reports of different tasks ("A" vs "B")` — the same fail-fast identity rule escrow's diff uses for `escrowId`. Both inputs are shape-checked first via the existing `assertTaskSettlementReportShape` (`invalid task settlement report diff: …`), so a non-report can never diff as "no change" or as a phantom move. Consistency is deliberately not checked (escrow #1292口径): a shape-valid report whose `remaining` disagrees with `quoted - paid` still diffs — the arithmetic stays the builders' / parsers' job. Pure, and every object the diff carries is a detached copy (carried `mismatch` objects are spread). `test/diffTaskSettlementReport.test.ts` (17 cases) pins the empty diff, each field moving on its own, `payoutRef` change / appearance / disappearance, `mismatch` appearance / disappearance / per-figure moves, `complete` flipping, the installment before/after story (paid 7000 -> 10000, remaining 3000 -> 0), quoted-appearing and lifecycle multi-field moves built from real tasks, the cross-task throw naming both ids, non-report and mistyped-field throws, the no-consistency-check contract, and purity plus detached copies. Mutation check: dropping the `delta` comparison from `sameMismatch` in an isolated copy turns exactly 1 of the 17 new tests red (the per-figure mismatch move; scratch deleted). Test counts 2638 -> 2655; README settlement section gains the diff paragraph; no bench change.

- Single-task settlement report JSON render/parse (2026-12-10, backlog #1649): `renderTaskSettlementReportJson(report)` / `parseTaskSettlementReportJson(text)` in `src/settlementSummary.ts` — the single-report mirror of the batch NDJSON (`taskSettlementReportsToNdjson` / `taskSettlementReportsFromNdjson`, backlog #1638) and of escrow's `renderReportJson` / `parseSettlementReportJson`. Rendering passes the existing report shape check plus the settlement-arithmetic recomputation first, then emits canonical JSON (keys sorted recursively via `canonicalJsonForTaskSettlementReports`, after a `JSON.parse(JSON.stringify(...))` pass drops explicit `undefined` optional fields the way `JSON.stringify` drops them — the canonicalizer itself throws on `undefined`, so the normalization is what makes a caller-built report with `quoted: undefined` render identically to the builder's); parsing runs `JSON.parse` then the same shape check plus arithmetic recomputation, and every failure throws `cannot parse task settlement report JSON: …` (render failures `cannot render task settlement report JSON: …`). The arithmetic is the #1638 rule: `remaining` is present exactly when both amounts are and must equal `quoted - paid`; a `mismatch` requires a `PAID` task with both amounts recorded and differing, its `delta` must equal `(paid - quoted) / 100`, and its `quoted` / `paid` must convert back to the report's minor-unit figures through the same `toMinorUnits` rule (so a legacy sub-cent pair still passes, while a tampered cent does not). The check is structural plus arithmetic recomputation, not a re-verification of the audit chain — a hand-built report whose figures happen to add up still imports. Keyed (HMAC) envelopes are deliberately out of scope — a later item adds them, in the same order escrow went (plain first, keyed second, backlog #1634 → #1646). `test/taskSettlementReportJson.test.ts` (20 cases) pins the exact / underpaid / overpaid / quoteless / unsettled / installment / legacy-sub-cent round-trips and byte stability, canonical key order and reordered-input import, tampered `remaining` / `mismatch.delta`, dropped and spurious `mismatch`, bad JSON, non-object and empty input, non-string input, unknown fields on import and export, string amounts, a missing `complete`, independent parse copies, export-time rejection, and the explicit-`undefined` render. Mutation check: changing the remaining recompute from `quoted - paid` to `quoted + paid` in an isolated copy turns 10 of the 20 new tests red (scratch deleted). Test counts 2618 -> 2638; README settlement section gains the JSON paragraph; no bench change.

- PARTIAL_PAYOUT dispatch throughput baselines (2026-12-10, backlog #1648): `bench/bench.ts` gains two rows — `dispatch PARTIAL_PAYOUT` single installment (one PARTIAL_PAYOUT of 30 on a fresh task driven to PAYOUT_PENDING with a quote of 100, 10,000 minor units, prebuilt outside the timed region) and the full sequence (two installments of 30 plus the closing PAYOUT_COMPLETE of 40 with payoutRef "bench-close-001"), measured at ~50,365 ops/sec (19.85 µs/op) for one installment per op and ~14,117 ops/sec (70.84 µs/op) for the three-dispatch sequence per op. Every timed iteration self-checks the return, the state (PAYOUT_PENDING after the installment, PAID after the close), the history lengths (8 / 10), the appended/closing entry's pinned fields, and the shrinking balances (7000 -> 4000 -> 0 via `remainingOwed()`); a module-load probe pins the pre-installment shape (PAYOUT_PENDING, 7 entries, `remainingOwed()` undefined) and runs the full sequence once. The sequence row is slower than the single row, the expected shape: it pays three dispatches plus three balance reads per op against the single row's one dispatch plus one read. Mutation check: changing the single row's expected `remaining` from 7000 to 7001 in an isolated copy makes the bench exit 1 with `benchmark self-check failed: dispatch PARTIAL_PAYOUT single` (scratch deleted). Test counts unchanged (2618); README Benchmarks gains the two measured rows (147 -> 149 paths, 82 groups); no `src/` change.

- Settlement reports NDJSON throughput baselines (2026-12-09, backlog #1645): `bench/bench.ts` gains two rows — `taskSettlementReportsToNdjson` and `taskSettlementReportsFromNdjson` over the same fixed mixed batch of five results (exactly-settled PAID, underpaid PAID, quoteless PAID, quoted-but-unpaid APPROVED, and one failure entry, isomorphic to the mixed batch the NDJSON tests round-trip in backlog #1638), measured at ~46,996 ops/sec (21.28 µs/op) for one whole-batch export per op and ~36,744 ops/sec (27.22 µs/op) for one whole-batch import per op. Every timed iteration self-checks the export byte-identical to the pinned NDJSON text, and the import for all five results against the hand-computed expectations (all eight report fields per success entry via the shared report checker, the failure entry's taskId and error text verbatim); a module-load pre-check pins the import plus the export → import → export byte-stability once. The import row is slower than the export row, the expected shape: the import pays per-line JSON parsing plus the shape check and the settlement-arithmetic recomputation the export's canonicalization does not. Mutation check: changing the underpaid entry's expected `remaining` from 1000 to 1001 in an isolated copy makes the bench exit 1 with `benchmark fixture failed: taskSettlementReports NDJSON batch differs from the hand-computed expectations` (scratch deleted). Test counts unchanged (2618); README Benchmarks gains the two measured rows (145 -> 147 paths, 82 groups); no `src/` change.

- Single-task settlement report throughput baseline (2026-12-09, backlog #1641): `bench/bench.ts` gains one row — `buildTaskSettlementReport` over a fixed set of four tasks (exactly-settled PAID, underpaid PAID, quoted-but-unpaid APPROVED, overpaid PAID), measured at ~16,739 ops/sec (59.74 µs/op) for one report per op, rotating through the four shapes so every shape is timed across iterations. Every timed iteration self-checks all eight report fields (`taskId`, `state`, `quoted`, `paid`, `remaining`, `payoutRef`, `mismatch`, `complete`) against the hand-computed expectations, and a module-load pre-check pins all four reports plus the fixture shapes (states, history lengths 8/8/6/8) once. The underpaid and overpaid tasks pin both mismatch directions (`delta` -20 / +20 in major units); the APPROVED task pins the quoted-only shape (no `paid`, no `remaining`, no `mismatch`, `complete: false`). Mutation check: changing the underpaid task's expected `remaining` from 2000 to 2001 in an isolated copy makes the bench exit 1 with `benchmark fixture failed: buildTaskSettlementReport reports differ from the hand-computed expectations` (scratch deleted). Test counts unchanged (2618); README Benchmarks gains the one measured row (144 -> 145 paths, 82 groups); no `src/` change. Also fixed in passing: the `allowedEvents` bench fixture still expected `PAYOUT_PENDING -> [PAYOUT_COMPLETE, EXPIRE]` from before backlog #1635 added the `PARTIAL_PAYOUT` self-loop, so `npm run bench` failed at module load on the clean HEAD — the fixture now expects `[PAYOUT_COMPLETE, PARTIAL_PAYOUT, EXPIRE]`, matching the transition table the test suite already pins (verified: the same failure reproduces on the unmodified HEAD).

- Single-task settlement reports NDJSON export/import (2026-12-09, backlog #1638): `taskSettlementReportsToNdjson(results)` / `taskSettlementReportsFromNdjson(text)` in `src/settlementSummary.ts` — the dataquest-side mirror of escrow's `settlementReportsToNdjson` / `settlementReportsFromNdjson` (backlog #1623). Each result is `{ taskId, report }` or `{ taskId, error }` (new type `TaskSettlementReportResult` exported); each line is canonical JSON (keys sorted recursively), so export → import → export is byte-identical whatever key order the caller's objects carried, and an empty batch exports to the empty string. Both directions validate: the envelope (exactly `taskId` plus one of `report` / `error`, non-empty `taskId` under the constructor cap, non-empty `error`), the report shape (only the eight `TaskSettlementReport` fields, `taskId` / `state` / `complete` required, `quoted` / `paid` / `remaining` safe integers in minor units, `payoutRef` under the dispatch cap, `mismatch` exactly `{ quoted, paid, delta }`), and the settlement arithmetic itself — `remaining` is present exactly when both amounts are and must equal `quoted - paid`; a `mismatch` requires a `PAID` task with both amounts recorded and differing, its `delta` must equal `(paid - quoted) / 100`, and its `quoted` / `paid` must convert back to the report's minor-unit figures through the same `toMinorUnits` rule (so a legacy sub-cent pair — verbatim `mismatch.paid: 100.004` against minor-unit `paid: 10000` — still passes, while a tampered cent does not). Import skips blank lines, accepts CRLF, attributes every failure to its 1-based physical line number (`invalid ndjson: line 7: …`), rejects a repeated `taskId`, and throws on an empty document; a second parse yields independent copies. The check is structural plus arithmetic recomputation, not a re-verification of the audit chain — a hand-built report whose figures happen to add up still imports, and the envelope `taskId` is not cross-checked against the report's own `taskId` (the same boundary escrow's NDJSON keeps). `test/taskSettlementReportsNdjson.test.ts` (24 cases) pins the mixed-batch round-trip and byte stability, canonical key order and reordered-line import, bad-line line numbers, CRLF/blank lines, empty/non-string input, tampered `paid` / `remaining` / `mismatch.delta`, dropped and spurious `mismatch`, the legacy sub-cent round-trip, the installment settlement round-trip, `remaining` without both amounts, string amounts, unknown fields on import and export, bad state and empty error, export-time rejection, duplicate `taskId`, verbatim failure text, and independent parse copies. Mutation check: changing the remaining recompute from `quoted - paid` to `quoted + paid` in an isolated copy turns 17 of the 24 new tests red (scratch deleted). Test counts 2594 -> 2618; README settlement section gains the NDJSON paragraph; no bench change. No batch builder is added — callers drive `buildTaskSettlementReport` per task and group the results.

- Installment payouts via `PARTIAL_PAYOUT` (2026-12-09, backlog #1635): a quote that settles in tranches is recorded installment by installment — `dispatch("PARTIAL_PAYOUT", { payoutAmount, payoutRef? })` from `PAYOUT_PENDING` stays in `PAYOUT_PENDING`, and only the closing `PAYOUT_COMPLETE` moves the task to `PAID` (it may itself carry 0 when the installments already covered the quote). The amount is mandatory on this event and must be greater than 0 (a missing or zero installment throws before anything is appended, and before the idempotency key is consumed); the usual shape rules apply (finite, at most 2 decimal places). Every installment keeps its own `payoutRef` in the audit history, so each tranche stays traceable to its transfer. The settlement readers sum every installment plus the final payment as the cumulative settled amount, in integer minor units: `remainingOwed()` reports the shrinking balance while the task is still pending, `totalPaidOut()` and `payoutMismatch()` read the cumulative total once the task is `PAID`, `isSettlementComplete(task, { exact: true })` compares the cumulative total against the quote, and `buildTaskSettlementReport()` / `summarizeTaskSettlements()` read the same sum. Overpayment by installments is reported, not blocked, by default — the same "negative remaining means overpaid" rule as a single overpaid completion — but the opt-in gates compare cumulatively when enabled: with `requireExactPayout: true` an installment that would take the cumulative total past the quote is refused (the exact settlement would become unreachable) and the closing payment must bring the cumulative total to exactly the quote; with `maxPayoutAmount` set, splitting a payment across installments cannot smuggle it past the cap. The transition table gains the `PAYOUT_PENDING --PARTIAL_PAYOUT--> PAYOUT_PENDING` edge (23 → 24 edges; `transitionTable` / `stateDiagram` / README payout section / bench pinned counts synced). `test/partialPayout.test.ts` (20 cases) pins the self-loop, two- and three-installment settlements, the still-incomplete state after installments, the no-installment regression, the mandatory/positive/2-decimal rejections, the wrong-state rejection, per-installment `payoutRef` retention, the cumulative `payoutMismatch` / `totalPaidOut` / `remainingOwed` / exact-complete readings, the default overpayment reporting, the cumulative `requireExactPayout` and `maxPayoutAmount` gates with their exact legacy errors preserved without installments, the snapshot/history round-trips, the quoteless installment report, expiry after installments, and the cumulative batch summary. Mutation check: dropping the installment sum from the cumulative reader in an isolated copy turns 10 of the 20 new tests red (scratch deleted). Test counts 2574 -> 2594; README test-count mentions aligned to the real 2594; no new bench row. Also fixed in passing: the README terminal-states list now includes `SPLIT_SETTLED`, which `isTerminal()` already reported.

- Single-task settlement report (2026-12-08, backlog #1629): `buildTaskSettlementReport(task)` returns `{ taskId, state, quoted?, paid?, remaining?, payoutRef?, mismatch?, complete }` — the single-task counterpart to the batch `summarizeTaskSettlements()`. The composite answers are the three settlement readers' own: `quoted` / `paid` / `remaining` are `remainingOwed()`'s triple whenever both amounts were recorded, `mismatch` is `payoutMismatch()`'s return verbatim, and `complete` is `isSettlementComplete()`'s default presence-only verdict (an under- or overpayment is still "complete"; the `{ exact: true }` variant is deliberately not folded in). Presence is per field: a quoteless `PAID` task reports `paid` and `payoutRef` but no `quoted`, no `remaining`, and no `mismatch`; an unsettled quoted task reports `quoted` but no `paid`, no `remaining`, no `payoutRef`, and no `mismatch`; a `payoutRef` on `REQUEST_PAYOUT` alone never appears. Amounts are integer minor units; a legacy amount whose minor-unit conversion overflows throws fail-fast, the same converter contract the three helpers rely on. Pure and detached: a fresh object on every call, and a non-task input throws `invalid buildTaskSettlementReport: task must be a TaskLifecycle`. New type `TaskSettlementReport` exported. `test/buildTaskSettlementReport.test.ts` (15 cases) pins the exact-settlement report, under/overpayment, the exact-variant exclusion, quoteless-paid, unsettled-quoted, non-PAID, request-only ref, missing ref/amount, zero-value settlement, a legacy sub-cent pair, the defensive stand-in, purity/detachment, and the non-task guard. (2574 tests total.)

- Keyed task settlements summary JSON (2026-12-08, backlog #1622): `renderTaskSettlementsJson(summary, { auditSecret })` / `parseTaskSettlementsJson(text, { auditSecret })` gain a keyed mode — the summary is wrapped in an HMAC-SHA256 envelope `{ v: 1, summary, mac }` (same shape and canonical form as the sibling signed-snapshot envelopes and escrow's keyed `buildSettlementReport`), the MAC covers the canonical JSON of the summary (keys sorted, so a reordered document still verifies), is compared in constant time, and the secret (non-empty string or `Buffer`, a configuration error when empty or mistyped) never enters the text. Parse checks the envelope first (exactly the three fields, `v` exactly `1`, `mac` a 64-character lowercase hex string), then the MAC, then the shape — so a correctly-signed but malformed summary still reports a shape error. The two forms never accept each other: a keyed document without the secret fails the shape check, and a plain document with the secret fails the envelope check. The MAC authenticates the document; it does not re-verify the audit histories the summary claims to summarize. New type `KeyedTaskSettlementsSummaryJson` exported. `test/settlementSummaryKeyed.test.ts` (18 cases) pins the round-trip and byte-identical re-render, the envelope shape and MAC format, deterministic rendering, secret secrecy, wrong/missing-secret rejection, both forms never accepting each other, summary/MAC/version/unknown-field (including a smuggled secret) tamper rejection, string/Buffer secret interchangeability, canonical MAC over a reordered document, valid-MAC-but-malformed-summary shape error, the unkeyed regression, empty/mistyped-secret configuration errors, and fresh-object parses. Mutation check: disabling the MAC comparison in an isolated copy turns 3 of the 18 new tests red (scratch deleted). Test counts 2541 -> 2559; README settlement-summary, Reproducibility, and SECURITY.md gain the keyed note; no bench change.

- Payout webhook Ed25519 `expectedKeyId` binding (2026-12-08, backlog #1618): `VerifyPayoutWebhookOptions` gains an optional `expectedKeyId?: string` that pins the one signing key a receiver accepts on the Ed25519 path — after the signature matches, the webhook's `keyId` (the `X-Key-Id` header value, passed as `opts.keyId`) must equal it, or verification returns `false`; a missing `keyId` fails closed the same way, so a sender holding two registered keys cannot have either one accepted (key confusion: without the pin the resolver happily returns the other registered key and the signature still verifies). With the `publicKey` single-key shape the caller passes the observed header value as `keyId` alongside the pin (previously a `keyId` without a resolver threw a configuration error); with `keyResolver` the id is already there. The HMAC path has no key id to bind and is unaffected. `verifyPayoutWebhookStrict` passes the option through unchanged. `test/verifyPayoutWebhookExpectedKeyId.test.ts` (8 cases) pins the matching-key pass, the cross-key rejection with and without the pin, the publicKey-shape match/reject and missing-keyId fail-closed, the HMAC-path regression, the Strict variant on both shapes, the dual-credential leg split, and the configuration errors (empty/non-string `expectedKeyId` throws; `keyId` with `publicKey` but no `expectedKeyId` still throws). Mutation check: pointing the matching-key expectation at a wrong keyId in an isolated copy turns 1 of the 8 new tests red (scratch deleted). Test counts 2533 -> 2541; README webhook section and SECURITY.md gain the binding note; no bench change.

- Keyed NDJSON round-trip throughput baseline (2026-12-08, backlog #1607): `bench/bench.ts` gains one row — `historyToNdjson` -> `historyFromNdjson` under the pinned audit secret over the same fixed 8-entry keyed history as the `verifyHistoryChain auditSecret` row, measured at ~1,042 ops/sec (959.30 µs/op) for one keyed export plus one keyed import per op. Every timed iteration self-checks the export byte-identical to the fixture text, the import to exactly 8 entries ending at PAID, the re-export of the imported entries byte-identical to the fixture text, and the imported entries' keyed chain verified under the pinned secret; outside the timed loop a module-load pre-check pins the same fixture shape once, plus wrong-secret, unkeyed, and tampered-line imports pinned to throw and the secret never appearing in the NDJSON text. The unkeyed export/import rows measured ~9,137 / ~4,256 ops/sec on the same run: the keyed round-trip row pays one keyed export, one keyed import, one keyed re-export, and one keyed chain verification per op, so the gap is the HMAC link recomputation on both sides of the text, not the transport. Mutation check: pointing the timed final-state expectation at a wrong state in an isolated copy makes the bench exit 1 with `benchmark self-check failed: historyFromNdjson keyed (auditSecret)` (scratch deleted). Test counts unchanged (2533); README Benchmarks gains the one measured row (143 -> 144 paths, 82 groups); no `src/` change.

- Payout webhook Ed25519 delivery throughput baseline (2026-12-07, backlog #1604): `bench/bench.ts` gains one row — `deliverPayoutWebhook` with the `signingKey` over the same fixed Ed25519-signed payout webhook as the #1584 build row (key pair derived once at module load from the pinned 32-byte seed, keyId `bench-ed25519-key-001`), delivered to the same fixed endpoint as the HMAC single-target row through an injected fake `fetchImpl` that answers 200 immediately, measured at ~4,287 ops/sec (233.24 µs/op) for one signed POST per op. Every timed iteration self-checks the result is `{ ok: true, attempts: 1, status: 200 }`, exactly one captured call went to the pinned URL, its body is the pinned Ed25519 webhook body, its `X-Hub-Signature-256` is the `ed25519=<base64>` signature the build row produces and verifies over the captured body under the pinned public key, and its `X-Key-Id` header is the pinned keyId; the per-iteration verification is part of the measured op, so the figure is a delivery-plus-verify cost, not a bare POST. Outside the timed loop a module-load pre-check pins the same fixture shape once. The HMAC single-target row measured ~34,192 ops/sec on the same run: the Ed25519 delivery row pays one Ed25519 verification per op on top of the POST, so the gap to the HMAC row is the verification, not the transport. The build row measured ~3,589 ops/sec on the same run — one signing plus one stringify plus one verification per op — so the delivery row sits above it because the fixture webhook is signed once at module load and each iteration pays only the verification. Mutation check: pointing the timed keyId expectation at a wrong keyId in an isolated copy makes the bench exit 1 with `benchmark self-check failed: deliverPayoutWebhook Ed25519` (scratch deleted). Test counts unchanged (2533); README Benchmarks gains the one measured row (142 -> 143 paths, 82 groups); no `src/` change.

- Arbitrated split settlement arithmetic throughput baseline (2026-12-05, backlog #1594): `bench/bench.ts` gains one row — `settleArbitrationSplitCents` over the #1541 golden 70/30 split (gross 10630 cents, worker 7441, refund 3189, balanced), mirroring escrow-state-machine-ts' `settleArbitrationSplitCents` row (which carries the platform-fee leg this repo has no fee concept for), measured at ~1,377,512 ops/sec (0.73 µs/op) for one pure division per op. Every timed iteration self-checks the result against its hand-written expectations (gross, worker, refund, balanced) plus the conservation identity (worker + refund === gross); outside the timed loop the 100/0, 0/100, and zero-gross boundary divisions are pinned to their hand-written expectations and the over-gross split to its exact `invalid settleArbitrationSplitCents: workerCents must not exceed grossCents, got workerCents 10631 and grossCents 10630` error. The pure arithmetic counterpart of the dispatchArbitration split row (~7,274 ops/sec, which pays the quorum gate plus one hash-chained audit append): the gap is the ruling machinery, so the figure is the settlement-math cost, not a like-for-like comparison. Mutation check: changing the pinned golden refund from 3189 to 3188 cents in an isolated copy makes the bench exit 1 with `benchmark self-check failed: settleArbitrationSplitCents` (scratch deleted). Test counts unchanged (2533); README Benchmarks gains the one measured row (141 -> 142 paths, 82 groups); no `src/` change.

- Plain quorum `approve()` accepts an optional evidence reference (2026-12-05, backlog #1593): `Quorum.approve(signerId, evidence?)` records a caller-asserted evidence reference (a vote-record link, governance proposal id, or attestation reference) verbatim on the approval-log entry and in snapshots, aligning with escrow-state-machine-ts's `approve()` since its backlog #831 — until now only `approveSigned()` accepted one. Semantics mirror the escrow twin exactly: evidence must be a non-empty string of at most 32,768 characters (rejected outright, never truncated, before anything is recorded, via the shared `assertValidEvidence` guard); re-approving while the approval still counts is a no-op and does not replace the evidence on the original entry (revoke, then approve again, to change it); after expiry a re-approval appends a fresh entry carrying the new evidence; an unknown signer is still reported before evidence validation; counting is unaffected by whether evidence is present and a plain entry never carries `verified: true`; a later `approveSigned()` upgrade keeps the plain evidence (same timestamp, same evidence, now verified). Evidence survives the JSON snapshot round-trip and `restoreQuorum` (the snapshot validator already accepted the field). `test/quorumPlainApproveEvidence.test.ts` (9 cases) pins the recording, the no-replace idempotence, the post-expiry fresh entry, the three invalid-evidence rejections plus the at-cap acceptance, the unknown-signer ordering, the counting neutrality, and the signed-upgrade preservation. Mutation check: dropping the evidence spread from plain `approve()` in an isolated copy turns 6 of the 9 new tests red (scratch deleted). Test counts 2524 -> 2533; README quorum Rules gain the evidence sentence and both test-count mentions align to the real 2533; no bench change.

- Arbitration verified-gate throughput baseline (2026-12-05, backlog #1592): `bench/bench.ts` gains one row — `dispatchArbitration` with outcome `"approve"` and `{ requireVerifiedApprovals: true }` over the same fixed DISPUTED task (BENCH-ARB-001) as the plain arbitration rows but a mixed 7-signer quorum (mod-1..mod-5 voting with pre-signed Ed25519 votes, mod-6 / mod-7 with plain `approve()` claims, so the plain count reads 7/5 while the verified count reads exactly 5/5), mirroring escrow-state-machine-ts #1540, measured at ~1,093 ops/sec (914.64 µs/op) for one ruling per op. Every timed iteration self-checks the mixed quorum's plain 7/5 and verified 5/5 counts and the verified signer order before the dispatch, then the `APPROVED` verdict, the exactly-one-entry history growth, and the ruling entry's event / from / to / timestamp / actor / evidence; outside the timed loop a verified-short twin (four verified votes, plain still 6/5) is pinned to the exact `arbitration requires quorum: 4/5 verified approvals` error with the task untouched, and the same twin is pinned to pass the plain gate — proving the refusal came from the verified gate, not the plain count. The rebuild cost (a fresh task and mixed quorum per iteration) is inside the timed region, so the figure is a conservative lower bound on the gate-plus-ruling cost. The plain approve row (~7,623 ops/sec, which pays no signature verification) and the signed-formation row (~1,322 ops/sec, which pays five Ed25519 verifications): the new row sits next to the formation row because each iteration pays the same five verifications plus the ruling, so the figure is the verified-arbitration cost, not a like-for-like comparison with the plain row. Mutation check: expecting a verified count of 4 after the fifth vote in an isolated copy makes the bench exit 1 with `benchmark self-check failed: dispatchArbitration requireVerifiedApprovals mixed quorum counts (fixture)` (scratch deleted). Test counts unchanged (2524); README Benchmarks gains the one measured row (140 -> 141 paths, 82 groups); no `src/` change.

- Quorum plain approve-to-threshold throughput baseline (2026-12-05, backlog #1591): `bench/bench.ts` gains one row — plain `approve()` forming a 5-of-5 quorum on a fresh quorum, one vote per second on a stepped fixed clock, mirroring escrow-state-machine-ts' `quorum approve to threshold (5 of 9)` row, measured at ~29,863 ops/sec (33.49 µs/op) for one full threshold formation per op. Every timed iteration self-checks `approvalCount()` / `hasQuorum()` / `approvals()` order and the audit log's stepped timestamps (BASE + 0..4s, exactly the plain snapshot fixture's pinned timestamps) at every stage against hand-pinned expectations — count 1..5, no quorum until the fifth vote, no entry carrying a `verified` flag since plain claims are unverified by construction — and a module-load pre-check runs one full formation before any number is reported. The rebuild cost (a fresh quorum per iteration) is inside the timed region, so the figure is a conservative lower bound on the formation-only cost. The unsigned counterpart of the signed formation row (~1,322 ops/sec, which pays five Ed25519 verifications on top of the same collection): the gap is the signature verification the plain path skips, so the figure is the vote-collection cost of plain claims, not a like-for-like comparison. Mutation check: expecting `hasQuorum()` true after the fourth vote (threshold expectation 5 -> 4) in an isolated copy makes the bench exit 1 with `benchmark self-check failed: quorum plain approve to threshold (fixture, after vote 4)` (scratch deleted). Test counts unchanged (2524); README Benchmarks gains the one measured row (139 -> 140 paths, 82 groups); no `src/` change.

- Quorum approval-expiry throughput baseline (2026-12-05, backlog #1590): `bench/bench.ts` gains one row — `maxApprovalAgeMs` expiry over a fresh 5-of-5 quorum on an advancing injected clock with a 60-second window (five plain `approve()` claims staggered at BASE, BASE + 30s and BASE + 60s), mirroring escrow-state-machine-ts #461, measured at ~10,132 ops/sec (98.69 µs/op) for one full expiry cycle per op. Every timed iteration self-checks the counted approvals / `hasQuorum()` / `approvals()` order at every stage against hand-pinned expectations: all five counted with mod-1 exactly at the inclusive window boundary, mod-1 then mod-2 expiring one at a time as the clock crosses each window (+1 ms past the boundary), the audit log pinned at its full 5 entries throughout, and the two expired signers re-approving to restore the quorum with the log grown to 7 and the re-approved signers returning last in `approvals()` order; outside the timed loop a fully-expired quorum is pinned to keep its complete 5-entry audit log and a re-approval restores exactly that signer's count with a fresh entry at the pinned timestamp. The rebuild cost (a fresh quorum per iteration) is inside the timed region, so the figure is a conservative lower bound on the cycle-only cost. Mutation check: changing the inclusive boundary comparison in `src/quorum.ts` from `<=` to `<` in an isolated copy makes the bench exit 1 with `benchmark self-check failed: quorum maxApprovalAgeMs expiry (all counted, mod-1 at boundary)` (scratch deleted). Test counts unchanged (2524); README Benchmarks gains the one measured row (138 -> 139 paths, 82 groups); no `src/` change.

- Quorum revoke-cycle throughput baseline (2026-12-05, backlog #1589): `bench/bench.ts` gains one row — `revoke()` over a fresh 5-of-5 quorum on a fixed injected clock (five plain `approve()` claims to the threshold, one revoke of mod-3 dropping to 4/5 below the threshold, one re-approval of mod-3 back to 5/5), mirroring escrow-state-machine-ts #413, measured at ~99,663 ops/sec (10.03 µs/op) for one full change-of-vote cycle per op. Every timed iteration self-checks `approvalCount()` / `hasQuorum()` / `approvals()` order at every stage against hand-pinned expectations, with the re-approved signer returning last in `approvals()` order; outside the timed loop the unknown-signer and not-approved revoke rejections are pinned to their exact messages (`unknown quorum signer: "mallory"`, `cannot revoke: signer "mod-2" has not approved`) with the quorum's counted approvals unchanged. The rebuild cost (a fresh quorum per iteration) is inside the timed region, so the figure is a conservative lower bound on the cycle-only cost. Mutation check: expecting 5 approvals after the revoke in an isolated copy makes the bench exit 1 with `benchmark self-check failed: quorum revoke cycle (after revoke)` (scratch deleted). Test counts unchanged (2524); README Benchmarks gains the one measured row (137 -> 138 paths, 82 groups); no `src/` change.

- Quorum plain snapshot export throughput baseline (2026-12-05, backlog #1588): `bench/bench.ts` gains one row — `snapshot()` over the fixed 5-of-5 plain quorum (five plain `approve()` claims one second apart on a stepped fixed clock), mirroring escrow-state-machine-ts #449, measured at ~155,419 ops/sec (6.43 µs/op) for one pure export per op. Every timed iteration self-checks the export's envelope key order (`v, threshold, signers, approvals`), threshold, signer order, and the 5 approval timestamps against hand-pinned expectations (and no entry carrying a `verified` flag, since plain claims are unverified by construction); outside the timed loop the live quorum's export is pinned byte-identical to the restore fixture's source snapshot, and the JSON round-tripped export re-imports to the same snapshot. The export side of the `restoreQuorum` row (~25,054 ops/sec, which pays shape validation plus the rebuild): the gap is the restore's validation and rebuild work, so the figure is the persistence-write cost of plain snapshots, not a like-for-like comparison. Mutation check: moving the pinned third-approval timestamp by one second in an isolated copy makes the bench exit 1 with `benchmark self-check failed: Quorum restoreQuorum fixture restore` (the restore fixture shares the same hand-written expectations and fires first; scratch deleted). A final-state re-run of the full bench after the README/CHANGELOG sync measured the same row at ~101,779 ops/sec (9.83 µs/op) — same order of magnitude as the table figure, shared-host variance. Test counts unchanged (2524); README Benchmarks gains the one measured row (136 -> 137 paths, 82 groups); no `src/` change.

- Quorum approval-statement construction throughput baseline (2026-12-05, backlog #1587): `bench/bench.ts` gains one row — `approvalStatement` over the fixed 5-of-5 quorum with the fixed `task-042-approve` statement context, mirroring escrow-state-machine-ts #1166, measured at ~142,603 ops/sec (7.01 µs/op) for one op constructing all five signers' canonical statements. Every timed iteration self-checks each statement byte for byte against hand-pinned expectations (context scope and signer binding included), determinism, per-signer distinctness, and that a context-less statement differs; outside the timed loop a one-word context tamper is pinned to its own hand-pinned bytes and the shape guards (empty id, `:` in the id or the context, an empty context, and an overlong id) are pinned to the documented `invalid approval statement: …` error. Mutation check: changing one byte of a pinned expectation in an isolated copy makes the bench exit 1 with `benchmark self-check failed (fixture build): approvalStatement(mod-3)` (scratch deleted; re-run by the submitting round on 2026-12-05 — an interim uncommitted re-run had measured ~111,677 ops/sec and an earlier one ~142,224 ops/sec, same order of magnitude, shared-host variance). Test counts unchanged (2524); README Benchmarks gains the one measured row (135 -> 136 paths, 82 groups); no `src/` change.

- Quorum remaining-approvals read throughput baseline (2026-12-04, backlog #1586): `bench/bench.ts` gains one row — `remainingApprovals()` over the fixed 2-of-3 quorum with one counted approval (mod-1 approved at the fixed injected clock, mod-2 and mod-3 not yet), mirroring escrow-state-machine-ts #1226, measured at ~5,142,137 ops/sec (0.19 µs/op) for one pure read per op. Every timed iteration self-checks the read returns exactly 1; outside the timed loop the fixture pins the 1 counted approval, no quorum, the single approval-log entry at the pinned timestamp, the two-read purity (the approval log byte-identical before and after), and the threshold / revoke / fresh-quorum probes (reaching the threshold reads 0 and stays 0 past it, revoking one vote raises it to 1, re-approving lowers it back, a fresh quorum reads the full threshold 2). Mutation check: changing the pinned expectation from 1 to 0 in an isolated copy makes the bench exit 1 with `benchmark fixture failed: quorum remainingApprovals` (scratch deleted). Test counts unchanged (2524); README Benchmarks gains the one measured row (134 -> 135 paths, 82 groups); no `src/` change.

- Quorum plain snapshot restore throughput baseline (2026-12-04, backlog #1585): `bench/bench.ts` gains one row — `restoreQuorum` over the fixed 5-vote plain snapshot (five plain `approve()` claims one second apart on a stepped fixed clock, JSON round-tripped), mirroring escrow-state-machine-ts #270 (whose 9-signer / threshold-5 quorum carries 7 approvals), measured at ~25,054 ops/sec (39.91 µs/op) for one restore per op. Every timed iteration self-checks the restored threshold, `hasQuorum()`, approval count 5, approvals in vote order, and the 5-entry audit log with its hand-pinned timestamps (and no entry carrying a `verified` flag, since plain claims are unverified by construction); outside the timed loop the restored quorum re-exports byte-identical to the source snapshot. The unsigned counterpart of the signed-envelope restore row (~17,473 ops/sec): the gap is the MAC verification the plain path skips, so the figure is the restart cost of plain persistence, not a like-for-like comparison. Mutation check: moving the pinned fifth-approval timestamp by one second in an isolated copy makes the bench exit 1 with `benchmark self-check failed: Quorum restoreQuorum fixture restore` (scratch deleted). Test counts unchanged (2524); README Benchmarks gains the one measured row (133 -> 134 paths, 82 groups); no `src/` change.

- Payout webhook Ed25519 signing throughput baseline (2026-12-04, backlog #1584): `bench/bench.ts` gains one row — `buildPayoutWebhook` with the `signingKey` over the same fixed paid task / timestamp / eventId as the #1572 verify row (key pair derived once at module load from the pinned 32-byte seed, keyId `bench-ed25519-key-001`), measured at ~4,139 ops/sec (241.59 µs/op) for one signing per op. One timed pass is one signing plus one JSON stringify plus one `verifyPayoutWebhook` under the public key (the signature is checked byte-identical to the fixture's, with the `ed25519=` prefix and the pinned keyId, on every iteration), so the figure is a build-plus-verify cost, not a pure signing cost. Outside the timed loop a webhook signed with the wrong private key is pinned to fail verification under the pinned public key, and the tampered-body rejection is the same fixture pin the verify row uses. Mutation check: pointing the timed keyId expectation at a wrong keyId in an isolated copy makes the bench exit 1 with `benchmark self-check failed: buildPayoutWebhook Ed25519` (scratch deleted). Test counts unchanged (2524); README Benchmarks gains the one measured row (132 -> 133 paths, 82 groups); no `src/` change.

- ARBITRATE_SPLIT demo walkthrough (2026-12-04, backlog #1583): `src/demo.ts` gains a closing arbitrated-split segment — DEMO-118 is quoted 106.30 and driven to DISPUTED under fixed timestamps, then split 70/30 by a 5-of-5 moderator quorum: `dispatchArbitration(task, quorum, "split", { split: { workerCents: 7441, refundCents: 3189 }, actor: "moderator", at, evidence: "review-notes#118" })` lands the ruling in the terminal `SPLIT_SETTLED` state with the division recorded verbatim on the audit entry; `settleArbitrationSplitCents({ grossCents: 10630, workerCents: 7441 })` recomputes the same division from the quote alone (no fee leg: the worker is paid in full, the remainder refunded in full), and `verifyHistoryChain` confirms the split entry is covered by the audit hash chain. `DemoResult` gains `arbitrationSplitTask` / `arbitrationSplitSettlement`; `test/demo.test.ts` gains two tests (structured + two-run byte-identical segment) with an independent re-derivation of the ruling through a fresh quorum and a one-cent tamper that breaks the chain, and the golden output grows by 6 lines (1196 -> 1202). The signed-quorum segment's "closes the demo" assertions move to the new closing segment. Mutation check: raising the expected worker share by one cent in an isolated copy turns the new structured test red (scratch deleted). (2524 tests total.)

- Arbitration split dispatch throughput baseline (2026-12-04, backlog #1582): `bench/bench.ts` gains one row — `dispatchArbitration` with outcome `"split"` over the same fixed DISPUTED task (BENCH-ARB-001) and fixed 5-of-5 plain quorum as the approve/reject rows, measured at ~7,274 ops/sec (137.47 µs/op) for one ruling per op. The split carries the 70/30 division of the bench quote (quotedAmount 125 -> 12500 cents: worker 8750, refund 3750) — the same 70/30 ratio as the #1541 golden split (7441/3189), which sums to that test's 106.30 quote and so cannot apply to this fixture's 125 quote; a split must sum exactly to the fixture's own quote. Every timed iteration self-checks the `SPLIT_SETTLED` verdict, the exactly-one-entry history growth, and the ruling entry's event / from / to / timestamp / actor / evidence / splitCents, plus the whole history's hash chain via `verifyHistoryChain` — the timed region pays one full chain re-verification per ruling on top of the ruling itself, so the figure is a conservative lower bound not directly comparable to the approve/reject rows' dispatch-only cost. Outside the timed loop a split without amounts and a split whose shares do not sum to the quote are pinned to their exact dispatch errors with the task untouched. Mutation check: changing the pinned expected terminal state from `SPLIT_SETTLED` to `APPROVED` in an isolated copy makes the bench exit 1 with `benchmark self-check failed: dispatchArbitration split fixture split` (scratch deleted). Test counts unchanged (2522 tests total); README Benchmarks gains the one measured row (131 -> 132 paths, 82 groups); no `src/` change.

- Dual-credential payout webhook verification for an HMAC → Ed25519 migration window (2026-12-04, backlog #1575): `verifyPayoutWebhook` (and `verifyPayoutWebhookStrict`, which passes the credentials through unchanged) now accepts `{ secrets, publicKey }` or `{ secrets, keyResolver, keyId }` — the rotation list composed with one Ed25519 shape — so a receiver can accept either scheme in a single call while senders migrate. The signature's scheme prefix selects the single path attempted (`sha256=` against the HMAC candidates only, `ed25519=` against the Ed25519 key only), so the other credential can never rescue a wrong-scheme signature; the freshness / `eventId` gates still run once, after whichever path matched. Dual credentials are two alternative credentials for one signature, never a double signature. The positional `secret` still does not compose with an Ed25519 shape (pairing it still throws the pinned configuration error), and every per-shape validation still applies inside a dual call. `test/verifyPayoutWebhookDualCredential.test.ts` adds 14 tests (both dual shapes on both schemes, wrong-key / wrong-secret cross-rescue failures, an unknown `keyId` only mattering on the Ed25519 path, rotation composition, gates-once on both schemes, strict passthrough, illegal combinations still throwing, single-shape behavior unchanged); the two hand-written exclusivity pins that asserted `{ secrets, keyResolver, keyId }` throws (`test/payoutWebhookEd25519.test.ts`, `test/payoutWebhookVerifyEd25519Fuzz.test.ts`) are updated to the new rule. Mutation check: restoring the pre-#1575 blanket exclusivity throw in an isolated copy fails 13 of the 14 new tests (the single-shape control still passes, scratch deleted). (2522 tests total.)

- Payout webhook Ed25519 verification throughput baseline (2026-12-04, backlog #1572): `bench/bench.ts` gains one row — `verifyPayoutWebhook` over one fixed Ed25519-signed webhook (signed at the fixed `WEBHOOK_NOW` with the fixed `WEBHOOK_EVENT_ID`, keyId `bench-ed25519-key-001`), one timed pass is two verifications — one direct `publicKey` verification and one `keyResolver` lookup verification for the same keyId — measured at ~1,600 ops/sec (625.00 µs/op) for the pair. The key pair is derived once at module load from a pinned 32-byte seed (PKCS#8 DER, RFC 8410 — the same derivation the demo's Ed25519 segment uses), so the timed region pays only the two verifications, no key generation. Every timed iteration self-checks both verifications return `true`; outside the timed loop an unknown keyId, a wrong public key, and a tampered body (payoutAmount 125 -> 126) are pinned to `false`. Shared-host variance note: an isolated re-check of the same two library calls right after the bench measured ~288 µs per pair (~3,500 ops/sec equivalent) against a raw `crypto.verify` cost of ~159 µs per call, so treat the table figure as an order of magnitude, per the README's standing caveat. Mutation check: pointing the timed `keyResolver` call at the unknown keyId in an isolated copy makes the bench exit 1 with `benchmark self-check failed: verifyPayoutWebhook Ed25519` (scratch deleted). Test counts unchanged (2508); README Benchmarks gains the one measured row (130 -> 131 paths, 81 -> 82 groups); no `src/` change.

- Payout dedupe / outbox signed-snapshot parser fuzz (2026-12-03, backlog #1559, port of the #1550 quorum-snapshot fuzz to the two remaining signed-snapshot restore entries): `test/payoutDedupeOutboxSnapshotFuzz.test.ts` subjects `PayoutEventDedupe.restoreSignedSnapshot` and `PayoutWebhookOutbox.restoreSignedSnapshot` to 1600 deterministic seeded structural mutations (fixed seed 20261203, mulberry32): 700 of a no-expiry dedupe envelope (evt-a / evt-b / evt-e live at restore time, evt-c / evt-d live at export time but expired by restore time, so the golden itself exercises the expiry-drop rule), 300 of the same dedupe store with an expiry, 300 of a no-expiry outbox envelope (two endpoints; pending, retry, and dead-lettered pairs), and 300 of the same outbox ledger with an expiry. Half of each corpus is re-signed with the real secret after mutation so the cases reach the inner snapshot validation; the other half keeps the stale MAC. The contract is either/or: an accepted mutation must be a sanitized fixed point (dedupe: restored snapshot exactly the fed entries minus entries expired at restore time, duplicate ids collapsed to their last occurrence, `has()` agreeing id by id, re-export re-restoring identically, and the re-exported MAC equal to the fed MAC when nothing was sanitized away; outbox: pending / dead-lettered sets equal to the fed entries with duplicate pairs collapsed to their last occurrence, re-export re-restoring identically), or it is rejected with a plain `Error` carrying a documented prefix — no TypeError / ReferenceError / SyntaxError / RangeError ever escapes. Cross-type snapshots (a dedupe envelope carrying outbox entries and vice versa) fail the inner snapshot validation. Per-call 50ms budget is asserted on the corpus median with a 20x catastrophic bound (backlog #246). Measured: A 152 accepted / 548 rejected, B 60 / 240, C 70 / 230, D 61 / 239, medians 0.03–0.05ms, worst 2.6ms. The fuzz found no holes, but pinned one pre-existing quirk as designed: the outbox MAC path shares the dedupe's `canonicalJsonForSnapshot` helper, which hardcodes the dedupe label, so a non-finite number in an outbox snapshot throws `PayoutEventDedupe: cannot canonicalize …` — still a plain fail-closed Error, only the label names the sibling class. Mutation check: neutralizing the duplicate-collapse rule in `PayoutEventDedupe.restore` (first-occurrence position wins) in an isolated copy fails exactly the two dedupe corpus tests, and neutralizing the same rule in `PayoutWebhookOutbox.restore` (first occurrence wins) fails exactly the two outbox corpus tests (scratch deleted). A MAC-comparison bypass cannot turn this fuzz red by design — the fixed point is relative to the fed snapshot, so a bypassed MAC restores exactly what was fed — and MAC enforcement stays pinned by the hand-written tamper tests. (2508 tests total.)

- Ed25519 payout-webhook demo segment (2026-12-03, backlog #1557): `src/demo.ts` gains a public-key counterpart to the HMAC webhook segment, immediately after it: the same settled task's `PAYOUT_COMPLETE` payload is signed with `buildPayoutWebhook(task, undefined, { signingKey })` under a fixed demo-only Ed25519 key pair derived in-process from a pinned 32-byte seed (`DEMO_PAYOUT_WEBHOOK_ED25519_SEED`, PKCS#8 DER, RFC 8410), so the printed signature is identical on every run; only the keyId (`demo-ed25519-key-001`, sent as the `X-Key-Id` header) is printed, never key material, and only the first 16 base64 characters of the `ed25519=<base64>` signature are printed, marked with an ellipsis. The segment verifies with `{ publicKey }` (ok), rejects a copy whose `payoutAmount` moved by one unit (10098.5 -> 10099.5, exactly one byte of the canonical signed body), and rejects the same signature under a `keyResolver` asked for an unknown keyId (fail-closed). `DemoResult` gains `ed25519Webhook` / `ed25519WebhookVerified` / `ed25519WebhookTamperedVerified` / `ed25519WebhookWrongKeyIdVerified`; `test/demo.test.ts` gains two tests (structured + two-run byte-identical segment) with an independent re-derivation of the demo key pair from the published seed, and the golden output grows by 7 lines (1189 -> 1196). Mutation check: inverting the tamper guard in an isolated copy throws `demo fixture broken: tampered Ed25519 webhook must not verify` and turns both new tests red (scratch deleted). (2489 tests total.)

- Ed25519 payout-webhook verification hostile-input fuzz (2026-12-03, backlog #1556, the dataquest port of escrow-state-machine-ts #1552's pattern to the `verifyPayoutWebhook` / `verifyPayoutWebhookStrict` Ed25519 path): `test/payoutWebhookVerifyEd25519Fuzz.test.ts` subjects both verifiers to 1600 deterministic seeded triples (fixed seed 20261203, mulberry32): 1000 against the plain verifier, 600 against strict — body x signature x credential (`publicKey` / `keyResolver` variants including throwing, private-key, RSA, and non-KeyObject returns / unknown and missing `keyId` / HMAC secret and rotation shapes), with `at`-offset mutations for the freshness / `eventId` gates, checked against an independent test-side oracle (node:crypto HMAC + Ed25519 recomputation over an independently re-implemented canonical JSON). The contract is either/or: accept exactly when the oracle says the signature matches and every configured gate passes, reject with `false` otherwise, and throw only the pinned `cannot verify payout webhook …` configuration errors. The fuzz found and fixed two real holes in `src/settlementWebhook.ts`: (1) a non-string signature reached `RegExp.exec`, so a `Symbol` threw `TypeError` and a throwing-`toString` object escaped — now rejected as `false` before any regex work; (2) a `null` body canonicalizes to `"null"`, so a legitimately signed `"null"` body reached the gates where `body.eventId` / `body.at` threw a bare `TypeError` — both reads now go through `?.` like the string path. Pinned as designed: a signed `"null"` body verifies `true` under plain signature-only verification (its canonical form genuinely is `"null"`), and non-canonical base64 trailing bits still verify because they decode to the identical 64 bytes. Per-call 50ms budget is asserted on the corpus median with a 20x catastrophic bound (backlog #246). Measured: A 140 accepted / 818 rejected / 42 config errors / 4 gate refusals, B 34 / 477 / 89 / 71 gate refusals, medians 0.01ms. Mutation check: removing the `try/catch` in `resolveEd25519PublicKey` in an isolated copy fails both corpus fuzz tests (scratch deleted); weakening the 64-byte length gate to `>= 63` in an isolated copy (with the fixes present) does not turn the fuzz red — `crypto.verify` already rejects wrong-length signatures, so the gate is defense-in-depth and the fuzz pins the outcome, not the gate line. (2487 tests total.)

- Signed quorum snapshot parser fuzz (2026-12-03, backlog #1550, port of escrow-state-machine-ts #1549): `test/quorumSnapshotFuzz.test.ts` subjects both restore entries — `restoreSignedQuorumSnapshot` and `restoreQuorum` — to 1600 deterministic seeded structural mutations (fixed seed 20261203, mulberry32): 800 of a no-expiry envelope, 400 of an expiring envelope, 200 of an empty-quorum envelope, and 200 of the unsigned snapshot, over a seeded 2-of-3 quorum (mod-1 verified via `approveSigned` with evidence, mod-2 / mod-3 plain `approve`). Half of each signed corpus is re-signed with the real secret after mutation so the cases reach the inner snapshot validation; the other half keeps the stale MAC. The contract is either/or: an accepted mutation must be a sanitized fixed point (restored approval log item-for-item the fed snapshot's, counts agreeing, restored snapshot equal up to signer-order canonicalization, re-export re-restores identically), or it is rejected with a plain `Error` carrying a documented prefix — no TypeError / ReferenceError / SyntaxError / RangeError ever escapes. Truncated-JSON strings fed to the restore fail with the envelope prefix, and the unsigned path only ever throws `invalid quorum snapshot:`. Per-call 50ms budget is asserted on the corpus median with a 20x catastrophic bound (backlog #246). Measured: A 176 accepted / 624 rejected, B 81 / 319, C 45 / 155, D 43 / 157, medians 0.02–0.03ms. Mutation check: neutralizing the unknown-field guard in `validateQuorumSnapshotShape` in an isolated copy fails exactly the four corpus fuzz tests (scratch deleted). (2480 tests total.)

- Ed25519 public-key payout webhook signing and verification (2026-12-02, backlog #1547): `buildPayoutWebhook(task, undefined, { signingKey: { keyId, privateKey } })` signs the same canonical payload bytes with `crypto.sign(null, body, privateKey)` and returns `ed25519=<base64>` (raw 64-byte signature) plus the key's `keyId`; `deliverPayoutWebhook` sends it as the `X-Key-Id` header (omitted on the HMAC path). `verifyPayoutWebhook` dispatches on the signature prefix and verifies against `opts.publicKey` (single key) or the key `opts.keyResolver` returns for `opts.keyId`; an unknown or mismatched `keyId` fails closed as `false`, never throws, and a scheme/credential mismatch fails closed the same way. The two credential shapes are mutually exclusive on both sides (passing both throws a configuration error), bad key shapes throw up front on the build side and on the `publicKey` option, and a resolver's bad return or throw fails closed. The batch build accepts the same `signingKey` option. Key distribution is the caller's responsibility, exactly as HMAC secret distribution is. `verifyPayoutWebhookStrict` composes unchanged (freshness gates run after the Ed25519 match). (2471 tests total.)

- Arbitration dispatch and quorum signed snapshot now have measured throughput baselines (2026-12-02, backlog #1544, port of escrow-state-machine-ts #1540 / #1543): `bench/bench.ts` gains six rows — `dispatchArbitration` approve and reject over a fixed DISPUTED task (BENCH-ARB-001, driven PUBLISH -> ACCEPT -> START_CAPTURE -> SUBMIT -> BEGIN_REVIEW -> REJECT -> DISPUTE under fixed timestamps) plus a fixed 5-of-5 plain quorum, measured at ~7,623 ops/sec (131.18 µs/op) and ~15,055 ops/sec (66.42 µs/op) for one ruling per op (the rebuild cost is inside the timed region, so both numbers are conservative lower bounds; the approve/reject gap is shared-host variance, not a path difference — an earlier full run on the same host measured the same two rows at ~2,834 and ~2,515 ops/sec, so treat each figure as an order of magnitude); `createQuorum` + `approveSigned` forming a 5-of-5 threshold from five pre-signed Ed25519 votes, measured at ~1,322 ops/sec (756.15 µs/op) for one formation per op — the keys and signatures are minted once at module load, so the timed region pays only the build plus five verifications; `exportSignedQuorumSnapshot` / `restoreSignedQuorumSnapshot` / `diffQuorumSnapshots` over the fixed 5-vote signed quorum under a fixed secret with a fixed expiry, measured at ~26,200 ops/sec (38.17 µs/op), ~17,473 ops/sec (57.23 µs/op), and ~38,821 ops/sec (25.76 µs/op). Every timed iteration self-checks against hand-written expectations (the ruling's verdict, one-entry history growth, and the ruling entry's event / from / to / timestamp / actor / evidence; the verified count and vote order; the export byte-identical to the pinned envelope; the restored threshold / signers / counts; exactly the fifth vote added), and outside the timed loop a below-threshold quorum is pinned to the exact `arbitration requires quorum: 1/5 approvals` error with the task untouched, a four-vote quorum stays below threshold, a foreign-context signature is refused with the exact verification error and records nothing, a tampered envelope and a wrong secret are refused with the MAC-mismatch error, an expired envelope with the expiry error, an identical diff pair reports no change, and a threshold move reports `thresholdChanged`. Divergence from the escrow twin, documented in the bench comments and README: this port writes no quorum note onto the audit entry (`opts` carries no `note` field), so the dispatch rows pin the caller-supplied evidence instead of a quorum note. Mutation verification (changing the pinned added signer from mod-5 to mod-4 in an isolated scratch copy: the bench exits 1 at the pre-check with `benchmark self-check failed: diffQuorumSnapshots fixture diff` — scratch deleted). Test counts unchanged (2456); README Benchmarks gains the six measured rows (124 -> 130 paths, 78 -> 81 groups); no `src/` change.

- Arbitrated split ruling (2026-12-02, backlog #1541, port of escrow-state-machine-ts #1449): `dispatchArbitration(task, quorum, "split", { split: { workerCents, refundCents } })` dispatches `ARBITRATE_SPLIT` into the new terminal state `SPLIT_SETTLED` — the partial-settlement ruling the approve/reject pair cannot express. Both shares are whole integer cents and must sum exactly to the quote on the last `ACCEPT` entry (compared in `BigInt`, so a sum overflowing the safe-integer range is rejected as a mismatch, not rounded); a missing, malformed, or mismatched split is refused with no history residue and no idempotency key consumed, and `splitCents` on any other event is rejected up front. The split is recorded verbatim on the audit entry and covered by the hash chain, joins the idempotency fingerprint (same key + same split is a no-op, same key + different split is a conflict), and the `requireArbitrationEvidence` gate covers it. The quorum scopes the outcome through `statementContext` (a vote minted for "…:approve" does not verify under a "…:split" quorum). `settleArbitrationSplitCents({ grossCents, workerCents })` (exported) is the pure division math — worker leg in full, remainder refunded in full, with a conservation verdict; this repo charges no fee, so the helper carries no fee fields. Divergences from escrow, documented in the code and README: no `statementScope` field (the context string is the scoping mechanism) and no `settlementRef` field (the evidence reference is the recorded ruling basis — recorded verbatim on the split entry, gated by `requireArbitrationEvidence`). The transition table grows to 23 edges over 14 states (fourth terminal state alongside `PAID` / `ABANDONED` / `EXPIRED`); the demo, bench fixtures, and snapshot all track the new state and edge. (2456 tests total.)

- Signed quorum snapshot demo segment (2026-12-02, backlog #1539): the
  `exportSignedQuorumSnapshot` / `restoreSignedQuorumSnapshot` /
  `diffQuorumSnapshots` surface (#1527) now has a demo segment closing
  the demo. DEMO-117 is driven to DISPUTED under fixed timestamps; a
  2-of-3 moderator quorum collects two Ed25519-verified approvals
  (mod-1, mod-2 — the second with evidence `review-notes#117`) under
  a fixed quorum clock, exports a signed envelope under a fixed
  demo-only secret with a fixed expiry, and is restored after a JSON
  round-trip; the restored quorum keeps counting (a plain mod-3 claim
  brings it to 3 of 3) and `dispatchArbitration` with
  `requireVerifiedApprovals: true` lands the ruling in APPROVED. A
  detached copy with mod-2's `verified` flag flipped is refused with
  the pinned MAC-mismatch error, and `diffQuorumSnapshots` reports
  exactly the added mod-3 approval. The moderator keys are generated
  per run (demo-only); no key or signature bytes are printed or
  stored in the snapshot, so the printed envelope is identical every
  run — the demo tests re-export from a fresh quorum and assert the
  envelopes are deep-equal. (2427 tests total.)

- `dispatchArbitration` opt-in `requireVerifiedApprovals` gate (2026-12-02, backlog #1536, mirroring escrow-state-machine-ts #1525): `Quorum` gains the verified-only views `verifiedApprovalCount()` / `verifiedApprovals()` — the counted set filtered on `verified: true`, with the same expiry semantics as `hasQuorum()` (an expired verified vote stops counting exactly when it stops counting for `approvalCount()`; a plain claim never counts; an in-place upgrade via `approveSigned()` moves the signer into the view without a fresh timestamp; a revoke drops it). With `requireVerifiedApprovals: true`, the gate re-counts on verified votes only and a below-threshold verified count throws `arbitration requires quorum: <v>/<threshold> verified approvals` with the task untouched and the idempotency key unconsumed; a non-boolean value fails fast (`invalid dispatchArbitration: requireVerifiedApprovals must be a boolean, got …`), and a duck-typed quorum without the verified views fails closed instead of being trusted on its plain count. The flag is consumed by the gate and never forwarded to the dispatch (which rejects unknown option keys). Omitted / `false` keeps the historical behavior — verified and unverified approvals count identically. Divergence from escrow, documented in the code, README, and SECURITY.md: this port's unsigned restore keeps `verified: true` flags exactly as recorded (the plain snapshot is unauthenticated either way), so a restored quorum reads the restored verified count; the signed envelope preserves the flags the same way with the MAC proving they were written by a holder of the secret. A verified vote is signature authenticity, not arbitration fairness. (2425 tests total.)

- Task settlements CSV/JSON parser fuzz (2026-12-02, backlog #1531):
  `test/taskSettlementsParserFuzz.test.ts` subjects
  `parseTaskSettlementsCsv` / `parseTaskSettlementsJson` to 1600
  deterministic seeded structural mutations (fixed seed 20261201,
  mulberry32 — 800 CSV + 800 JSON over three golden summaries built
  from real tasks: the demo-shaped mixed batch with a negative gap,
  an underpaid batch with a positive gap, and the all-zero batch).
  The contract is either/or: an accepted mutation must be a
  sanitized fixed point (re-parse + CSV/JSON round-trip deep-equal,
  re-render idempotent, gap identity and the four cross-field
  consistencies re-asserted independently), or it is rejected with
  a plain `Error` carrying the parser's own `cannot parse task
  settlements CSV:` / `JSON:` prefix — no TypeError /
  ReferenceError / SyntaxError ever escapes. Per-call 50ms budget
  is asserted on the corpus median with a 20x catastrophic bound
  (backlog #246). Measured: CSV 123 accepted / 677 rejected,
  JSON 196 accepted / 604 rejected, medians 0.01–0.02ms. Mutation
  check: neutralizing the gap-identity check in an isolated copy
  fails exactly the two fuzz tests. (2413 tests total.)

- Payout-amount cap demo segment (2026-12-02, backlog #1530): the
  `maxPayoutAmount` dispatch gate (#1512) now has a demo segment
  between the exact-payout gate and the arbitration evidence gate.
  DEMO-115 carries `maxPayoutAmount: 5000` and settles 4000 below
  the cap into PAID; DEMO-116 carries the same cap, has its 6000
  settlement refused with the verbatim cap error
  (`payout amount exceeds maxPayoutAmount: PAYOUT_COMPLETE
  payoutAmount 6000 exceeds maxPayoutAmount 5000`, state
  PAYOUT_PENDING and history untouched at 7 entries), then settles
  exactly 5000 — the boundary is inclusive. Both tasks are driven
  to PAYOUT_PENDING under fixed literal timestamps (2026-04-04),
  the segment asserts the hand-pinned contract in-process, and
  `DemoResult` gains the payout-cap fields. The golden demo output
  grows by 5 lines (1174 to 1179). `test/demo.test.ts` adds 2 cases
  (2407 tests total), including an independent re-drive of the same
  cap; mutation check: breaking the expected cap wording in an
  isolated copy fails exactly the payout-cap case.

- Quorum signed snapshot envelope + diff (2026-12-01, backlog #1527):
  `exportSignedQuorumSnapshot(quorum, secret, opts?)` /
  `restoreSignedQuorumSnapshot(config, envelope, secret, opts?)` /
  `diffQuorumSnapshots(a, b)`, the dataquest port of
  escrow-state-machine-ts's signed quorum snapshot (backlog #1138)
  and quorum diff (backlog #1175). The envelope wraps the snapshot
  in HMAC-SHA256 `{ v: 1, snapshot, mac }` over canonical JSON (same
  shape and canonical form as this repo's `PayoutEventDedupe` and
  task signed snapshots); the MAC is verified in constant time
  before any snapshot parsing, so a flipped `verified` flag, an
  invented approval, a dropped revocation, a tampered threshold, or
  a wrong secret all fail closed, and a MAC-valid but malformed
  snapshot still fails the strict snapshot validation. An optional
  `expiresAt` / `maxAgeMs` bounds the envelope's life (the timestamp
  is inside the MAC coverage, so a tampered `expiresAt` fails as a
  MAC mismatch first; expiry is checked after the MAC; restoring at
  exactly `expiresAt` still succeeds). Unknown envelope fields
  (including a smuggled `secret`), a version other than 1, and a
  malformed mac fail as invalid envelopes; unknown export/restore
  options fail closed. The signed and unsigned forms never accept
  each other, and the unsigned `snapshot()` / `restoreQuorum()`
  path is unchanged. Dataquest difference from escrow: this port's
  unsigned restore already keeps `verified: true` flags, so the
  signed restore delegates to `restoreQuorum` once the MAC and
  expiry check out — the MAC is what makes the flag trustworthy
  here, not a separate restore path. `diffQuorumSnapshots`
  compares two snapshots field by field (threshold, signer set,
  expiry window, approval set), reporting added / removed /
  modified approvals — an in-place `verified` upgrade is one
  modification, never an add-plus-remove pair — plus an
  `approvalsChanged` master switch; both inputs are validated
  first and the diff is pure. `test/quorumSignedSnapshot.test.ts`
  adds 30 cases (2405 tests total); mutation check: disabling the
  MAC check in an isolated copy fails exactly the 6 MAC-dependent
  cases.

- Signature-verified quorum approvals (2026-12-01, backlog #1524):
  `QuorumConfig.signerPublicKeys` (Ed25519 public `KeyObject`s, keyed
  by signer id) plus `approveSigned(signerId, signature, evidence?)`,
  the dataquest port of escrow-state-machine-ts's `approveSigned()`
  (backlog #987) with its `statementContext` binding. Each vote is
  verified against the canonical statement
  `dataquest-quorum:approve:<signerId>` — or
  `dataquest-quorum:approve:<signerId>:<statementContext>` when a
  context is configured — via the exported `approvalStatement()`
  helper, and a verified vote is marked `verified: true` in the log
  and the snapshot. The `dataquest-quorum` domain is deliberately
  distinct from escrow's `escrow-quorum`, so a signature minted for
  an escrow quorum cannot verify here (cross-repo replay is tested).
  A failed verification throws
  `quorum signature verification failed for signer "<id>"` and
  records nothing; calling `approveSigned` for a signer with no
  registered key throws; misconfigured keys (non-KeyObject, private
  key, non-Ed25519 public key, key for an unknown signer) and a bad
  `statementContext` fail fast at construction. Verified and
  unverified approvals count identically toward the threshold; plain
  `approve()` is unchanged, and a valid signature upgrades a
  still-counting unverified approval in place. Snapshot round-trips
  retain the `verified` flag and the evidence (keys are never in a
  snapshot), while a forged `verified: false` or bad evidence in a
  snapshot fails closed. Honest limits, documented in the module
  header, README, and SECURITY.md: a verified vote proves only that
  the holder of the registered key signed the canonical statement,
  and this port keeps no revoked-signature tombstone, so a revoked
  verified vote can be re-approved by re-presenting the same
  signature. `test/quorumSignedApproval.test.ts` adds 29 cases
  (2375 tests total); mutation check: verifying against a wrong
  statement in an isolated copy fails exactly the 10 positive-path
  cases.

- `deliverPayoutWebhookToMany` `maxConcurrency` benchmark rows
  (2026-12-01, backlog #1521): `npm run bench` now measures the
  bounded fan-out pool on two rows over the same 4 fixed endpoints as
  the plain fan-out row — a `maxConcurrency` 2 row (132.0 ops/sec,
  7573.64 µs/op) and a `maxConcurrency` 1 serial row (76.9 ops/sec,
  13005.39 µs/op), both on Node v24.22.1 / AMD EPYC 9D25. One timed
  pass is one fan-out, self-checked per iteration for delivered 4 /
  failed 0, every result `{ ok: true, attempts: 1, status: 200 }`,
  exactly 4 fetch calls in endpoint order with byte-identical bodies,
  and the in-flight peak exactly 2 (capped row) or exactly 1 (serial
  row). The counting fetch settles each delivery on a 0 ms timer tick
  — the peak is only observable because the count drops on a later
  tick, never inside the fetch call — so both rows are
  timer-tick-bound (two waves vs four) and the 2-vs-1 gap, not the
  absolute rate, is the pool's parallelism dividend. Outside the timed
  loop, every call body is verified under its own endpoint's secret and
  an invalid `maxConcurrency` 0 is pinned to throw
  `cannot deliver payout webhook to many endpoints: maxConcurrency
  must be a positive integer, got 0` with zero fetch calls. The README
  Benchmarks table and introduction gain the rows and the hot-path
  count rises from 122 to 124; no library code changes, no new tests
  (bench rows are not unit-tested by convention).

- Payout webhook fan-out concurrency demo segment (2026-12-01,
  backlog #1518): the CLI demo now shows `deliverPayoutWebhookToMany`
  under a `maxConcurrency` cap — five endpoints under a cap of 2 with
  billing slow (250 ms) peak at exactly 2 in-flight deliveries and
  still deliver all five in input order, and the same five under a
  cap of 1 run strictly serially with a peak of 1. Injected counting
  fetches, zero real network, and no elapsed wall-clock duration is
  asserted. `test/demo.test.ts` gains 2 tests; the test count rises
  by 2 (2344 to 2346 tests).

- Single-endpoint payout webhook overall deadline (2026-12-01,
  backlog #1515): `deliverPayoutWebhook` accepts an opt-in
  `overallDeadlineMs` — the single-endpoint peer of the fan-out's
  deadline — capping the whole delivery's wall-clock time. When the
  budget expires, the in-flight request (or a pending backoff sleep)
  is aborted through a deadline signal composed with the caller's own
  `signal` (whichever fires first wins), no further attempt is
  started, and the result reports
  `{ ok: false, error: "payout webhook delivery timed out: overall deadline of <ms>ms exceeded", deadlineExceeded: true }`
  with the attempts already made kept. A non-integer, zero, or
  negative value throws
  `cannot deliver payout webhook: overallDeadlineMs must be a positive number, got …`
  before any request is made; the check lives in the shared
  `resolveDeliverOptions`, so the fan-out now rejects non-integer
  deadlines the same way (its own duplicate check is removed — a bad
  fan-out deadline now throws with the single-delivery prefix). The
  armed timer is clamped to the Node `setTimeout` ceiling and always
  cleared once the delivery settles. `DeliverWebhookResult` gains
  `deadlineExceeded?: boolean`, true only when the deadline stopped
  that delivery; fan-out per-endpoint results carry the same flag
  under the same rule (their pinned expectations in the timer-cap,
  fan-out-concurrency, and demo tests are updated accordingly).
  `test/payoutWebhookOverallDeadline.test.ts` gains 11 tests; the
  test count rises by 11 (2333 to 2344 tests).

- Payout-amount cap (2026-12-01, backlog #1512): a
  `TaskLifecycle` constructed with `{ maxPayoutAmount: N }` caps
  the settled amount a `PAYOUT_COMPLETE` dispatch may carry — an
  amount above the cap throws
  `payout amount exceeds maxPayoutAmount: …` after the
  `requireExactPayout` gate and before the idempotency key is
  consumed, leaving no history residue; exactly at the cap passes.
  The cap is a positive finite minor-unit amount (at most 2 decimal
  places), validated at construction; the comparison runs in
  integer minor units. It never constrains the `quotedAmount` on
  `ACCEPT`, only the settled amount, and composes with
  `requireExactPayout` — both gates must pass. The cap persists in
  the `toJSON()` snapshot (schema version stays 1), restores via
  `fromJSON()`, re-attaches via `fromHistory(id, history,
  { maxPayoutAmount })`, and a legacy snapshot without the field
  restores uncapped. `test/maxPayoutAmount.test.ts` gains 13 tests;
  the test count rises by 13 (2320 to 2333 tests).

- Arbitration M-of-N quorum (2026-12-01, backlog #1509): a
  `DISPUTED` task no longer has to be ruled on by a single actor.
  `createQuorum({ threshold, signers, maxApprovalAgeMs?, now? })`
  (`src/quorum.ts`, mirroring escrow-state-machine-ts's quorum)
  counts distinct moderator approvals — idempotent `approve()`,
  `revoke()`, `hasQuorum()` / `approvalCount()` /
  `remainingApprovals()` / `approvals()` / `approvalLog()` reads,
  optional approval expiry (exactly-at-window still counts, the log
  never expires), and `snapshot()` / `restoreQuorum()` round-trips
  with strict validation (config mismatch or malformed snapshot
  fails closed) — and `dispatchArbitration(task, quorum, "approve" |
  "reject", opts?)` (`src/arbitration.ts`) refuses to rule until the
  threshold is reached (`arbitration requires quorum: n/m
  approvals`, task untouched, idempotency key unconsumed), then
  forwards `ARBITRATE_APPROVE` / `ARBITRATE_REJECT` with `at` /
  `actor` / `evidence` / `idempotencyKey` / `expectedSeq` passthrough;
  the `expectedSeq` guard is checked before the quorum gate. Honest
  caveat, documented in README and SECURITY.md: approvals are
  caller-trust claims by default (no signature verification — a
  signed variant is a listed follow-up), so the gate proves how many
  approved, not who cryptographically. `test/quorum.test.ts` gains
  15 tests and `test/dispatchArbitration.test.ts` gains 10 tests;
  the test count rises by 25 (2295 to 2320 tests).

- Arbitration evidence gate demo segment (2026-11-30, backlog #1498):
  the CLI demo now shows the `requireArbitrationEvidence`
  dispatch gate: a gate-on task driven to DISPUTED refuses an
  unevidenced `ARBITRATE_APPROVE` with the verbatim
  `arbitration evidence required: …` error and no history
  residue, then rules with evidence `review-notes#42` and
  records it verbatim on the ruling's audit entry; a gate-off
  probe task shows evidence on `PUBLISH` refused with the
  verbatim arbitration-only error (`invalid dispatch options:
  evidence only allowed on ARBITRATE_APPROVE/ARBITRATE_REJECT
  events, got PUBLISH`), leaving DRAFT / 0 entries.
  `DemoResult` gains `arbitrationEvidenceTask` /
  `arbitrationEvidenceMissingError` /
  `arbitrationEvidenceStateAfterReject` /
  `arbitrationEvidenceHistoryLengthAfterReject` /
  `arbitrationEvidenceRecorded` /
  `arbitrationEvidenceOtherEventTask` /
  `arbitrationEvidenceOtherEventError` /
  `arbitrationEvidenceOtherEventStateAfterReject` /
  `arbitrationEvidenceOtherEventHistoryLengthAfterReject`;
  `test/demo.test.ts` gains two tests pinning the gate, the
  verbatim evidence, the arbitration-only rule, the segment
  order, and byte-identical output across runs. The test count
  rises by two (2293 to 2295 tests).

- Exact-payout gate demo segment (2026-11-30, backlog #1486):
  the CLI demo now shows the `requireExactPayout` dispatch gate
  and the `remainingOwed()` balance reader: a gate-on task quoted
  6000 refuses an underpaid `PAYOUT_COMPLETE` of 5900 with the
  verbatim mismatch error and no history residue, reads
  `remainingOwed` as `undefined` before any payment, then settles
  exactly 6000 and reads `{ quoted: 600000, paid: 600000,
  remaining: 0 }` with `isSettlementComplete` true under both the
  default and `{ exact: true }` readings; a gate-off control task
  settles the same underpayment into PAID, where `remainingOwed`
  still reports 10000 minor units outstanding and
  `isSettlementComplete(task, { exact: true })` reads `false`
  while the default reading reads `true`. `DemoResult` gains
  `exactPayoutTask` / `exactPayoutMismatchError` /
  `exactPayoutStateAfterReject` /
  `exactPayoutHistoryLengthAfterReject` / `exactPayoutOwedBefore` /
  `exactPayoutOwedAfterReject` / `exactPayoutOwedAfterExact` /
  `exactPayoutComplete` / `exactPayoutCompleteExact` /
  `exactPayoutDefaultTask` / `exactPayoutDefaultOwed` /
  `exactPayoutDefaultComplete` /
  `exactPayoutDefaultCompleteExact`; `test/demo.test.ts` gains two
  tests pinning the gate, the balances, the verdict split, the
  segment order, and byte-identical output across runs. The test
  count rises by two (2284 to 2286 tests).

- Stuck-task screening demo segment (2026-11-29, backlog #1483):
  the CLI demo now shows `stuckTasks()` partitioning the overdue
  set: three more tasks screened at the SLA branch's fixed
  screening `now` (2026-03-06T09:00:00.000Z) — an overdue REJECTED
  task with no `EXPIRE` edge (the only stuck one), an overdue OPEN
  task (the expirable remainder), and a not-yet-overdue ACCEPTED
  task selected by neither — with the printed `expiredTasks()`
  selection, `stuckTasks()` selection, expirable remainder, and
  partition verdict (stuck + expirable == overdue, no overlap, no
  omission). `DemoResult` gains `stuckBatchTasks` /
  `stuckBatchOverdue` / `stuckBatchStuck` / `stuckBatchExpirable` /
  `stuckBatchPartitionHolds`; `test/demo.test.ts` gains two tests
  pinning the selections, the partition, the segment order, and
  byte-identical output across runs. The test count rises by two
  (2282 to 2284 tests).

- Arbitration evidence reference with opt-in gate (2026-11-29,
  backlog #1480): `dispatch("ARBITRATE_APPROVE" |
  "ARBITRATE_REJECT", { evidence })` records the cited basis (a
  dispute case id, a ticket URL, an attestation hash) on the ruling's
  audit entry; evidence is arbitration-only (any other event carrying
  it throws `invalid dispatch options: …`), a non-empty string of at
  most 32,768 characters (`MAX_EVIDENCE_LENGTH`, exported), covered
  by the audit hash chain and bound into the idempotency fingerprint,
  and `parseHistory()` / `parseSnapshot()` reject smuggled or
  malformed evidence fail-closed. `TaskLifecycleOptions.
  requireArbitrationEvidence` (default off) refuses an unevidenced
  ruling with `arbitration evidence required: …` before the
  idempotency key is consumed; unlike the payout/actor gates the flag
  is pure instance configuration, never written into the `toJSON()`
  snapshot, so a restored task starts gate-off and re-enables it via
  `fromJSON` / `fromHistory` options. Mirrors
  escrow-state-machine-ts's `requireVerifyEvidence` gate for
  `VERIFY_PASS`. `test/arbitrationEvidence.test.ts` (14 cases) pins
  the gate, the arbitration-only rule, the shape cap, the
  snapshot-excluded flag, the parser rejections, the idempotency
  binding, and the hash-chain coverage. The test count rises by
  fourteen (2268 to 2282 tests).

- `verifyPayoutWebhookStrict` benchmark row (2026-11-29, backlog #1477):
  `npm run bench` now measures the recommended receiver path on its
  own row — one timed pass is a single `verifyPayoutWebhookStrict`
  call over the fixed signed webhook at the fixed signing clock,
  self-checked per iteration for exactly `true` under the three
  strict defaults (5-minute `maxAgeMs`, 60-second
  `maxFutureSkewMs`, `requireEventId`), with a payload 1 ms past
  the strict 5-minute window pinned to `false` once outside the
  timed loop. The README Benchmarks table gains the row and the
  hot-path count rises from 120 to 121. Measured at ~102,069
  ops/sec (9.80 µs/op) on Node v24.22.1, linux/x64.

- Strict payout webhook segment in the CLI demo
  (2026-11-29, backlog #1474): `npm run demo` now shows the
  recommended receiver path `verifyPayoutWebhookStrict` — one
  fixed notification from the main task at a pinned signing
  time (2026-03-28T11:00:00.000Z, eventId
  `evt_demo_strict_webhook`) verified under injected receiver
  clocks: fresh (1 minute after signing) it verifies, 10
  minutes after signing it fails closed even though the
  signature alone still verifies, and the same payload with
  `eventId` dropped and re-signed over its own bytes fails
  closed at the fresh clock. `DemoResult` gains
  `strictWebhook`, `strictFresh`, `strictStale`,
  `strictStaleSignatureOnly`, and `strictKeyless`, and the
  demo asserts the hand-pinned contract in-process.
  `test/demo.test.ts` (2 cases) pins the segment: the
  in-process verdicts with independent rebuilds (including
  the inclusive 5-minute boundary) and the byte-identical
  two-run determinism, plus the golden output lines. The
  test count rises by two (2266 to 2268 tests).

- Symmetric downgrade guard for `verifyPayoutWebhookStrict`
  (2026-11-29, backlog #1468): explicitly passing
  `maxFutureSkewMs: undefined` together with `requireEventId: false`
  now throws `cannot verify payout webhook (strict):
  maxFutureSkewMs must not be explicitly disabled while requireEventId
  is false; strict verification cannot be downgraded to
  signature-only`, mirroring the existing `maxAgeMs` leg — a caller
  stripping two of the three strict gates at once is a configuration
  error on either window. Passing `maxFutureSkewMs: undefined` on its
  own still falls back to the 60-second default, and disabling both
  windows at once still reports the `maxAgeMs` error.
  `test/verifyPayoutWebhookStrict.test.ts` (2 cases) pins the mirror
  throw and the lone-`undefined` fallback (fresh passes, 61 seconds
  in the future fails, exactly 60 passes). The test count rises by
  two (2260 to 2262 tests).

- Duplicate-task guard for `totalPaidOut()` / `totalQuoted()`
  (2026-11-28, backlog #1459): a task id appearing twice in the
  batch throws `invalid totalPaidOut: duplicate task "<id>"` /
  `invalid totalQuoted: duplicate task "<id>"` before any figure is
  summed, so the same task passed twice can never double a
  settlement total. The check covers every task regardless of state
  and runs before the overflow gate, mirroring the
  `summarizeTaskSettlements()` rule (backlog #1324).
  `test/totalPaidOutTotalQuotedDuplicates.test.ts` (10 cases) pins
  both functions: same object twice, two objects sharing one id,
  non-PAID duplicates, duplicates beside distinct tasks, first
  repeated id named, distinct-task totals unchanged, empty/single
  batches unchanged, and duplicate-before-overflow on both halves.

- End-to-end replay rejection for `verifyPayoutWebhookStrict`
  (2026-11-28, backlog #1456):
  `test/verifyPayoutWebhookStrictReplay.test.ts` (5 cases) pins the
  documented receiver pipeline — strict-verify first, then
  `PayoutEventDedupe.checkAndRecord(eventId)` — against a whole
  intercepted delivery: a first delivery is accepted and an
  identical re-delivery inside the 5-minute window is caught by
  the dedupe store (strict alone still returns `true` for it, so
  the store, not the age gate, is what stops the double payout);
  the same signed bytes replayed past the window are refused by
  strict while the legacy verifier still returns `true`, proving
  only the age gate rejects, and the replay never reaches the
  dedupe store; at exactly 5 minutes old the replay still verifies
  (inclusive boundary) and is caught by dedupe instead; an
  intercepted body re-keyed with a fresh `eventId` fails the
  signature (strict and legacy alike) and the forged key is never
  recorded; a stale body with its `at` rewritten to look fresh
  fails the signature the same way, so the age gate cannot be
  bypassed by editing the timestamp. Mutation-checked in an
  isolated scratch copy: disabling the age gate turns only the
  past-window case red, disabling the signature check turns only
  the two tamper cases red. No `src/` change: the tests revealed
  no bug. The README payout webhook section gains one sentence
  tying the three layers together, and the stale Reproducibility
  test count (2215) is aligned to the new total. The test count
  rises by five (2235 to 2240 tests).

- Clock-skew coverage for `PayoutEventDedupe` (2026-11-28,
  backlog #1453): `test/payoutEventDedupeClockSkew.test.ts`
  (6 cases) pins the existing behaviour under a backwards clock
  jump, verified against the sibling rfc9421 `ReplayCache` — a
  seen `eventId` stays a duplicate while the clock is behind
  (negative age is still `< ttl`, fail-closed), repeated
  duplicates keep the original first-seen timestamp so the
  deadline never moves, a new id recorded under the skewed clock
  gets its own deadline, and an old id still expires once the
  wall clock passes `prev + ttl` (skew delays expiry, never
  retains an id permanently); `size`/`exportSnapshot` and LRU
  pruning agree. No `src/` change: the tests revealed no bug.
  The test count rises by six (2229 to 2235 tests).

- Stuck-task selector and unexpirable classification (2026-11-28,
  backlog #1440, mirrors escrow #1434): `stuckTasks(tasks, now)`
  lists exactly the overdue tasks that can never expire — non-terminal,
  past their SLA deadline, with no `EXPIRE` edge from their current
  state (today `DRAFT`, `REJECTED` and `DISPUTED`), read off the
  transition table rather than hard-coded — so `stuckTasks` plus the
  expirable overdue set partitions `expiredTasks` with no overlap and
  no gap. `expireOverdueTasks` now classifies those tasks as
  `{ expired: false, unexpirable: true }` (no error, no dispatch
  attempted, task untouched) in both the live run and the dry-run
  prediction, instead of re-reporting the same transition error every
  round; a backdated `at` pin still surfaces its own error first,
  exactly as before. The test count rises by fourteen (2215 to 2229
  tests).

- `stuckTasks` benchmark row (2026-11-28, backlog #1448, mirrors
  escrow #1442): `npm run bench` now measures the overdue-but-
  unexpirable selector on its own row — one timed pass is a single
  pure `stuckTasks()` call over a fixed 40-task batch (15
  expirable-overdue OPEN, 10 expirable-overdue IN_REVIEW, 4 stuck
  DRAFT, 3 stuck REJECTED, 3 stuck DISPUTED, 5 not yet overdue),
  self-checked per iteration for exactly the 10 hand-counted stuck
  ids in batch order, with the stuck + expirable-overdue partition
  of the 35 expired ids and the selector's purity pinned once
  outside the timed loop. The README Benchmarks table gains the row
  and the hot-path count rises from 119 to 120. Measured at
  ~55,715 ops/sec (17.95 µs/op) on Node v24.22.1, linux/x64.
  Also repairs the bench, which could not run at all since backlog
  #1440: `checkExpireResults` and the expire-subscribe
  failure-isolation fixture still demanded an invalid-transition
  error for the stuck WD-06 outcome, but #1440 classifies it
  `{ expired: false, unexpirable: true }` with no error — the checks
  now pin the classification instead (verified failing on pristine
  HEAD before the repair).

- Late-state expiry edges (2026-11-26, backlog #1428): the
  transition table gains `EXPIRE: "EXPIRED"` edges on IN_REVIEW,
  APPROVED and PAYOUT_PENDING, so an overdue task in any of those
  states is now expired by `expireOverdueTasks` instead of being
  screened as overdue and then failing every batch with
  `invalid transition: EXPIRE from IN_REVIEW` (the watchdog used to
  report the same per-task error forever, with no executor able to
  move the task). REJECTED and DISPUTED keep no EXPIRE edge and
  stay the unexpirable cases. The transition-table snapshot,
  Mermaid diagram, README and demo expectations move from 19 to 22
  edges, and the deterministic-walk count rises from 200 to 2000
  walks (the first PAID walk with seed 20261005 lands at walk 512
  now that EXPIRE is an exit from the late states). The test count
  rises by eight (2207 to 2215 tests).

- Strict payout webhook verification entry point (2026-11-26,
  backlog #1427): `verifyPayoutWebhookStrict(body, signature,
  secret, opts)` is the recommended receiver path — the legacy
  `verifyPayoutWebhook` with all three opt-in gates switched on by
  default in one call: `maxAgeMs` 300_000 (5 minutes, exported as
  `STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS`), `maxFutureSkewMs` 60_000
  (exported as `STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS`), and
  `requireEventId: true`. Each default is overridable per field (an
  explicit `maxAgeMs` of one hour accepts a 10-minute-old payload),
  an explicit `undefined` for a window field falls back to the strict
  default, and explicitly passing `maxAgeMs: undefined` together with
  `requireEventId: false` throws a caller configuration error, so
  strict cannot be quietly downgraded back to signature-only
  verification. The legacy `verifyPayoutWebhook()` defaults are
  untouched, the signature is still checked first, secret rotation
  via `{ secrets }` still composes, and the module header and README
  now point new receivers at the strict entry. The test count rises
  by sixteen (2191 to 2207 tests).

- CLI demo actor attribution enforcement segment (2026-11-22, backlog #1315):
  `src/demo.ts` shows the `requireActor` gate the way the payout
  gates are already shown: a default task publishes without an
  actor, an enforced task's actor-less PUBLISH is rejected with the
  pinned `actor required: …` error leaving state and history
  untouched, the same dispatch with actor "researcher" then
  succeeds and records it, a snapshot round-trip keeps the gate
  (the restored task rejects an actor-less ACCEPT the same way),
  and the restored task then accepts with actor "contributor"
  carried verbatim on its last history entry. The verdicts are
  exposed as the new `DemoResult` fields
  `requireActorDefaultTask`, `requireActorTask`,
  `requireActorError`, `requireActorStateAfterReject`,
  `requireActorHistoryLengthAfterReject`,
  `requireActorRestoredTask`, `requireActorRestoredError`,
  `requireActorRestoredStateAfterReject` and
  `requireActorRestoredHistoryLengthAfterReject`. The demo output
  grows by six lines (1121 to 1127) and the README demo section
  mentions the segment. The test count rises by one (1812 to
  1813 tests).

- CLI demo payout amount enforcement segment (2026-11-21, backlog #1314):
  `src/demo.ts` shows the `requirePayoutAmount` gate the way the
  payout reference gate is already shown: a default task settles
  without an amount, an enforced task's amount-less
  `PAYOUT_COMPLETE` is rejected with the pinned `payout amount
  required: …` error leaving state and history untouched, a
  snapshot round-trip keeps the gate (the restored task rejects an
  amount-less completion the same way), and the restored task then
  settles with the pinned `payoutAmount` 250 (an integer-cent
  amount, $250.00) carried verbatim on its last history entry.
  The verdicts are exposed as the new `DemoResult` fields
  `requirePayoutAmountDefaultTask`, `requirePayoutAmountTask`,
  `requirePayoutAmountError`, `requirePayoutAmountStateAfterReject`,
  `requirePayoutAmountHistoryLengthAfterReject`,
  `requirePayoutAmountPayoutAmount`, `requirePayoutAmountRestoredTask`
  and `requirePayoutAmountRestoredError`. The demo output grows by
  six lines (1115 to 1121) and the README demo section mentions
  the segment. The test count rises by one (1811 to 1812 tests).

- CLI demo outbox error-cap segment (2026-11-21, backlog #1306):
  `src/demo.ts` shows `truncateOutboxError` in the payout outbox
  segment: a fixed 1500-character failure error is truncated to
  exactly 1024 characters ending in the `…[truncated]` marker, a
  short error passes through verbatim, and a fresh outbox stores
  the capped form as the pair's `lastError` — the 1024 cap is now
  visible at record time, not only in the library docs. The
  verdicts are exposed as the new `DemoResult.outboxErrorTruncation`
  field. The demo output grows by five lines (1110 to 1115) and the
  README demo section mentions the segment. The test count rises by
  one (1810 to 1811 tests).

- `isSettlementComplete` benchmark row (2026-11-20, backlog #1282):
  `npm run bench` now measures the per-task settlement predicate on
  its own row — one timed pass is three calls over fixed fixtures:
  a complete PAID task (PAYOUT_COMPLETE with payoutRef
  "bench-pay-isc-01" and payoutAmount 100), a PAID task whose
  completion entry carries a payoutRef but no payoutAmount, and a
  non-PAID task carrying a quote — self-checked per iteration for
  the true / false / false verdicts, with the fixture shapes and
  verdicts also pinned once outside the timed loop. The README
  Benchmarks table gains the row and the hot-path count rises from
  118 to 119. Measured at ~257,129 ops/sec (3.89 µs/op) on Node
  v24.22.1, linux/x64.

- CLI demo settlement-complete verdict branch (2026-11-20, backlog
  #1279): `src/demo.ts` runs `isSettlementComplete()` over the
  same six screened tasks after the finance pass and prints all
  four verdicts — complete PAID (DEMO-001, DEMO-005), PAID missing
  a `payoutRef` (DEMO-004), PAID missing a `payoutAmount`
  (DEMO-096), not PAID (DEMO-002 EXPIRED, DEMO-003 REJECTED) —
  cross-checked in-process against `unreconciledPayouts()` (the
  complete tasks are absent from the screen, every PAID task the
  predicate rejects is in it), with the verdicts exposed as the new
  `DemoResult.settlementCompleteVerdicts` field. The demo output
  grows by nine lines (1101 to 1110) and the README demo section
  mentions the branch. The test count rises by two (1768 to 1770
  tests).

- Snapshot persistence for the three payout/actor gates
  `requirePayoutRef` / `requirePayoutAmount` / `requireActor`
  (2026-11-19, backlog #1257): `toJSON()` writes each gate `true`
  only when it is on, so a gate-off task's snapshot keeps its exact
  legacy shape; `fromJSON()` restores the gates (strict boolean
  validation, non-boolean values rejected) with explicit-opts-wins
  merge semantics mirroring the sibling escrow-state-machine-ts
  `fromJSON` merge table (backlog #1256), and a legacy snapshot
  without a gate field restores with that gate off. A task that
  opened with the gates on no longer silently loses them on a
  snapshot restore and accepts a reference-free, amount-free, or
  anonymous `PAYOUT_COMPLETE` it would previously have rejected.
  `diffTaskSnapshots` reports a gate flip as `payoutRefGateChanged` /
  `payoutAmountGateChanged` / `actorGateChanged` (absent field and
  explicit `false` are the same gate-off state), the signed snapshot
  envelope carries the gates under its MAC, and the README
  Persistence section documents the new fields and the override
  rule. The test count rises by sixteen (1689 to 1705 tests).

- Named settlement-complete predicate `isSettlementComplete(task)`
  (2026-11-18, backlog #1243): a task is settlement-complete exactly
  when it is `PAID` and its last `PAYOUT_COMPLETE` entry carries both
  a `payoutRef` and a `payoutAmount` (an amount of 0 still counts as
  recorded; a `PAID` task with no completion entry at all is not
  complete, matching the `unreconciledPayouts` screen). The two
  hand-written inline predicates in `unreconciledPayouts()` and
  `reconcilePayouts()` now call it, so the settlement screen has a
  single source of truth and the two helpers cannot drift apart;
  behaviour is unchanged. Exported from the package entry point, the
  README reconciliation section documents it, and the test count
  rises by ten (1653 to 1663 tests).

- `remainingOwed()` benchmark row (2026-11-30, backlog #1489): the
  per-task balance reader now has a measured row in `npm run bench`
  (66,420 ops/sec, 15.06 µs/op, Node v24.22.1 / AMD EPYC 9D25):
  one timed pass is four `remainingOwed` calls over a fixed 4-task
  set — an exactly-settled task (`{ quoted: 10000, paid: 10000,
  remaining: 0 }`), a partially-settled task (`{ quoted: 10000,
  paid: 8000, remaining: 2000 }`), a quoted-but-unpaid task and a
  settled-but-never-quoted task (both `undefined`) — self-checked
  per iteration against the hand-computed balances. The README
  Benchmarks table and introduction gain the row; no library code
  changes, no new tests (bench rows are not unit-tested by
  convention).

### Changed

- Type strictness: `tsconfig.json` enables `noUncheckedIndexedAccess`
  (2026-12-02, backlog #1533): every indexed access in `src/`,
  `bench/` and `test/` is now narrowed at the point the value is
  provably in range (loop bounds, length guards, fixed fixtures,
  post-dispatch history reads, modulo cursors) with a non-null
  assertion, or with an explicit guard where the value can genuinely
  be absent. Zero behaviour change: no runtime code path changed,
  `strict` and `exactOptionalPropertyTypes` untouched, test count
  unchanged (2413 tests). Mutation check: removing one narrowing
  makes `tsc --noEmit` fail.

### Fixed

- NDJSON import cross-checks the envelope `taskId` against the report's own `taskId` (2026-12-10, backlog #1651): `taskSettlementReportsFromNdjson` used to validate each side on its own, so a line whose envelope said task-A and whose report said task-B imported without complaint and a caller filing by the envelope `taskId` would silently attribute task-B's figures to task-A. A success line now throws `invalid ndjson: line N: envelope taskId "A" does not match report taskId "B"` after the existing shape and settlement-arithmetic checks, so the check costs nothing on the export path and a failure entry (`{ taskId, error }`, no report) is unaffected. The JSDoc honest-limit note is updated (the "does not cross-check" sentence is gone; escrow's NDJSON still keeps the old boundary — backlog #1652) and the README NDJSON paragraph gains the rule. `test/taskSettlementReportsNdjsonTaskIdCrossCheck.test.ts` (10 cases) pins the rejection naming the physical line and both ids, the rejection even when the figures add up, matching-pair import, failure-entry immunity, the library-built export round-trip, blank-line and CRLF line numbers, and the ordering (envelope check first, shape error before the cross-check). Mutation check: removing the cross-check in an isolated copy turns exactly 5 of the 10 new tests red (the five rejection cases; scratch deleted). Test counts 2655 -> 2665; README settlement section gains the cross-check sentence; no bench change.

- `approvalStatement` separator ambiguity (2026-12-03, backlog #1558): the canonical statement joins its fields with `:` (`dataquest-quorum:approve:<signerId>[:<statementContext>]`), but neither field was checked for `:` — `mod-1` + `x:y` and `mod-1:x` + `y` minted byte-identical statements, so one signature could be re-read as another signer's vote in another arbitration. `:` is now a reserved separator: `approvalStatement` throws `invalid approval statement: … must not contain ":"` for a `:` in either field, `createQuorum` fails fast at construction on a `:` signer id or `statementContext`, and `restoreQuorum` inherits the same bar through the restoring config; `approveSigned` reaches the same guard through `approvalStatement`. Legal statements are byte-identical (existing `task-042:approve` / `task-042:split` fixtures and docs move to `task-042-approve` / `task-042-split`). `test/approvalStatementSeparator.test.ts` (10 cases) pins both collision pairs refused, `:` at start/end/repeated, byte-identical legal statements (spaces, Unicode, `-`/`_` separators), the config-time and restore-time rejections, and the unchanged legal happy path. Mutation check: neutralizing the guard in an isolated copy turns the new tests red (scratch deleted). (2499 tests total.)

- `parsePayoutRetryAfter` now clamps its returned delay to the Node
  timer ceiling (2026-11-29, backlog #1471): a delay-seconds hint
  such as `"999999999999999999999"` used to parse to 1e21 ms with no
  upper bound, and a far-future HTTP-date had the same hazard — a
  value no `setTimeout` can arm, since anything over `2^31 - 1` ms
  fires after ~1ms instead of waiting, so a direct caller arming the
  returned value would retry immediately into a retry storm. Both
  branches now return at most `2^31 - 1` ms (~24.8 days) via the
  module's existing `clampTimerMs`, matching its own timer discipline
  for backoffs, timeouts, and deadlines; ordinary hints are unchanged.
  `test/parsePayoutRetryAfterClamp.test.ts` (4 cases) pins the huge
  hint, the ceiling boundary (2147483.647 s passes through,
  2147483.648 s clamps), the far-future HTTP-date, and the unchanged
  ordinary values. The test count rises by four (2262 to 2266 tests).

- Payout webhook signing now canonicalizes with sorted keys
  (2026-11-29, backlog #1465): `canonicalJson` was a bare
  `JSON.stringify`, i.e. insertion order, so a receiver that rebuilt
  the payload object in a different key order (a `JSON.parse` plus
  respread, or a field-by-field rebuild) produced different bytes and
  failed verification despite identical semantics — a false
  rejection. The signer now sorts object keys recursively (arrays
  keep their order; non-finite numbers and `undefined` values are
  refused rather than silently normalized), mirroring the dedupe
  snapshot canonicalizer, and the built payload literal is
  constructed in that same sorted order, so `JSON.stringify` of a
  built payload is still exactly the signed bytes. The wire format
  changes (sorted instead of literal order): raw bytes captured
  before this change no longer verify against signatures minted
  after it. `test/payoutWebhookCanonicalKeyOrder.test.ts` (10 cases)
  pins the fix — reordered-object and nested-reorder verification,
  the old wire bytes failing, tamper rejection, array-order
  sensitivity, non-finite/`undefined` fail-closed, and the delivered
  body being exactly the canonical signed bytes — and the two
  hand-signed freshness fixtures now declare their bodies in
  canonical order. The test count rises by ten (2250 to 2260 tests).

- `buildPayoutWebhook` now derives its default `eventId` deterministically
  from the settlement evidence (2026-11-26, backlog #1426): the default was
  `crypto.randomUUID()`, so two independent builds of the same PAID task
  produced two legitimately signed webhooks with different `eventId`s for
  one payout, and a receiver deduplicating on `eventId` (via the included
  `PayoutEventDedupe`) accepted both. The default is now
  `payout-<taskId>-<completionSeq>-<hash-prefix>` from the `PAYOUT_COMPLETE`
  entry's `seq` and audit-chain `hash` — rebuilding the same settlement
  reuses its `eventId` (and, with a fixed `now`, its signature), while a
  different task or a different completion entry gets a different id; `at`
  stays the build time. A task with no `PAYOUT_COMPLETE` entry keeps the
  random fallback (defensive: unreachable through dispatch/fromJSON/
  fromHistory), an explicit `eventId` still overrides, and a 256-character
  task id falls back to a fixed-length `payout-<sha256-digest>` form instead
  of truncating past the 256-character cap. `buildPayoutWebhooks` without a
  factory now reissues the same ids across rebuilds (the duplicate-taskId
  guard and the factory-conflict guard are unchanged). The test count
  rises by ten (2181 to 2191 tests).

- Dispatch idempotency keys are now bound to the dispatch they first executed
  (2026-11-26, backlog #1424): `_idempotencyKeys` was a bare `Set<string>`,
  so a key consumed by `PUBLISH` would silently no-op a later
  `PAYOUT_COMPLETE` replayed under the same key — the caller would believe
  the payout dispatch had happened. Each consumed key now carries a
  fingerprint (`IdempotencyFingerprint`: event + actor + payoutRef +
  payoutAmount + quotedAmount; `at`, `expectedSeq`, and `note` are
  deliberately excluded — a legitimate retry may carry a fresh timestamp
  or seq, and a note is annotation, not payment identity). A repeat with
  the same event and payload is still a full no-op; the same key under a
  different event, actor, or payout amount/reference throws
  `dispatch conflict: idempotency key "<key>" was already used for
  <event>, got <event>` before any transition/RBAC/budget check, with no
  mutation and no key re-consumed. The fingerprint rides in the snapshot
  as `idempotencyKeyFingerprints` (the bare `idempotencyKeys` list stays
  for backward compatibility), restored through strict validation — a
  fingerprint naming an unknown event, or a key the snapshot never
  consumed, is rejected — and `fromHistory()` can re-attach it via the
  new `TaskLifecycleOptions.idempotencyKeyFingerprints` (every record key
  must name a seeded key). Legacy bare keys (seeded, or restored from a
  pre-fingerprint snapshot) keep the old any-event no-op; the binding is
  recorded where the dispatch happened, never invented afterwards.
  `diffTaskSnapshots` reports a fingerprint change through
  `idempotencyKeysChanged` even when the key set is identical, and the
  demo's DEMO-026 segment and the bench's cross-event probe now show the
  conflict instead of the old cross-event dedupe. Fourteen new tests in
  `test/idempotencyKeyFingerprint.test.ts` pin the binding (same-dispatch
  no-op, cross-event/actor/amount/ref/quote conflicts, `at`/`note`
  exclusion, conflict-before-RBAC ordering, failed-dispatch reuse,
  snapshot round-trip and legacy restore, snapshot validation,
  `fromHistory` bare and fingerprinted forms, seeded legacy keys, diff
  reporting, stale-`expectedSeq`-first). Eight older files are re-pinned
  to the new contract: the cross-event expectations in
  `idempotencyKey`, `idempotencyKeySnapshot`, `demo`,
  `taskLifecycleSignedSnapshot` and `payoutWebhookExpectedSeq`, the
  hand-edited snapshots in `diffTaskSnapshotsIdempotencyKeys` and
  `snapshotUnknownFields`, and the bench cross-event probe. A mutation
  check (forcing the fingerprint comparison to always match) turns the
  conflict tests red, and storing no fingerprint at dispatch turns the
  binding tests red. The test count rises by fourteen (2152 to 2166
  tests).

- `toMinorUnits` now rejects amounts past the safe-integer ceiling
  (2026-11-26, backlog #1423): the converter only checked
  finiteness, so `toMinorUnits(90071992547409.93)` silently returned
  `9007199254740994` cents — past `Number.MAX_SAFE_INTEGER`, a value
  no integer-cent sum can represent exactly. The live `dispatch()`
  round-trip gate could not catch it either
  (`9007199254740994 / 100 === 90071992547409.93` in double
  arithmetic), so a live task could hold it; and two individually
  safe entries could add up to a wrong-but-finite batch total, which
  `summarizeTaskSettlements` then handed to renderers whose own
  shape check rejects non-safe integers — while the sibling
  converter `parseMinorUnits` already threw past the same ceiling.
  The converter now throws `minor units conversion overflowed: …
  exceeds Number.MAX_SAFE_INTEGER in minor units` for a non-safe
  result, and `totalPaidOut`, `totalQuoted`,
  `summarizeTaskSettlements` (including `gap` and
  `unquotedPaidTotal`) and the `reconcilePayouts` shared-ref sum
  check `Number.isSafeInteger` after every addition, so an
  accumulation-only overflow throws their own overflow error
  instead of returning a rounded total. Legacy acceptance is
  deliberately unchanged: an old snapshot carrying the amount still
  restores; only converting or summing it fails, loudly. Eleven new
  tests in `test/toMinorUnitsSafeInteger.test.ts` pin the rejection
  (including the adjacent `90071992547409.92` boundary and the
  negative mirror), the safe side (`90071992547409.91` →
  `9007199254740990` cents, one below the ceiling — the backlog's
  "exactly MAX_SAFE_INTEGER" parenthetical was off by a cent, the
  boundary is the safe range itself), the dispatch rejections with
  no history residue and an unconsumed idempotency key, the legacy
  restore-then-fail-loudly split, the accumulation-only overflow
  across all four readers, the `unquotedPaidTotal` path, a summary
  landing exactly on `MAX_SAFE_INTEGER` still rendering as CSV and
  JSON, and the shared-ref sum overflow. Four older files are
  re-pinned to the new contract: the finite-only `1e15` → `1e17`
  and `1.7e306` assertions in `toMinorUnitsDecimal`,
  `toMinorUnitsFinite`, `totalPaidOutOverflow` and `totalQuoted`
  now throw (or, for the sums, use `1e13` majors), since #1423
  supersedes the #844 finite-only contract. A mutation check
  (disabling the converter guard) turns eight of the new and
  re-pinned tests red; disabling the `totalPaidOut` guards turns
  both accumulation tests red. The test count rises by eleven
  (2141 to 2152 tests).

- `stateAt` / `stateAtFromHistory` now reject non-canonical date
  strings (2026-11-25, backlog #1408): a string query time must
  already be canonical ISO-8601 (the `toISOString()` form,
  `YYYY-MM-DDTHH:mm:ss.sssZ`) — the same bar `parseHistory`
  applies to stored entry timestamps and `resolveWatchdogAt`
  applies to a watchdog pin. `Date.parse` spellings such as a
  date-only string, a missing-milliseconds or missing-`Z` form, an
  offset form, or a locale spelling used to be accepted and are now
  rejected with the named error `invalid stateAt time: expected a
  canonical ISO-8601 string or a valid Date, got <value>`, before
  any history is read; the same instant written in a different
  spelling is rejected, not normalized. `Date` inputs and canonical
  strings answer unchanged. Seven new tests in
  `test/stateAtCanonicalIso.test.ts` pin the rejected corpus, the
  exact error wording, boundary answers, and `Date`/string
  agreement; a mutation check (reverting the string check to plain
  `Date.parse`) turns four of the seven red. The test count rises
  by seven (2134 to 2141 tests).

- `retryPayoutWebhookOutbox` no longer aborts the whole round when
  `deliverOne` resolves to a non-boolean (2026-11-25, backlog
  #1407): a misshapen return used to throw out of the per-pair
  worker, reject the runner's `Promise.all`, and kill the run with
  no summary — the remaining pairs were never attempted. The
  return is now recorded as a failed attempt for that pair only,
  with the named error `retryPayoutWebhookOutbox: deliverOne must
  resolve to a boolean, got <typeof>`, and the run continues; the
  failure counts toward the dead letter like any other, and the
  pair stays pending for a later round. The summary's `attempted`
  still counts every `deliverOne` call made. Six new tests in
  `test/payoutWebhookOutboxRetry.test.ts` replace the old
  throw-locking test: the run continues and the named error is
  recorded, each non-boolean shape (`undefined`, `null`, `42`,
  `"yes"`, `{}`) records its own `typeof`, the failure
  dead-letters at `maxAttempts`, the pair can succeed on a later
  round, the worker pool does not reject under concurrency, and a
  mixed round (non-boolean, throw, `false`, `true`) completes with
  every outcome recorded; the test count rises by five (2129 to
  2134 tests).

- `actOnStaleTasks` with an omitted `at` now stamps the screening
  `now` instead of the wall clock (2026-11-25, backlog #1406): the
  sibling `expireOverdueTasks` already pins an omitted `at` to the
  screening `now` (the #552 semantic), but the stale-task executor
  passed no `at` to its default ABANDON dispatch, so the audit entry
  carried a fresh wall-clock read — a caller replaying a batch at a
  fixed `now` (probe: screening 2026-10-06, wall clock 2026-11-25)
  got audit entries ~50 days after the screening decision. The pin
  is now resolved after screening (`resolveWatchdogAt(at)` still
  fails fast on a bad pin first, `staleTasks()` still validates
  `now`), so an invalid `now` still reports `invalid now: …` rather
  than a bare RangeError; an explicit `at` pin still wins, and a
  custom action still manages its own timestamps. New
  `test/actOnStaleAtDefaultsToNow.test.ts` (8 tests) pins the
  screening-`now` stamp, both explicit-pin shapes, the identical
  stamp across a batch, the default-`now` window, replay
  determinism, the named invalid-`now` error, and the custom-action
  contract; the README watchdog section now states the #552
  semantic, and the test count rises by eight (2121 to 2129
  tests).

- `toMinorUnits` rounds half-cent ties half away from zero instead
  of following `Math.round` toward +Infinity (2026-11-25, backlog
  #1405): the decimal-exact converter #1404 shipped kept
  `Math.round`'s tie rule, so a positive tie rounded up in magnitude
  (`10.005` → `1001`) while the matching negative tie rounded toward
  zero (`-10.005` → `-1000`) — a payout and its refund differed by a
  cent, and the negative side disagreed with the round-half-up rule
  every payments reader expects. The tie test in `decimalMinorUnits`
  is now sign-independent (`twiceRemainder >= divisor` for both
  signs), so `-10.005` → `-1001`, `-0.005` → `-1`, `-0.125` → `-13`,
  and `toMinorUnits(-x) === -toMinorUnits(x)` for every finite `x`.
  Positive ties, non-tie rounding, overflow rejection, and the
  always-`0` zero result are unchanged; the JSDoc on
  `decimalMinorUnits` and `toMinorUnits` now states the half-away-
  from-zero rule, and the old `Math.round` tie pins are updated to
  it. New `test/toMinorUnitsHalfCent.test.ts` (6 tests) pins both
  half-cent boundaries, the just-below/just-above neighbours,
  sign symmetry, typical-amount regression, and agreement with the
  `parseMinorUnits` / `formatMinorUnits` paths.

- `toMinorUnits` converts through decimal-exact integer arithmetic
  instead of `Math.round(amount * 100)` (2026-11-25, backlog #1404):
  the old path read the binary double, so `1.005 * 100` came out
  `100.49999999999999` and rounded down to `100` cents, `37.785`
  lost a cent the same way (`3778` instead of `3779`), and large
  amounts could drift by tens of cents (`90071992547409.9` converted
  to `9007199254740906`). The converter now parses the shortest
  decimal that round-trips to the amount (`String(amount)`) and
  converts with `BigInt`, so `1.005` is exactly `101` cents and
  `19.99` exactly `1999`; ties follow `Math.round` (toward
  +Infinity: `10.005` → `1001`, `-10.005` → `-1000`), a zero result
  is always `0` (never `-0`), and the two overflow errors are
  unchanged. New `test/toMinorUnitsDecimal.test.ts` (7 tests,
  including a cross-check that every 2-decimal string converts to
  the same cents as `parseMinorUnits`); the stale comment in
  `test/minorUnits.test.ts` about the double sitting above the
  half-cent boundary is corrected. Mutation check: restoring the
  float path turns 5 of the 7 new tests red. The test count rises by
  seven (2108 to 2115 tests).

- `payoutAging` rejects a null / non-Date `now` with the named error
  `invalid now: expected a valid Date` (2026-11-25, backlog #1393):
  it used to read `now.getTime()` before any guard, so `null` or a
  non-Date died as a bare TypeError (`Cannot read properties of null
  (reading 'getTime')` / `now.getTime is not a function`) from deep
  inside the payout-aging path. It now carries its own front guard,
  word-for-word the same as `isOverdue` — the batch guard inherited
  from `unreconciledPayouts` (backlog #1342) never covered this leg,
  because `payoutAging` reads `now` before it calls
  `unreconciledPayouts(tasks)`, and #1342's inheritance claim only
  covered the batch leg. Guard order is `now` first, batch second,
  so a broken clock is never masked by a malformed batch; the JSDoc
  now says so explicitly. An invalid Date still throws the same
  named error, and valid-`now` bucketing is unchanged. A new test
  file (8 cases) pins the guard, the guard-before-batch ordering,
  and the unchanged bucketing; the test count rises by eight (2100
  to 2108 tests).

- `nextSlaDeadline`, `nextTaskDeadline`, `tasksApproachingDeadline`,
  and `staleTasks` reject a null / non-Date `now` with the named
  error `invalid now: expected a valid Date` (2026-11-24, backlog
  #1390): all four read `now.getTime()` directly and only checked
  the result with `Number.isFinite`, which catches an invalid Date
  but not `null` or a non-Date — those died as a bare TypeError
  (`Cannot read properties of null (reading 'getTime')` /
  `now.getTime is not a function`) from deep inside the scheduler /
  watchdog path. Each now uses the same front guard as `isOverdue`
  / `expiredTasks` (`!(now instanceof Date) ||
  Number.isNaN(now.getTime())`), placed after the existing
  parameter checks (batch guard, `withinMs`, budget) and before any
  deadline or dwell time is read, so a broken watchdog clock fails
  loudly instead of silently reporting "nothing overdue" or
  returning `undefined`. Four new test files (24 cases) pin the
  guard, the unchanged valid-`now` selections, the guard-before-read
  ordering, and the unchanged batch / `withinMs` / budget ordering;
  the test count rises by twenty-four (2076 to 2100 tests).

- `parsePayoutRetryAfter` rejects a non-string value with a named error
  (2026-11-24, backlog #1387): the parser only handled `null` /
  `undefined` (returning `undefined`) and then called `value.trim()`
  directly, so a number, boolean, object, or bigint died as a bare
  `TypeError: value.trim is not a function` from deep inside retry
  scheduling. It now throws
  `parsePayoutRetryAfter: value must be a string, got …` before any
  parsing — a non-string can never be a `Retry-After` header value, so
  it is a caller type error, not an absent hint; silently returning
  `undefined` would have disguised it as "no hint" and rerouted the
  retry onto exponential backoff. The `got` value is rendered
  `JSON.stringify`-style (objects and arrays shown without expanding
  them), with a `typeof` fallback for bigint and circular structures
  so the guard itself never throws a `TypeError`. `null` / `undefined`
  still return `undefined`, and all legal string values (delay-seconds,
  HTTP-dates, signed and garbage strings) are unchanged; the `nowMs`
  guard still runs first. Ten new tests in
  `test/parsePayoutRetryAfterShape.test.ts`, including a mutation check
  (guard disabled → the six non-string cases go red, the four legal
  cases stay green) and a bench pin outside the timed loop; the test
  count rises by ten (2066 to 2076 tests).

- `isTerminal` rejects null/unknown states with a named error
  (2026-11-24, backlog #1384): the terminal-state check read
  `TERMINAL.has(state)` with no state guard, so `null`, a number,
  or a mistyped state (`"x"`, `"PAIDD"`, `"paid"`) silently returned
  `false` — "not terminal" — the last fail-open hole in the
  `transition` (#1365) / `allowedEvents` (#1367) family, where a
  watchdog or UI gate could treat a task as still actionable. It
  now throws `invalid isTerminal: unknown state …` before the
  lookup, with the offending value spelled out (strings quoted);
  the guard uses `Object.hasOwn`, so prototype-chain names
  (`"toString"`, `"constructor"`) are rejected as unknown states
  instead of being read off `Object.prototype`. Legal states are
  unchanged (PAID / ABANDONED / EXPIRED terminal, the other ten
  not); the instance getter already delegates to the pure function,
  so its behaviour is unchanged. Nine new tests in
  `test/isTerminalShape.test.ts`, including a mutation check (guard
  disabled → the five illegal-input cases go red, the four legal
  cases stay green) and a cross-check that the terminal set equals
  the states with no outgoing edges in `transitionTable()`; the test
  count rises by nine (2057 to 2066 tests).

- `isOverdue` rejects a non-`TaskLifecycle` task with a named error
  (2026-11-24, backlog #1371): the single-task read path was the
  last hole the batch guard (#1342) did not cover — a direct
  `isOverdue(null)` died as a bare `TypeError` (`Cannot read
  properties of null (reading 'getSlaDeadline')`), and a shape-only
  stand-in would die the same way at the method call. It now throws
  `invalid isOverdue: task must be a TaskLifecycle, got …` before
  the `now` check (matching the batch selectors' guard order), via
  the new single form `assertTaskInstance` of the shared
  `instanceof` guard; a real task with an invalid `now` still throws
  `invalid now: expected a valid Date`, and overdue / boundary /
  terminal / no-deadline answers are unchanged. Eight new tests in
  `test/isOverdueShape.test.ts`, including a mutation check (guard
  removed → the four guard cases go red); the test count rises by
  eight (2049 to 2057 tests).

- `allowedEvents` rejects null/unknown states with a named error
  (2026-11-24, backlog #1367): the UI-gating helper read
  `Object.keys(TRANSITIONS[state])` with no state guard, so `null`
  died as a bare `TypeError` (`Cannot convert undefined or null to
  object`) and a mistyped state (`"x"`, `42`, `"draft"`) the same.
  It now throws `invalid allowedEvents: unknown state …` before the
  lookup, with the offending value spelled out (strings quoted);
  legal states return the same event lists as before (13 states,
  terminal states return an empty array). The guard uses
  `Object.hasOwn`, so prototype-chain names (`"toString"`,
  `"constructor"`) are rejected as unknown states instead of being
  read off `Object.prototype`. Nine new tests in
  `test/allowedEventsShape.test.ts`; the escrow mirror is backlog
  #1366.

- `transition` rejects null/unknown states with a named error
  (2026-11-24, backlog #1365): the pure transition function read
  `TRANSITIONS[state][event]` with no state guard, so `null` died as
  a bare `TypeError` (`Cannot read properties of undefined (reading
  'PUBLISH')`) and a mistyped state (`"x"`, `42`, `"draft"`) the
  same. It now throws `invalid transition: unknown state …` before
  the lookup, with the offending value spelled out (strings quoted);
  a valid state with an illegal event keeps the existing
  `invalid transition: <event> from <state>` error, including
  terminal states, which have no outgoing edges. The guard uses
  `Object.hasOwn`, so prototype-chain names (`"toString"`,
  `"constructor"`) are rejected as unknown states instead of being
  read off `Object.prototype`. Nine new tests in
  `test/transitionShape.test.ts`; the escrow mirror lands in the
  same commit series (backlog #1365).

- `truncateOutboxError` rejects non-string input with a named error
  (2026-11-24, backlog #1364): the helper read `.length`/`.slice`
  with no type guard, so `null` died as a bare `TypeError`
  (`Cannot read properties of null (reading 'length')`) and a number
  or object as `error.slice is not a function`. It now throws
  `truncateOutboxError: error must be a string, got …` (null reported
  as `null`, other values by `typeof`) before any length check;
  truncation semantics (cap, marker, identity at or under the cap)
  are unchanged. Eight new tests in
  `test/truncateOutboxErrorShape.test.ts`; `recordAttempt()` already
  guarded `attempt.error` itself
  (`PayoutWebhookOutbox: error must be a string`), now pinned by a
  test that also asserts nothing is recorded.

- Batch settlement and SLA readers reject malformed batches instead
  of dying as a bare `TypeError` (2026-11-24, backlog #1363): the
  last four unguarded batch readers — `nextSlaDeadline()` /
  `nextTaskDeadline()` / `tasksByState()` /
  `summarizeTaskSettlements()` — iterated their batch with no array
  check at all, so a `null` batch died as `tasks is not iterable`
  (the first three) or `reading 'filter'` (`tasksByState`), and a
  `[null]` batch died reading `isTerminal`, `state`, or `id` one
  step in. The deadline readers and `tasksByState` now fail fast
  through the shared `assertTaskInstanceBatch` guard (backlog
  #1342): they read `isTerminal` and call `getSlaDeadline()`, and
  `tasksByState` is held to the same strength as `expiredTasks`,
  so a shape-only stand-in is rejected by all three. The summary
  now fails fast through the shared shape guard `assertTaskBatch`
  (backlog #1341): it reads only `id`, `state`, and `history`, and
  `payoutMismatch` shape-guards each PAID task the same way, so
  the #893 defensive stand-in — a PAID task with no
  `PAYOUT_COMPLETE` entry at all — keeps passing. In all four the
  guard runs before any secondary validation (`now`, the state,
  the duplicate-id scan), so a malformed batch is never masked by
  another bad value. The test count rises by twenty-one (2002 to
  2023 tests).

- `isSettlementComplete` rejects malformed tasks and history entries
  instead of dying as a bare `TypeError` (2026-11-24, backlog #1362):
  the settlement-complete predicate read `task.state` and walked
  `task.history` with no shape check at all, so a `null` task died
  reading `state` and a PAID hand-built stand-in carrying a `null`
  history entry died reading `event` — the same bare-`TypeError`
  hole the batch settlement readers had already closed for their
  batch entries (#1337/#1341/#1342), while the predicate's own
  entry scan was left open. The predicate now fails fast through
  the shared single-task shape guard `assertTask` (string `id`,
  string `state`, array `history`, the same guard `payoutMismatch`
  uses), and a non-object history entry throws naming its index
  (`invalid isSettlementComplete: entry[N]: …`), the `entry[N]`
  convention `verifyHistoryChain` uses (#1339). The guard is a
  shape check, not `instanceof TaskLifecycle`, so the #893
  defensive stand-in — a PAID task with no `PAYOUT_COMPLETE` entry
  at all — still returns false. `unreconciledPayouts` and
  `reconcilePayouts` inherit both guards through the shared
  predicate: their own batch guards check only the task shape, and
  the entry scan here is the one place the history is walked. The
  test count rises by fourteen (1988 to 2002 tests).

- Single-axis batch selectors reject malformed batches instead of
  dying as a bare `TypeError` (2026-11-23, backlog #1350): the
  remaining five selectors from backlog #1342 —
  `tasksByPayoutRef()` / `tasksByActor()` / `tasksByEvent()` /
  `tasksApproachingDeadline()` / `staleTasks()` — validated only
  their secondary parameters, so a `null` batch died as `reading
  'filter'` and a `[null]` batch died reading `history` (the first
  three) or `isTerminal` (the last two). The first three now fail
  fast through the shared shape guard `assertTaskBatch` (backlog
  #1341): they read only `state` and `history`, so the #893
  defensive stand-in — a PAID task with no `PAYOUT_COMPLETE` entry
  at all — keeps passing. The last two fail fast through the shared
  `assertTaskInstanceBatch` guard (backlog #1342): they read
  `isTerminal` and `getSlaDeadline()`, which only a real task
  guarantees, so a shape-only stand-in is rejected. In all five the
  guard runs before any secondary-parameter validation, so a
  malformed batch is never masked by a bad filter value. The test
  count rises by fifteen (1973 to 1988 tests).

- Delivery timers obey the Node `setTimeout` ceiling (2026-11-23,
  backlog #1345, mirroring escrow #1326): Node stores timer delays
  in a 32-bit signed integer, so a wait past `2^31 - 1` ms (~24.8
  days) warns and fires after 1ms — and an ordinary configuration
  grows past it (`backoffMs: 60_000` with 18 attempts reaches
  3,932,160,000ms, turning a ~45-day backoff into an immediate
  retry). `src/settlementWebhook.ts` now clamps every armed wait
  to the ceiling with the shared `clampTimerMs` helper: the
  delivery-loop backoff (clamped in `sleepWithSignal`, the single
  choke point, so injected recording sleeps observe the capped
  schedule — including a 429 `Retry-After` hint already capped to
  `maxRetryDelayMs`), the default sleep's own timer, the
  per-attempt timeout in `postOnce`, the fan-out
  `overallDeadlineMs` timer, and the outbox runner's
  between-rounds sleep (clamped at its call site, because an
  injected sleep bypasses `sleepWithSignal`). Small waits pass
  through unchanged, and timeout/deadline error text still reports
  the configured value — only the armed timer is capped. The
  `backoffMs` / `timeoutMs` / `maxRetryDelayMs` /
  `overallDeadlineMs` JSDoc and the README retry-policy section
  document the ceiling. The test count rises by seven (1966 to
  1973 tests).

- Batch selectors reject malformed batches instead of dying as a
  bare `TypeError` or silently passing a `null` through (2026-11-23,
  backlog #1342): `unreconciledPayouts()` / `expiredTasks()` /
  `tasksByFilters()` validated only their secondary parameters, so a
  `null` batch died as `reading 'filter'`, a `[null]` batch died
  reading `state` (or `getSlaDeadline`, inside `isOverdue`), and
  worse, `tasksByFilters([null], {})` silently returned `[null]`
  when no filter axis was set. `expiredTasks()` and
  `tasksByFilters()` now fail fast through the shared
  `assertTaskInstanceBatch` guard — an `instanceof TaskLifecycle`
  check, following escrow's `assertEscrowBatch` (backlog #1340),
  because the selectors read `isTerminal` and `getSlaDeadline()`,
  which only a real task guarantees; a non-array batch throws
  `invalid <fn>: tasks must be an array, got …`, a non-task entry
  throws naming its index, and the guard runs before any
  filter-parameter validation, so a malformed batch is never masked
  by a bad filter value. `unreconciledPayouts()` instead uses the
  shape guard `assertTaskBatch` (backlog #1341): it reads only
  `state` and `history`, and the #893 defensive stand-in — a PAID
  task with no `PAYOUT_COMPLETE` entry at all — flows through it,
  so a shape-only stand-in still reads. `payoutAging()` and
  `expireOverdueTasks()` inherit the guard through the selector they
  call, with no duplicate guard of their own. The test count rises
  by sixteen (1950 to 1966 tests).

- Settlement read helpers reject malformed inputs instead of dying
  as a bare `TypeError` or silently answering (2026-11-23, backlog
  #1341): `totalPaidOut()` / `totalQuoted()` iterated their batch
  with no shape check, so `null` died as `tasks is not iterable`,
  a `null` entry died reading `state`, and worse, a string batch
  iterated its characters and silently answered 0 ("zero paid out"
  / "zero quoted"); `payoutMismatch()` dereferenced its task the
  same way, so `null` died reading `state` and a plain `{}` silently
  answered `undefined` — the same answer a genuinely un-mismatched
  task gives. All three now fail fast through the shared
  `assertTaskBatch` / `assertTask` guards: a non-array batch throws
  `invalid <fn>: tasks must be an array`, a non-task entry throws
  naming its index, and a malformed single task throws
  `invalid payoutMismatch: task must be a TaskLifecycle`. The guard
  is a shape check — a string `id`, a string `state`, and an array
  `history` — not `instanceof TaskLifecycle`, following
  `reconcilePayouts` (backlog #1337), so a defensive stand-in
  shaped like a task (backlog #893) still reads. The batch form
  `mismatchedPayouts()` carries the same guard as a same-family
  sibling: without it a non-array batch died as a bare `filter`
  TypeError while its entries were already guarded one level down.
  Legal batches keep exactly their old figures. New
  `test/settlementReadShape.test.ts` (20 cases, including the
  string-batch silent-0 and `{}` silent-`undefined` probes, the
  stand-ins still passing, and the `mismatchedPayouts` sibling),
  and the test count rises by twenty (1930 to 1950 tests).

- `verifyHistoryChain` rejects non-array histories and non-object
  entries instead of dying as a bare `TypeError` (2026-11-23,
  backlog #1339): the boolean verifier delegated straight to
  `findFirstChainBreak`, which dereferenced `history.length` and
  `history.map` with no shape check — while its sibling
  `parseHistory` throws `invalid history: history must be an array`
  and `replay` inherits that guard, so the verifier was the only
  history entry point without one. `verifyHistoryChain(null)` died
  as `TypeError: Cannot read properties of null (reading 'length')`,
  and worse, `verifyHistoryChain(["x"])` silently returned `true`:
  a string entry carries no hash fields, so the walk read it as a
  fully hashless legacy history. The verifier now throws in the same
  words as `parseHistory` — a non-array history throws
  `invalid history: history must be an array`, a non-object entry
  throws `invalid history: entry[N]: entry must be an object`
  naming the first offending index — checked in the same order as
  `parseHistory` (the `auditSecret` configuration error first, then
  the shape guards). A well-shaped history whose chain is broken
  still returns `false`, never throws. New
  `test/verifyHistoryChainShape.test.ts` (17 cases, including the
  string-entry silent-`true` case and the secret-error-first
  precedence), and the test count rises by seventeen (1913 to 1930
  tests).

- `reconcilePayouts` rejects malformed task entries and non-array
  inputs (2026-11-23, backlog #1337): the duplicate-task pre-scan
  used to dereference `task.id` with no guard, while the ledger side
  of the same function validates strictly — so `reconcilePayouts([null], [])`
  died as a bare `TypeError`, a string tasks value silently returned
  five empty groups (each character read as a task with
  `id === undefined` / `state === undefined`), and a plain object
  with a string id slipped through the same way, landing in no group
  at all. The batch must now be an array (`tasks must be an array` /
  `ledger must be an array`), and every entry must be a task-shaped
  object — a string `id`, a string `state`, and an array `history` —
  or it throws naming the first offending index, before the
  duplicate-id scan and before any ledger validation (so the task
  error is the one the caller sees even when the ledger is also
  malformed, the precedence the duplicate-task check already had).
  The guard is deliberately a shape check, not `instanceof
  TaskLifecycle`: the first attempt at this item used `instanceof`
  and broke the three `payoutAgingReconcileConsistency` tests, which
  deliberately pass a plain-object defensive stand-in (a PAID task
  with no `PAYOUT_COMPLETE` entry at all, backlog #893) — the shape
  the function actually reads is the contract, and the stand-in
  keeps reconciling into `unreconciled`. New
  `test/reconcilePayoutsTaskShape.test.ts` (14 cases, including the
  stand-in still passing), and the test count rises by fourteen
  (1899 to 1913 tests).

- `isOverdue` / `expiredTasks` fail fast on an invalid `now`
  (2026-11-22, backlog #1334, overturning #1248's silent-empty
  decision to align with escrow #1259): `isOverdue` used to read
  `now` with no validation, so an invalid Date silently answered
  `false` ("nothing overdue") and a non-Date died as a bare
  `TypeError` from `now.getTime()` — while every other `now` entry
  in the file (`tasksApproachingDeadline`, `staleTasks`,
  `nextSlaDeadline`, `nextTaskDeadline`, `payoutAging`, the
  `overdue` axis of `tasksByFilters`) already threw
  `invalid now: expected a valid Date`. The guard
  (`!(now instanceof Date) || Number.isNaN(now.getTime())`, escrow
  #1259's exact shape) now sits at the top of `isOverdue` — the
  single funnel `expiredTasks`, the `tasksByFilters` overdue axis
  and `expireOverdueTasks` all read through — and is checked again
  at the top of `expiredTasks` itself, because an empty batch would
  otherwise never reach `isOverdue` through the filter. The
  `tasksByFilters` overdue pre-check takes the same guard shape, so
  a string `now` now throws the config error instead of a bare
  `TypeError`. `expireOverdueTasks` inherits the fail-fast through
  screening (live and dry run throw before any task is touched,
  even with an explicit `at` pin or an empty batch) and its pin
  resolution is now the unconditional `atOpt ?? now.toISOString()`
  — the pre-#1334 conditional pin existed only to keep a bare
  `RangeError` away by screening nothing, and the guard closes
  that hole instead. The #1248 decision is overturned deliberately:
  a watchdog that silently reports "nothing overdue" on a broken
  clock is a false-negative safety failure, and #1248's stated goal
  (never a bare RangeError) is preserved — the guard throws before
  any `toISOString()` runs. One correction to the item's acceptance:
  an explicit `undefined` `now` cannot throw, because the
  parameters carry a `new Date()` default — it falls back to the
  real clock, and the tests pin that behaviour instead. New
  `test/isOverdueInvalidNow.test.ts` (13 cases), the two invalid-now
  cases in `test/expireOverdueNowPin.test.ts` rewritten to the new
  contract, and the test count rises by thirteen (1886 to 1899
  tests).

- `retryPayoutWebhookOutbox` fails closed on a non-finite runner
  clock (2026-11-22, backlog #1333, mirror of the sibling escrow
  `retrySettlementWebhookOutbox` #1332): the runner used to check
  `opts.now` only as "is a function" and never inspect what it
  returned, so both failure paths called `clock()` inside
  `recordAttempt({ …, at: clock() })` and a `NaN`/`Infinity` clock
  threw "at must be a finite number" out of the per-pair worker,
  rejecting the runner's `Promise.all` and killing the whole
  multi-pair run with no summary while the pair stayed pending and
  unrecorded — exactly the deliveries that most need the ledger.
  The clock is now resolved once per round, before any pair in
  that round is delivered, mirroring `PayoutEventDedupe.resolveNow`
  (#1290): a non-finite reading throws
  `retryPayoutWebhookOutbox: now must return a finite number …`
  as a configuration error, and the resolved value stamps every
  attempt the round records. A clock that goes bad mid-run fails
  at the next round's boundary with earlier rounds' attempts kept;
  a dry run never reads the clock, and an empty pending list
  returns an empty summary without reading it. New
  `test/payoutWebhookOutboxRetryClock.test.ts` (10 cases), and the
  test count rises by ten (1876 to 1886 tests).

- Settlement-webhook entry points reject null/non-object inputs with
  a configuration error (2026-11-22, backlog #1330, the follow-up
  #1273 explicitly deferred): `buildPayoutWebhook`,
  `buildPayoutWebhooks`, `verifyPayoutWebhook`,
  `deliverPayoutWebhook`, `deliverPayoutWebhookToMany`,
  `retryPayoutWebhookOutbox`, and the `PayoutEventDedupe` /
  `PayoutWebhookOutbox` constructors (plus their `restore()` /
  `fromSnapshot()` / `restoreSignedSnapshot()` paths, which inherit
  the constructor guard) all read their `opts` — and, where
  applicable, `task`, `webhook`, or `attempt` — with no shape check,
  so a `null` in any of those positions died as a bare `TypeError`
  (`Cannot read properties of null (reading 'now' | 'secrets' |
  'timeoutMs' | 'maxRounds' | 'state' | 'payload' | 'ttlMs' |
  'maxAttempts')`, or `Cannot destructure property 'endpoint' of
  'attempt' as it is null`). A shared `assertOptionsObject` /
  `assertObjectInput` guard now throws `<caller>: opts must be an
  object` (or `…: task must be an object` / `…: webhook must be an
  object` / `…: attempt must be an object`) before any field is read,
  with zero fetch calls and zero state change; the batch build turns
  a `null` task into that task's `{ taskId: "unknown", error }` with
  the new text instead of the bare `TypeError`, and still builds the
  rest. `undefined` opts keeps meaning "defaults" everywhere. New
  `test/settlementWebhookNullInputs.test.ts` (24 cases) pins the
  shape, including the signed-restore fail-fast ordering; the test
  count rises by twenty-four (1852 to 1876 tests).

- `buildPayoutWebhook` rejects a non-string/Buffer signing secret
  with a configuration error (2026-11-22, backlog #1327, mirror of
  escrow #1272): `assertSecret` used to check only
  `secret.length === 0`, so a numeric secret slid past the length
  check and died inside `createHmac` as a bare `TypeError`, and
  `null`/`undefined` died reading `.length`. A wrong-type secret now
  throws `cannot build payout webhook: signing secret must be a
  string or Buffer` before any signing work; an empty string or
  Buffer still reports `must not be empty`. The batch build shares
  the guard (a wrong-type secret throws for the whole batch, zero
  webhooks) and the fan-out inherits it per endpoint through the
  single build (a bad endpoint secret fails only that endpoint,
  with the new message and zero fetch calls, while the other
  endpoints still deliver). New
  `test/buildPayoutWebhookSecretShape.test.ts` (13 cases) pins the
  shape; the test count rises by thirteen (1839 to 1852 tests).

- `summarizeTaskSettlements` rejects a duplicated task id
  (2026-11-22, backlog #1324, mirror of the sibling escrow #1268
  fix): the same task passed twice — the same object, or two objects
  sharing one id — used to be counted twice, doubling its quote and
  its settled amount in the totals. A repeated id now throws
  `invalid summarizeTaskSettlements: duplicate task "<id>"` before
  any figure is summed, and returns no summary. The check covers
  every task regardless of state, because even a non-`PAID`
  duplicate inflates the `tasks` count; it also runs before the
  overflow check, so a duplicated id is the error the caller sees
  even when the batch carries an overflowing amount. This matches
  the repo's own `reconcilePayouts` duplicate-task pre-scan
  (backlog #1253). New
  `test/summarizeTaskSettlementsDuplicates.test.ts` (8 cases) pins
  the same-object and same-id PAID duplicates, the non-`PAID`
  duplicates, the first-repeated-id naming, the distinct-tasks
  regression, the empty/single-task paths, and the
  duplicate-before-overflow ordering. Mutation check: removing the
  guard turns 6 of the 8 new tests red, reverted. The test count
  rises by eight (1831 to 1839 tests).

- `parsePayoutRetryAfter` fails closed on a non-finite `nowMs`
  (2026-11-22, backlog #1320, mirror of the sibling escrow #1319 fix):
  an HTTP-date branch `Math.max(0, when - NaN)` used to return NaN,
  which `retryDelayMs` passed through to `setTimeout(NaN)` — silently
  collapsing a server-prescribed 429 backoff into an immediate retry.
  A non-finite clock (NaN, Infinity, or a non-number) now throws a
  plain configuration `Error` naming `parsePayoutRetryAfter` and
  `nowMs`, before any parsing, so the delay-seconds path and an absent
  value fail closed too. New `test/parsePayoutRetryAfterClock.test.ts`
  (8 cases) pins the four hostile clocks, the delay-seconds and
  absent-value paths, and the finite-clock / default-clock regressions.
  Mutation check: removing the guard turns 6 of the 8 new tests red,
  reverted. The test count rises by eight (1823 to 1831 tests).

- `verifyPayoutWebhook` fails closed on a non-serializable object body
  (2026-11-22, backlog #1318, mirror of the sibling escrow #1317 fix):
  an object body holding a `BigInt` value, a circular reference, or a
  throwing `toJSON` used to escape `canonicalJson` (bare
  `JSON.stringify`) as an unhandled `TypeError` (or the rethrown
  `toJSON` error), breaking the documented never-throws promise.
  Serialization failure now returns `false` — such a body could never
  have produced a matching signature — while string bodies bypass
  serialization entirely and configuration errors (empty secrets and
  the like) still throw. The `verifyPayoutWebhook` JSDoc states the
  fail-closed rule. New
  `test/verifyPayoutWebhookNonSerializableBody.test.ts` (10 cases)
  pins the three hostile shapes, the malformed-signature and
  options-form paths, and the valid-object / string-body / config-error
  regressions. Mutation check: removing the guard turns 6 of the 10
  new tests red, reverted. The test count rises by ten
  (1813 to 1823 tests).

- `diffTaskSnapshots` shape-checks both snapshots first (2026-11-20,
  backlog #1294, mirror of the sibling escrow #1295 pattern):
  a new shared `assertTaskSnapshotShape(snapshot, tag)` runs the
  shape half of `parseSnapshot` / `parseHistory` — field whitelist,
  schema version, id, known state, array history, and per-entry
  shapes (unknown entry fields, positive-integer seq, known event
  and from/to states, canonical ISO `at`, actor/note/payoutRef/
  payoutAmount/quotedAmount/prevHash/hash shapes), plus
  `slaDeadlines`, budgets, role policy, idempotency keys, and the
  three payout/actor gates — before any comparison, with every
  failure prefixed `invalid snapshot diff:`. An unknown `state`
  used to be reported as a real transition, an unknown SLA key as
  a real deadline move, and a string `idempotencyKeys` was
  silently spread into a character set (so `"abc"` diffed equal
  to `["a", "b", "c"]`); a numeric `idempotencyKeys` threw a bare
  `TypeError`. Comparison-not-validation still holds past shape:
  transition legality, from/to continuity, timestamp order, seq
  numbering inside `a` itself, history/state consistency, and the
  hash chain are still not re-checked. New
  `test/taskSnapshotDiffShape.test.ts` (13 cases) pins the shape
  errors, the legal-compare regression, and the boundary (a broken
  chain and a state/history mismatch still diff, never throw).
  Mutation check: removing the two shape-assert calls turns 11 of
  the 13 new tests red, reverted. The test count rises by thirteen
  (1797 to 1810 tests).

- `PayoutEventDedupe` clock readings are now fail-closed on
  non-finite values (2026-11-20, backlog #1290, same contract as
  the sibling escrow `SettlementEventDedupe` #1289 and the rfc9421
  `ReplayCache` #1288): a new private `resolveNow(now?)` resolves
  an explicit `now` (for `has`) or the injected clock and throws a
  configuration `Error` when either is not a finite number of
  milliseconds since the epoch — `NaN` used to make every
  `t - prev < ttlMs` comparison false, so a recorded `eventId`
  looked expired and a retried payout webhook was re-admitted as
  a first sighting, silently switching replay protection off.
  `checkAndRecord`, `has`, `size`, `exportSnapshot`, and the
  `restore()` clock read all go through it (`prune` only ever
  receives an already-validated value, and the signed-snapshot
  restore's expiry check already validated its clock via
  `signedSnapshotRestoreNow`); a failed call leaves the store and
  the observability counters untouched. New
  `test/payoutEventDedupeClock.test.ts` (10 cases), test counts
  1787 -> 1797; stripping the guard turns 8 of the new tests red
  (mutation-checked).

- `parseHistory()` names the first entry where a broken hash chain
  fails (2026-11-20, backlog #1285): a tampered, deleted, or reordered
  log used to be rejected with one generic sentence ("history hash
  chain is broken …") that named no entry, so a 200-entry audit log
  gave the caller nowhere to look — and the NDJSON import could not
  retag it with a line number, unlike every structural error. The
  chain check now re-walks the chain on failure and reports
  `invalid history: entry[N]: history hash chain is broken (…) at
  entry seq <n>` at the first entry whose `prevHash` does not link or
  whose `hash` does not recompute; the mixed chained/hashless error
  names the first entry that breaks the first entry's pattern the same
  way. `verifyHistoryChain()` keeps its boolean contract — it now
  shares the same internal walk (`findFirstChainBreak`), so the
  verdict and the located break can never disagree. The `entry[N]`
  form is what lets `historyFromNdjson` retag the failure with its
  NDJSON line number with zero changes on the NDJSON side. The test
  count rises by seventeen (1770 to 1787 tests).

- `diffTaskSettlementsSummaries()` shape-checks both inputs first
  (2026-11-20, backlog #1276): the diff previously only checked
  that each input was an object and then read eight fields straight
  off it, so `diffTaskSettlementsSummaries({}, {})` returned `{}`
  — a false "no change" between two non-summaries — a missing
  field diffed as no move (`undefined === undefined`), and a `NaN`
  field reported a phantom move on every call. Both inputs now go
  through the shared shape check (all eight fields present, no
  unknown fields, every field a non-negative safe integer except
  `gap`), throwing
  `invalid task settlements summary diff: …` before any field
  compare. The comparison-not-validation contract is untouched:
  the gap identity and the cross-field consistencies are still
  not re-checked — a gap that disagrees with the totals, or a
  summary with `paid > tasks`, still diffs — via a new
  `checkConsistency: false` option on the shared checker, whose
  renderer/parser call sites keep the full check. The test count
  rises by twelve (1756 to 1768 tests).

- `buildPayoutWebhook()` / `verifyPayoutWebhook()` reject unknown
  options keys (2026-11-20, backlog #1273): both entry points read
  only their documented fields, so a typo'd key was silently
  dropped — a typo'd `requirePayoutAmout` left the "no reference, no
  notification" gate off while the caller believed it was on, and a
  typo'd `maxAge` left the replay window unset while the caller
  believed replays were bounded. An unknown key now throws a
  configuration error naming the key (`cannot build payout webhook:
  unknown option "<key>"` / `cannot verify payout webhook: unknown
  option "<key>"`) before any signing or verification work, with the
  scan first of all checks on both sides. The batch path inherits
  the check through the single build, and `null` / array options
  keep their previous behavior. The test count rises by sixteen
  (1740 to 1756 tests).

- Settlement summary shape check now rejects self-contradictory
  summaries (2026-11-20, backlog #1269): `assertSummaryShape`
  previously verified only per-field shape and the `gap ===
  quotedTotal - paidTotal` identity, so a hand-built summary such
  as `{ tasks: 3, paid: 5, mismatched: 9, unquotedPaid: 7,
  unquotedPaidTotal: 999 }` rendered and parsed as a plausible
  reconciliation document. The check now also enforces the four
  count/amount consistencies a real `summarizeTaskSettlements`
  output always satisfies — `paid <= tasks`, `mismatched <= paid`,
  `unquotedPaid <= paid`, `unquotedPaidTotal <= paidTotal` — at
  all four render/parse entry points, which share the check. The
  test count rises by fourteen (1726 to 1740 tests).

- `payoutMismatch()` compares in integer minor units (2026-11-19,
  backlog #1263): legacy sub-cent pairs (quoted 100.005 / paid
  100.004) used to report a delta-0 mismatch and broke the
  `summarizeTaskSettlements` gap identity; equality and delta now
  run through `toMinorUnits`, so same-cent pairs are no mismatch
  and a one-cent difference reports an exact +/-0.01 delta. The
  test count rises by eleven (1715 to 1726 tests).

- `reconcilePayouts()` rejects a ledger row whose `payoutAmount`
  carries sub-cent precision (2026-11-19, backlog #1260): the
  ledger side was only checked for a non-negative finite number,
  while `dispatch()` gates task-side amounts to integer minor
  units (backlog #558) — so the two pairing paths disagreed on
  the same row. A shared-ref ledger row of 199.996 was rounded by
  `toMinorUnits` to 20000 cents and matched a two-task 200.00
  batch total, while the single-task path compared raw floats
  and called the same row a mismatch. Ledger amounts now pass
  the same round-trip gate (`toMinorUnits(x) / 100 !== x`
  throws `invalid reconcilePayouts: ledger payoutAmount must be
  a minor-unit amount (at most 2 decimal places)`), checked
  before the duplicate-ref check, and the single-task
  comparison now runs in integer minor units like the shared-ref
  path. The test count rises by ten (1705 to 1715 tests).

- `dispatch()` rejects unknown `DispatchOptions` keys fail-closed
  (2026-11-19, backlog #1255): an unknown opts key throws
  `invalid dispatch options: unknown option "<key>"` before any
  field is read, so a typo'd `payoutref` can no longer silently
  drop the settlement-reconciliation anchor and a typo'd
  `quotedamount` can no longer silently drop the quote the payout
  is reconciled against. The scan runs after the `expectedSeq`
  guard (which stays first of all) and the opts-must-be-object
  check, before actor shape validation and the idempotency dedupe;
  a stale `expectedSeq` still reports its conflict first. The
  test count rises by nine (1680 to 1689 tests).

- `reconcilePayouts()` rejects duplicate task ids before pairing
  (2026-11-19, backlog #1253): a task id appearing twice in the
  batch throws (`duplicate task`), whether it is the same object
  passed twice or two objects sharing one id — counting one task
  twice would double the batch sum, so the batch is rejected
  before any pairing. The test count rises by eight (1672 to
  1680 tests).

- `expireOverdueTasks()` pins the screening `now` as the EXPIRE
  audit timestamp when no `at` is given (2026-11-19, backlog
  #1252): the omitted-pin default was the wall clock, so the same
  screening instant screened one batch at T and stamped it at
  T+ε, breaking deterministic replay — the demo had to pass an
  explicit `at` to work around it (#1248 noted the library default
  was a separate item; this is that item). The pin is now the
  screening `now` (the #552 semantic, mirrored from escrow's
  `expireOverdueEscrows`): every EXPIRE entry in the batch carries
  the same timestamp as the screening decision, an explicit `at`
  still wins, and the dry-run prediction uses the same resolved
  pin, so a rehearsal agrees with the live run about the clock
  check too — a task whose last entry sits after the screening
  `now` now fails per task instead of expiring with a
  wall-clock stamp earlier than its own history. An invalid `now`
  then screened nothing and never threw: the pin was only
  materialized when the batch was non-empty (escrow resolved the
  same expression unconditionally and did throw a bare RangeError
  on an invalid `now`; this executor kept the documented intent
  instead of the bug). That silent-empty reading is superseded by
  #1334 (2026-11-22): an invalid `now` now throws
  `invalid now: expected a valid Date` fail-fast, aligning with
  escrow #1259 — the #1248 decision is overturned, see the #1334
  entry in [Unreleased]/Fixed. The watchdog tests'
  fixtures now pin their dispatch timestamps before the fixed
  screening instant, and the test count rises by eight (1664 to
  1672 tests).

- CLI demo output is byte-identical across runs (2026-11-19, backlog
  #1248): the main chain's 12 dispatches now carry fixed `at`
  literals (2026-03-09T09:00–09:55), the main payout webhook is built
  with pinned `now` (2026-03-09T10:00:00.000Z) and `eventId`
  (`evt_demo_main_webhook_001`, exported as `DEMO_WEBHOOK_NOW` /
  `DEMO_WEBHOOK_EVENT_ID`), and the SLA batch-execution segment pins
  the fixed screening now as `expireOverdueTasks()`' `at` argument,
  so the DEMO-014/DEMO-015 EXPIRE entries no longer carry the
  wall-clock stamp. (The library default without an `at` pin was
  still the wall clock at the time; backlog #1252 has since changed
  that default to pin the screening `now`, so the demo's explicit
  `at` is now redundant but harmless.)
  Two `npm run demo` runs now diff empty, the golden output carries
  the pinned event id, and the demo tests gain a full-output
  double-run byte-identical assertion plus pinned `at`/`eventId`
  checks (test count 1663 to 1664).

### Documentation

- README payout-webhook signing wording corrected to the dual
  credential shapes (2026-12-04, backlog #1573): the Limitations
  bullet and the "Is the payout webhook a payment?" FAQ both said
  the webhook is HMAC-signed, which stopped being the whole story
  when backlog #1547 added the opt-in Ed25519 `signingKey` path
  (`ed25519=<base64>` + `X-Key-Id`). Both passages now state
  HMAC-SHA256 by default with Ed25519 opt-in, mutually exclusive,
  and point at the "Payout webhooks" section; the webhook section
  itself and the `SECURITY.md` key-distribution note were re-checked
  and already state the same dual-shape wording, so they are
  unchanged. No code changed; test count unchanged (2508).

- `SECURITY.md` "Money precision" section rewritten (2026-11-29,
  backlog #1462): it still claimed only the aggregation helpers round
  a summed total to cents (`Math.round(x * 100) / 100`) and that this
  had "not been audited". Both claims are now false — dispatch
  rejects sub-cent amounts through the minor-unit round-trip gate,
  `toMinorUnits` converts decimal-exactly and fails fast on overflow
  or non-safe-integer counts, and `totalPaidOut` / `totalQuoted` /
  `summarizeTaskSettlements` sum in integer cents with a
  `Number.isSafeInteger` check after every addition, throwing instead
  of returning `Infinity`. The section now describes that behaviour
  and keeps the honest "plain numbers, not big-decimal" caveat. No
  code changed.

### Tests

- NDJSON scalar-line rejection tests (2026-11-30, backlog #1492):
  `test/ndjson.test.ts` gains seven tests pinning the
  "valid JSON, but not an object" import path: `42`, `"x"`,
  `null`, and `[1,2]` lines are each rejected with
  `invalid ndjson: line N: entry must be an object`; a scalar
  after a leading blank line is attributed to its physical line
  (entry[1] on line 3), not its entry index; a scalar is reported
  before a later broken chain entry; and a bad-JSON line anywhere
  still fires first, since the line scan parses every line before
  `parseHistory` runs. Mutation check: neutering `retagLine` to
  pass the original error through turns 8 tests red (the 7 new
  ones plus the pre-existing blank-line chain test), reverted.
  The test count rises by seven (2286 to 2293 tests).

- `toMinorUnits` / `fromMinorUnits` round-trip property/fuzz tests
  (2026-11-18, backlog #1239): seeded corpora (mulberry32, seed
  20261118) — 582 random amounts round-trip within half a cent,
  exact for 2-decimal amounts; 210 fractional minor units rejected;
  219 overflow amounts rejected; same-seed determinism. Mutation
  check: `Math.round` -> `Math.floor` turns the round-trip test
  red (1 fail / 3 pass), reverted. The test count rises by four
  (1649 to 1653 tests).

## [0.2.0] - 2026-11-18

### Added

- Settlement summary CSV/JSON export + import demo segment
  (2026-11-18, backlog #1237): `npm run demo` now exports the
  recorded settlement summary with `renderTaskSettlementsCsv` /
  `renderTaskSettlementsJson` and parses it back with
  `parseTaskSettlementsCsv` / `parseTaskSettlementsJson` (deep-equal,
  re-rendered byte-identical), and shows a header-tampered CSV
  rejected fail-fast with its exact wording — so the reconciliation
  handoff (spreadsheet row, API/storage document) is demonstrated
  end to end. `DemoResult` gains the exported texts, the two
  round-trips and the rejection, the demo test count rises by one
  (1648 to 1649 tests), and the golden demo output grows by 10
  lines (1091 to 1101).

- Whole-map next-deadline demo segment (2026-11-18, backlog
  #1234): `npm run demo` now re-screens the next-SLA branch's five
  fixed tasks at the same fixed `now` with `nextTaskDeadline()` and
  prints the planning pick — DEMO-062 (ACCEPTED) at
  2026-03-22T12:00:00.000Z on its departed OPEN state — beside
  `nextSlaDeadline()`'s scheduler pick (DEMO-061 at
  2026-03-22T21:00:00.000Z), so the two lenses' disagreement is
  visible in one run: a departed-state deadline counts in the whole
  map and not in the current-state lens, while the terminal task's
  1-hour-out deadline counts in neither. `DemoResult` gains
  `nextTaskNext`, the demo test count rises by one (1647 to 1648
  tests), and the golden demo output grows by 11 lines (1080 to
  1091).

- `PayoutWebhookOutbox.stats()` benchmark row (2026-11-18, backlog
  #1222): `npm run bench` now measures the read-only ledger counts
  on a fixed 3-pair outbox (2 pending, 1 dead-lettered, 6 failed
  attempts in total, one pair acknowledged and cleared so it counts
  nowhere), so one measured op reads `stats()` and self-checks it
  to { size: 3, pending: 2, deadLettered: 1, totalAttempts: 6 }.
  Outside the timed loop, the pure-read shape is pinned
  (pending/dead-letter lists byte-identical before and after
  `stats()`, a mutated snapshot leaving a re-read unchanged, an
  empty outbox reading all zeros) and the redrive step is pinned
  (the dead-lettered pair back to pending, counts stepping to
  { size: 3, pending: 3, deadLettered: 0, totalAttempts: 3 }, then
  three fresh failures restoring the fixture). Measured at
  ~3,947,218 ops/sec (0.25 µs/op) on Node v24.22.1, linux/x64.

- `remainingResubmits` / `remainingDisputes` / `remainingVisits(state)`
  benchmark row (2026-11-17, backlog #1219): `npm run bench` now
  measures the read-before-dispatch cost of the three
  budget-remaining values on one fixed fresh task (`maxResubmits: 1`,
  `maxDisputes: 1`, `maxVisitsByState: { CAPTURING: 2 }`), so one
  measured op reads all three and self-checks them to 1 / 1 / 2.
  Outside the timed loop, the readings are pinned to step with the
  budget gates (1 / 1 / 1 in REJECTED after the first pass, 0 / 1 / 0
  after one RESUBMIT round, 0 / 0 / 0 after one DISPUTE round), a
  second RESUBMIT and a second DISPUTE are pinned to their exact
  budget-exhausted errors, and an unbudgeted task reads Infinity for
  all three. Measured at ~2,959,861 ops/sec (0.34 µs/op) on Node
  v24.22.1, linux/x64.

- CLI demo adds a budget-remaining read-only API segment (2026-11-17,
  backlog #1210): `npm run demo` now shows the read side of the
  three budgets on DEMO-100 (`maxResubmits: 1`, `maxDisputes: 1`,
  `maxVisitsByState: { CAPTURING: 2 }`) — the remaining values read
  1 / 1 / 2 at construction, 1 / 1 / 1 in REJECTED after the first
  pass, 0 / 1 / 0 after one RESUBMIT round (the CAPTURING second
  visit spent, 2 of 2 used — the same numbers the visit-budget
  rejection above names) and 0 / 0 / 0 after one DISPUTE round, with
  a second RESUBMIT and a second DISPUTE each rejected by the pinned
  budget error naming the same 1-of-1 numbers; the unbudgeted
  DEMO-101 reads Infinity for all three after the same drive to
  REJECTED. One new demo test pins the readings, the cross-checks
  against the error texts, the printed lines, and byte-identical
  output across two runs; the golden demo output grows by 29 lines.

- CLI demo adds a budget-used read-only API segment (2026-11-17,
  backlog #1220): `npm run demo` now shows the used side of the
  three budgets on DEMO-102 (`maxResubmits: 1`, `maxDisputes: 1`,
  `maxVisitsByState: { CAPTURING: 2 }`), right after the
  budget-remaining branch — the used values read 0 / 0 / 0 at
  construction, 0 / 0 / 1 in REJECTED after the first pass, 1 / 0 / 2
  after one RESUBMIT round (cross-checked against the remaining
  values: used + remaining equals the budget on all three, 1 + 0 = 1,
  0 + 1 = 1, 2 + 0 = 2) and 1 / 1 / 2 after one DISPUTE round, the
  dispute count stepping while the other two stay put; the unbudgeted
  DEMO-103 reads 0 / 0 / 0 at construction and 0 / 0 / 1 after the
  same drive to REJECTED — unlimited is not uncounted, the visit
  counter still steps, while the remaining values stay Infinity. Two
  new demo tests pin the readings, the cross-checks against an
  independent re-drive, the printed lines, and byte-identical output
  across two runs; the golden demo output grows by 28 lines.

- `retryPayoutWebhookOutbox` benchmark row (2026-11-17, backlog
  #1208): `npm run bench` now measures the opt-in retry loop over
  a fresh outbox with three pending pairs (one recorded 500
  failure each) and a stub `deliverOne` answering 500 on a pair's
  first re-delivery and 200 on its second (`maxRounds: 2,
  backoffMs: 0, jitterMs: 0`, fixed clock), so one measured op
  runs the whole two-round loop and self-checks the summary
  (attempted 6, acknowledged 3, still pending 0, dead letter 0),
  the stub's six calls in order, and the empty ledger afterwards.
  Outside the timed loop, a `dryRun: true` rehearsal is pinned to
  leave the ledger untouched and a dead-lettered pair is pinned
  to never be re-delivered. Measured at ~839.5 ops/sec (1191.18
  µs/op) on Node v24.22.1, linux/x64. Mirrors escrow's
  `retrySettlementWebhookOutbox` row (backlog #1206).

- CLI demo adds a payout webhook outbox retry segment (2026-11-17,
  backlog #1207): on a fresh outbox with one pair pending at
  attempts 1, `retryPayoutWebhookOutbox` runs with a stub
  `deliverOne` that answers 500 on the first re-delivery and 200
  on the second (`maxRounds: 2, backoffMs: 0, jitterMs: 0`, fixed
  clock), so the summary reports attempted 2, acknowledged 1,
  still pending 0, dead letter 0; a `dryRun: true` rehearsal over
  a second pending pair reports wouldRetry 1 with attempted 0 and
  acknowledged 0 and leaves the ledger untouched (still pending at
  attempts 1). The demo test asserts both summaries, the stub's
  two calls in order, the empty ledger after the live run, the
  printed lines, and byte-identical output across two runs.

- Payout webhook event-id gate demo segment (2026-11-16, backlog
  #1192): `npm run demo` now shows the opt-in `requireEventId`
  gate of `verifyPayoutWebhook` — two fixed notifications built
  from the main task at a pinned signing time, one carrying a
  fixed `eventId` and one the same payload with `eventId` dropped
  and re-signed over its own bytes: the keyed notification
  verifies with and without the gate, the keyless one fails
  closed under the gate and still verifies without it (the
  legacy default). One new demo test pins the gate verdicts,
  the printed lines, and the segment order; the golden demo
  output grows by 5 lines.

- Payout dedupe read-only probe demo segment (2026-11-16, backlog
  #1190): `npm run demo` now shows the check-before-verify flow on
  a fresh `PayoutEventDedupe` under an injected fixed clock — a
  fixed probe `eventId` reads `has: false` before any recording,
  reads `false` from `checkAndRecord` on first sighting, then reads
  `has: true` twice with `stats()` identical before and after the
  probes (size 1, hits 0, misses 1, evictions 0), and reads `has:
  false` again once the clock advances by exactly the demo TTL
  (60_000 ms) — the probe never records, never consumes, and never
  revives an expired id. One new demo test pins the probe
  outcomes, the printed lines, and byte-identical output across
  runs; the golden demo output grows by 7 lines.

- Payout dedupe signed snapshot demo segment (2026-11-16, backlog
  #1183): `npm run demo` now shows the tamper-evident form of the
  dedupe restart path — a fresh `PayoutEventDedupe` under an injected
  fixed clock records two fixed payout `eventId`s, seals them with
  `exportSignedSnapshot()` under a fixed demo-only secret (only the
  envelope version, the first 16 hex chars of the MAC, and the entry
  count are printed), refuses a detached copy with one byte changed
  in the first entry's `seenAtMs` with the exact MAC-mismatch error,
  and restores the untampered envelope with
  `restoreSignedSnapshot()`: the restored store's counters start at
  zero, the read-only `has` probe reads both ids as seen and an
  unseen id as new without recording anything, and a final
  `checkAndRecord` pass confirms the probes consumed nothing. One
  new demo test pins the envelope shape, the tamper refusal, the
  `has`-probe/stats behaviour, the printed lines, and byte-identical
  output across runs; the golden demo output grows by 8 lines.

- `PayoutEventDedupe.has(eventId, now?)` read-only probe (2026-11-16,
  backlog #1180): returns `true` when the `eventId` was recorded
  within the TTL and `false` otherwise, without recording anything —
  a receiver can ask "have I seen this `eventId`?" before verifying
  the signature (e.g. for logging or metrics) without turning a
  forged delivery into a recorded id that makes the later genuine
  delivery look like a duplicate. It never refreshes LRU recency,
  never reclaims expired entries, and never moves the
  `hits`/`misses`/`evictions` counters; an expired id reads `false`
  (the TTL boundary matches `checkAndRecord`), and an empty,
  non-string, or overlong `eventId` throws the same way. An explicit
  `now` (milliseconds since the epoch) overrides the injected clock
  for that one probe. Mirrors escrow's `SettlementEventDedupe.has`
  (#1176).

- `stateAt` benchmark row (2026-11-16, backlog #1179): `npm run bench`
  now measures the instance `TaskLifecycle.stateAt(time)` time-travel
  read over one fixed live 3-entry task (PUBLISH -> ACCEPT ->
  START_CAPTURE with injected timestamps). One timed pass runs three
  queries — between ACCEPT and START_CAPTURE (ACCEPTED), exactly on the
  START_CAPTURE entry (CAPTURING), and before the first entry (DRAFT) —
  self-checked per iteration, with the task pinned to CAPTURING and 3
  entries afterwards. Unlike the `stateAtFromHistory` row, the instance
  read scans the already-trusted in-memory history with no hash-chain
  re-validation, so the gap between the two rows isolates the
  validation cost of the bare-log path.

- `verifyPayoutWebhook` opt-in `requireEventId` (2026-11-16, backlog
  #1177): `VerifyPayoutWebhookOptions.requireEventId` (default
  `false`) refuses a payload whose signature verifies but whose
  `eventId` is missing, not a string, or an empty string — a
  signed-but-keyless notification would otherwise leave a receiver
  that deduplicates on `eventId` (`PayoutEventDedupe`) with no key,
  silently defeating replay detection. The signature is checked
  first, so a forged signature still fails on the signature
  comparison and never reaches the gate; an unparseable string body
  fails the gate as `false`, never throws; a non-boolean value is a
  caller configuration error. The gate composes with secret rotation
  and the freshness window, and mirrors escrow's
  `verifySettlementWebhook` `requireEventId` (#1174) — including the
  deliberate `null`-throws behavior (a `null` option is a caller
  mistake, not an omitted one).

- `truncateOutboxError` benchmark row (2026-11-15, backlog
  #1160): `npm run bench` now measures the pure dead-letter error
  guard over a fixed 3-case corpus — a short error, an exactly
  at-cap (1024-character) error, and a 10 KB error. One timed pass
  truncates all three, self-checking the short and at-cap errors
  pass through byte-for-byte and the 10 KB error truncates to
  exactly 1024 characters with the `…[truncated]` marker (its
  first 1012 characters kept); outside the timed loop, the empty
  error is pinned to pass through and a 1025-character error to
  truncate to exactly the cap. This is the per-failure cost every
  `recordAttempt` pays before a `lastError` enters the failure
  ledger — previously unit tests only, no throughput baseline.

- Settlement summary CSV/JSON round-trip benchmark rows (2026-11-15,
  backlog #1157): `npm run bench` now measures the two interchange
  round-trips over the same fixed 10-task mixed-batch summary the
  `summarizeTaskSettlements` / `diffTaskSettlementsSummaries` /
  `renderTaskSettlements` rows already pin — `renderTaskSettlementsCsv`
  -> `parseTaskSettlementsCsv` and `renderTaskSettlementsJson` ->
  `parseTaskSettlementsJson`. Each timed pass renders, parses back,
  and re-renders, self-checking the parsed summary field for field
  against the hand-computed expectation and the re-rendering
  byte-identically against the hand-written CSV/JSON texts (pinned
  once, outside the timed loop), so the rows measure a verified
  closed loop — the bookkeeping and API/storage hops a reconciliation
  export actually takes — not a render nobody ever reads back.

- `stateAtFromHistory` benchmark row (2026-11-15, backlog
  #1155): `npm run bench` now measures the module-level time-travel
  query over a fixed 64-entry hash-chained history — fifteen
  SUBMIT -> BEGIN_REVIEW -> REJECT -> RESUBMIT review cycles after
  the PUBLISH -> ACCEPT -> START_CAPTURE opening, ending SUBMITTED.
  Unlike the instance `stateAt` read, the query re-validates the
  whole log with `parseHistory` on every call, so one timed pass is
  one full chain re-validation plus the linear scan. Per-iteration
  self-checks pin the mid-history query (BASE + 31.5s) to SUBMITTED
  and the fixture to 64 entries; outside the timed loop, the
  boundary queries are pinned (before the first entry DRAFT, exactly
  on the first entry OPEN, exactly on and after the last entry
  SUBMITTED) and a detached actor-tampered copy is pinned to be
  rejected with the hash-chain error. Mirrors escrow's `stateAt`
  row (backlog #1151) for the pure-function path.

- Payout webhook outbox redrive benchmark row (2026-11-15,
  backlog #1154): `npm run bench` now measures `redrive` +
  redelivery — one dead-lettered pair (the paid task's own signed
  webhook event, 3 failures) redriven back to pending at a fixed
  later clock and re-delivered through a fake fetch answering 200 on
  the first attempt, the success clearing the pair so the ledger ends
  pending 0, dead letter 0. Mirrors escrow's redrive row (backlog
  #1153). Per-iteration self-checks pin the redriven shape and the
  delivered body and signature; outside the timed loop, redriving a
  pending pair and an untracked pair are pinned to their fail-fast
  errors and the redelivery signature is verified under the bench
  secret. Also fixes a stale bench expectation the redrive feature
  (backlog #1135) left behind: the malformed-snapshot table still
  treated `attempts: 0` as malformed, but a redriven pair exports
  with `attempts: 0` and `restore()` accepts it as pending — the
  table now rejects a negative `attempts` instead, and a redriven
  `attempts: 0` snapshot is pinned to restore as pending with its
  first failure counting from 1 again. (Found because `npm run bench`
  failed at fixture validation on a pristine HEAD checkout; `npm
  test` was unaffected.)

- Demo segment for the `stateAt` time-travel query (2026-11-15,
  backlog #1146): `npm run demo` now shows a dedicated task
  (DEMO-099) walking PUBLISH -> ACCEPT -> START_CAPTURE at fixed
  10:00 / 11:00 / 12:00, with `stateAt()` queried before the first
  entry (DRAFT), exactly on the PUBLISH timestamp (OPEN — the
  boundary is inclusive), between ACCEPT and START_CAPTURE
  (ACCEPTED), exactly on and after the START_CAPTURE timestamp
  (CAPTURING), cross-checked with `stateAtFromHistory()` over the
  raw log, and an unparseable query time rejected with the pinned
  error. 2 tests in `test/demo.test.ts` (segment assertions +
  determinism).

- Demo segment for the payout webhook outbox redrive (2026-11-14,
  backlog #1145): `npm run demo` now shows the dead letter coming
  back — `redrive()` at a fixed later clock (13:30) moves the
  dead-lettered pair back to `pending()` with attempts reset to 0
  and `lastAt` stamped with the redrive time, a second redrive
  while pending is rejected with the pinned error, and one
  scripted 200 after the fix clears the pair, so the ledger ends
  pending 0, dead letter 0. Mirrors escrow's demo redrive segment
  (backlog #1139). 2 tests in `test/demo.test.ts` (segment
  assertions + determinism).

- Dead-letter redrive for the payout webhook outbox (2026-11-14,
  backlog #1135): `PayoutWebhookOutbox.redrive(endpoint, eventId,
  { now? })` moves a dead-lettered pair back to `pending()` for a
  fresh delivery round — the recovery path after the downstream
  endpoint is fixed, mirroring escrow's `SettlementWebhookOutbox`
  redrive (backlog #1126). The redriven pair keeps its first-recorded
  position, its `attempts` reset to 0, its `lastAt` stamped with the
  redrive time (or the outbox clock by default), and no `lastError`;
  a later failure counts from 1 again, exactly like a pair cleared
  by `acknowledge()`. Only a dead-lettered pair can be redriven —
  redriving a pending or untracked pair throws and changes nothing —
  and redrive is a manual, per-pair decision, not an automatic
  retry. `restore()` now accepts `attempts: 0` (a redriven pair with
  no failures in the new round reads as pending; negative and
  non-integer counts still fail closed), so a redriven pair survives
  a restart through the same snapshot round-trip as any other pair.
  13 tests in `test/payoutWebhookOutboxRedrive.test.ts`.

- Time-travel read-only API (2026-11-14, backlog #1130): instance
  method `stateAt(time)` and pure function
  `stateAtFromHistory(history, time, opts?)` answer "what state was
  this task in at a moment?" over the append-only audit history,
  without rebuilding the task. The answer is the `to` of the last
  entry at or before the query time (inclusive boundary, the same one
  `isOverdue` uses); a time before the first entry returns the
  initial state, `"DRAFT"`. The query time accepts a Date or an
  ISO-8601 string, and an invalid value throws `invalid stateAt
  time: …` before any history is read. The pure form validates the
  log with the same `parseHistory` checklist `replay` /
  `fromHistory` apply — a broken chain throws `invalid history: …`
  instead of a guessed state — and a keyed chain needs the same
  `opts.auditSecret` a rehydration would. Pure reads: neither
  function mutates state or history, and dispatching after a
  `stateAt` query continues at the next seq. 12 tests in
  `test/stateAt.test.ts`.

- Benchmark rows: `nextTaskDeadline` + budget-usage reads (2026-11-14,
  backlog #1133): `bench/bench.ts` gains two rows over fixed golden
  fixtures (3000 timed iterations each after 200 warmup, self-checked
  per iteration). `nextTaskDeadline` runs one whole-map scheduler pick
  over a fixed 8-task batch — the earliest future deadline anywhere in
  any task's SLA map wins, including deadlines on states not yet
  reached, so the 6-hour ACCEPTED deadline on BENCH-NTD-03 wins over
  the 12-hour tie (input order), the at-now and overdue deadlines, the
  no-deadline task, a terminal-state deadline on a live task, and a
  terminal task; the winner task also carries budgets, so the batch is
  mixed deadline/budget configuration. The budget-usage row reads
  `resubmitCount` / `disputeCount` / `visitCount("CAPTURING")` on one
  fixed REJECTED task (12-entry history: one resubmit round and one
  appeal round under budgets maxResubmits 2 / maxDisputes 1 /
  maxVisitsByState { CAPTURING: 2 }), pinned per iteration to 1 / 1 /
  2. README Benchmarks table, narrative, and run date refreshed from
  a real `npm run bench` run (2026-11-14).

- Budget-remaining read-only API (2026-11-14, backlog #1127): public
  `remainingResubmits` / `remainingDisputes` getters and
  `remainingVisits(state)` expose how much budget is left — each is
  `Math.max(0, budget - used)` from the same history-derived counts
  the three budget checks read (`maxResubmits`, `maxDisputes`,
  `maxVisitsByState`), so 0 means the next dispatch of that kind is
  rejected and the budget-exhausted error names the same numbers.
  With no budget configured the answer is `Infinity` (unlimited is
  not uncounted), a 0 budget reads 0 from the start, and a budget of
  1 for a state the task already passed through — including its
  starting state, whose initial visit already counts — reads 0.
  `remainingVisits` throws `invalid remaining visits: unknown
  state …` on an unknown state, the same fail-fast bar `visitCount`
  applies. The values are pure reads and need no new snapshot
  fields — `toJSON()` / `fromJSON()` and `fromHistory()` preserve
  them automatically because they derive from the history and the
  snapshot envelope. 12 tests in `test/remainingBudget.test.ts`.

- `PayoutWebhookOutbox.stats()` (2026-11-14, backlog #1124, the
  dataquest-side mirror of escrow's `SettlementWebhookOutbox.stats()`,
  backlog #1120): returns `{ size, pending, deadLettered,
  totalAttempts }` — the same populations as `pending()` /
  `deadLetter()`, counted without materializing either list, with
  `totalAttempts` summing `attempts` over every tracked pair
  (dead-lettered pairs included) and `size` equal to the `size`
  getter. Pure read: it records nothing, drops nothing, and returns
  a fresh object. 10 tests in
  `test/payoutWebhookOutboxStats.test.ts`.

- Budget-usage read-only API (2026-11-13, backlog #1115): public
  `resubmitCount` / `disputeCount` getters and `visitCount(state)`
  expose the same history-derived used counts the three budget checks
  read (`maxResubmits`, `maxDisputes`, `maxVisitsByState`), so a
  watchdog or dashboard can ask how much budget is left before
  dispatching instead of waiting for the budget-exhausted error text.
  The counts are readable with or without a budget configured
  (unlimited is not uncounted), are pure reads, and need no new
  snapshot fields — `toJSON()` / `fromJSON()` and `fromHistory()`
  preserve them automatically because they derive from the history.
  `visitCount` throws `invalid visit count: unknown state …` on an
  unknown state, the same fail-fast bar `setSlaDeadline` applies. 12
  tests in `test/budgetUsage.test.ts`.

- `nextTaskDeadline(tasks, now)` (2026-11-13, backlog #1114, the
  whole-map counterpart to `nextSlaDeadline` and the dataquest-side
  mirror of escrow's `nextEscrowDeadline`): from a batch of tasks it
  returns the single earliest SLA deadline anywhere in any task's
  per-state SLA map, as `{ task, state, deadline }` (the deadline is
  the canonical ISO string), or `undefined` when no task qualifies.
  It scans every non-terminal state's deadline in each task's map, so
  the winning `state` may be the task's current state, a state it has
  not reached yet, or a state it already left (the map is
  caller-managed planning data, so a stale entry still counts here —
  clear it with `clearSlaDeadline`; callers who want only the
  deadline that binds right now keep using `nextSlaDeadline`).
  Deadlines attached to terminal states (`PAID`/`ABANDONED`/`EXPIRED`)
  never count, and neither does a deadline at or before `now`. Ties
  keep input order across tasks (transition-table declaration order
  within one task). Pure, and fails fast on an invalid `now`
  (`invalid now: expected a valid Date`). 13 tests in
  `test/nextTaskDeadline.test.ts`.

- Demo settlement summary diff + rendering branch (2026-11-13,
  backlog #1108): `npm run demo` now summarizes the screened batch
  twice with `summarizeTaskSettlements` — as recorded (6 tasks, 4
  `PAID`, quoted 650000, paid 1634900, gap -984900, 1 mismatched, 2
  unquoted `PAID` tasks holding 1009850) and recomputed after
  DEMO-087 re-drives DEMO-001's chain with the payout corrected
  from 10098.5 to 100.00 (paid 635050, gap 14950) — diffs the two
  with `diffTaskSettlementsSummaries` (exactly three fields move:
  `paidTotalChanged`, `gapChanged`, `unquotedPaidTotalChanged`,
  gap as its own entry) and prints both summaries with
  `renderTaskSettlements` (the first reads -9849.00 `(overpaid)`,
  the second 149.50 `(underpaid)`). All six figures are pinned
  fail-fast in the demo. 4 tests in `test/demo.test.ts`.

- Benchmark `diffTaskSettlementsSummaries` + `renderTaskSettlements`
  rows (2026-11-13, backlog #1111): two fixed golden summaries over
  the same 10-task mixed batch — the second re-driven with three
  payout amounts moved (STS-04 settles 290 instead of 280, STS-05
  settles exactly its 250 quote instead of 260, STS-06 settles 100
  instead of 90) — so the diff row pins exactly four moved fields
  (paidTotal 131500 -> 132500, gap -14000 -> -15000, mismatched 2 ->
  1, unquotedPaidTotal 15000 -> 16000) with an identical pair pinned
  to `{}` outside the timed loop, and the render row pins the
  nine-line plain text verbatim (the re-driven summary's rendering
  pinned verbatim outside the timed loop too). This run measured
  ~328,766 ops/sec (3.04 µs/op) for the diff and ~29,437 ops/sec
  (33.97 µs/op) for the render on Node v24.22.1 / AMD EPYC 9D25;
  only the two new rows were added to the README Benchmarks table —
  the other rows are retained from the earlier run, because this
  run's shared host was heavily loaded (the unchanged
  `summarizeTaskSettlements` row measured 13,776 ops/sec here versus
  30,296 in the table), so a whole-table refresh from this run would
  have misrepresented the other paths.

- `renderTaskSettlements(summary)` (2026-11-13, backlog #1096,
  the dataquest-side mirror of escrow's `renderReport`): plain
  human-readable text form of a task settlements summary — title
  line, counts line, the three money lines via `formatMinorUnits`,
  the mismatched and unquoted rows, and a units line, in a fixed
  order. The gap carries `(overpaid)` / `(underpaid)` / `(balanced)`
  in parentheses. Shape-checked with the same check as the CSV/JSON
  renderers (`cannot render task settlements summary: …` on a
  malformed summary). Display only: no parser back; the CSV and
  JSON forms stay the round-trippable ones. 12 tests in
  `test/renderTaskSettlements.test.ts`.

- `diffTaskSettlementsSummaries(a, b)` (2026-11-13, backlog #1094,
  the dataquest-side mirror of escrow's `diffSettlementReports`
  from #1092): field-level difference between two task settlements
  summaries — one `{ <field>Changed: { from, to } }` entry per moved
  field, `{}` when nothing moved. Every comparison is exact-integer
  (all eight fields are integer minor units or counts, so there is
  no float tolerance), and `gap` is its own entry, reported
  separately from `quotedTotal` / `paidTotal`. A comparison, not a
  validation: it never re-checks the gap identity, and there is no
  identity guard because a summary carries no batch id. 12 tests in
  `test/diffTaskSettlementsSummaries.test.ts`.

- Dry-run rehearsal port for the payout webhook outbox retry
  runner (2026-11-12, backlog #1089, the escrow
  `retrySettlementWebhookOutbox` dry run from #1088 mirrored for
  the dataquest runner): `retryPayoutWebhookOutbox(outbox,
  deliverOne, { dryRun: true })` takes one pass over
  `outbox.pending()` and reports one `{ endpoint, eventId, wouldRetry:
  true }` entry per pending pair on the summary's new `wouldRetry`
  field, in `pending()` order — without calling `deliverOne`,
  recording anything, acknowledging anything, or sleeping. `wouldRetry`
  answers only "in the pending selection", never "would succeed". A
  pre-aborted signal reports `aborted: true` with an empty list, and
  invalid options (including a non-boolean `dryRun`) still fail fast
  before any delivery. Live summaries never carry `wouldRetry`. 11
  tests in `test/payoutWebhookOutboxRetryDryRun.test.ts`.

- Dry-run rehearsal port for `actOnStaleTasks` (2026-11-12, backlog
  #1086, the sibling escrow `actOnStaleEscrows` dry-run port from
  #1083 mirrored for the dataquest watchdog executor): a trailing
  `opts?: ActOnStaleTasksOptions` with `dryRun?: boolean`. With
  `{ dryRun: true }` the executor screens the same stale set, in
  the same order, but calls the action for none of them — no state
  change, no history append, no subscription notification — and
  returns one `{ task, acted: false, wouldAct: true }` result per
  selected task. `wouldAct` answers only "in the stale selection",
  never "would succeed": the default ABANDON dispatch is illegal
  from SUBMITTED, IN_REVIEW and OPEN, and a custom action can
  throw for its own reasons. `StaleActionResult` gains the
  optional `wouldAct` field (dry-run results only; the live run
  leaves it absent, and a dry run never carries `error` or
  `entry`). Illegal `opts` (non-object, non-boolean `dryRun`) and
  a bad `at` pin fail fast before any screening, exactly like the
  live run's other fail-fast checks. 15 tests in
  `test/actOnStaleDryRun.test.ts`.

- Task settlements summary CSV/JSON rendering + strict parse
  round-trip (2026-11-12, backlog #1079, the escrow
  `renderReportCsv` / `parseSettlementReportCsv` /
  `renderReportJson` / `parseSettlementReportJson` paradigm for
  the dataquest summary): new `src/settlementSummary.ts` with
  `renderTaskSettlementsCsv(summary)` (header row + exactly one
  data row, RFC 4180 escaping, amounts in integer minor units),
  `parseTaskSettlementsCsv(text)` (strict: header must match
  verbatim, exactly one data row, 8 canonical integer fields,
  non-negative except `gap`, which may be negative),
  `renderTaskSettlementsJson(summary)` /
  `parseTaskSettlementsJson(text)` (same eight fields as numbers,
  canonical key order, same strict shape check), all exported
  from `src/index.ts` with the `TaskSettlementsSummaryCsv` type.
  Round-trip is the identity (`parse(render(s))` deep-equals
  `s`, re-rendering a parsed value is byte-identical). Both
  parsers fail closed on a bad header, wrong column/field count,
  non-integer or non-canonical amounts, negative counts/totals, a
  `gap` that does not equal `quotedTotal - paidTotal`, missing or
  unknown fields, or string amounts in JSON; both renderers apply
  the same shape check (including safe-integer figures, so a JSON
  round-trip is exact) before emitting text. CRLF endings, a
  trailing newline, trailing blank lines, a UTF-8 BOM, and RFC
  4180 quoted fields parse and re-render to the canonical bytes.
  Unlike escrow's CSV, this CSV carries the whole summary, so a
  parsed value is the full summary. 13 tests in
  `test/settlementSummary.test.ts`, including the golden CSV/JSON
  for the demo-shaped batch (6 tasks, 3 PAID, quoted 650000, paid
  1634900, gap -984900, 1 mismatched, 1 unquoted PAID task
  settled 1009850) and the `gap + unquotedPaidTotal` identity
  surviving both round-trips.

- Signed snapshot envelopes gain an optional expiry (2026-11-12,
  backlog #1076): `TaskLifecycle`, `PayoutEventDedupe`, and
  `PayoutWebhookOutbox` `exportSignedSnapshot(secret, opts?)` accept
  `expiresAt` (a canonical ISO-8601 UTC timestamp) or `maxAgeMs`
  (relative to `opts.now`, default `Date.now()`); the timestamp is
  written into the envelope and covered by its MAC, so it cannot be
  extended without the secret. `restoreSignedSnapshot` rejects an
  expired envelope (`now > Date.parse(expiresAt)`) after the MAC
  check and before any snapshot parsing — restoring at exactly
  `expiresAt` still succeeds — with the clock injectable through
  `opts.now` (a millisecond timestamp for `TaskLifecycle`, the
  options' `now` clock function for the dedupe and the outbox). An
  envelope without `expiresAt` never expires, and envelopes
  exported before this field existed verify unchanged. 22 tests in
  `test/signedSnapshotExpiry.test.ts`, covering all three envelope
  types: round-trip, expiry, inclusive boundary, tampered
  `expiresAt` failing as a MAC mismatch, and invalid option values.

- `PayoutWebhookOutbox` capacity limit (2026-11-12, backlog
  #1073, mirrors `PayoutEventDedupe`): `maxEntries` (default
  10_000, positive integer, same error style as `maxAttempts`).
  Recording a failure for a new pair past the cap evicts
  dead-lettered pairs first (oldest `lastAt` first) and only then
  the oldest pending pair, so a burst of fresh failures never
  silently drops a pair that still has retries left while a dead
  letter is available; re-failing a pair already tracked never
  evicts anything. `restore()` (and, through it, the signed
  restore) trims an over-capacity snapshot to the newest pairs by
  `lastAt`, the same trim `PayoutEventDedupe.restore` applies. 16
  tests in `test/payoutWebhookOutboxMaxEntries.test.ts`, including
  the 10_000 default pinned by inserting 10_001 pairs; mutation
  check (both eviction paths disabled) turns 13 of the 16 red.

- Demo caller string length-limit segment (2026-11-12, backlog
  #1068): `npm run demo` now closes by showing all four guard
  caps the library landed one item at a time — dispatch `actor`
  (#1057), webhook `eventId` (#1060), task `id` (#1062), dispatch
  `idempotencyKey` (#1065), each 256 characters — firing once
  each. A 257-character caller is rejected with its verbatim
  error and the task left untouched (DRAFT, 0 history; the
  overlong key is refused before the dedupe lookup, so
  re-presenting it still reports the length error instead of a
  no-op), and the exactly-256-character boundary is accepted
  verbatim (the boundary key's same-key retry is a no-op, so it
  still dedupes); the boundary webhook builds over the main
  task and verifies under the demo secret. 2 tests in
  `test/demo.test.ts` (segment assertions + byte-identical
  determinism), golden demo output 949 → 959 lines.

- `idempotencyKey` length cap (2026-11-11, backlog #1065, mirrors
  escrow #1064): `MAX_IDEMPOTENCY_KEY_LENGTH = 256`, exported from
  the index. `dispatch()` rejects an `idempotencyKey` longer than 256
  characters up front, before the dedupe lookup, so the key consumes
  nothing; the constructor seed, the snapshot parser (`fromJSON()`
  and, through it, every restore path), and
  `TaskLifecycle.fromHistory()` (via the constructor) reject an
  overlong key with the same ceiling and an explicit error, never
  truncating it — truncating would change which deliveries the key
  dedupes. A key of exactly 256 characters passes verbatim everywhere
  and still dedupes, and short keys such as the demo's
  `webhook-dlv-9f3a` are unaffected. 10 tests in
  `test/idempotencyKeyLength.test.ts`.

- `task` id length cap (2026-11-11, backlog #1062, mirrors escrow
  #1061): `MAX_TASK_ID_LENGTH = 256`, exported from the index.
  The constructor, the snapshot parser (`fromJSON()` and, through
  it, every restore path), and `TaskLifecycle.fromHistory()` (hence
  the NDJSON import) all reject an id longer than 256 characters
  with an explicit error, never truncating it — truncating would
  change which task a log belongs to — so an oversized id can
  neither be created live nor smuggled in through a rehydrated
  snapshot or a bare history log. The demo's ids (`DEMO-001` …)
  are far below the cap and unaffected. 10 tests in
  `test/maxTaskIdLength.test.ts`.

- `eventId` length cap (2026-11-11, backlog #1060, mirrors escrow
  #1059): `MAX_EVENT_ID_LENGTH = 256`, exported from the index.
  `buildPayoutWebhook()`, `PayoutEventDedupe.checkAndRecord()`, and
  `PayoutWebhookOutbox.recordAttempt()` all reject an `eventId`
  longer than 256 characters with an explicit error, never
  truncating it — truncating would change the deduplication key —
  and both snapshot restores (`PayoutEventDedupe.restore()` /
  `PayoutWebhookOutbox.restore()`, hence the signed restores too)
  reject a snapshot carrying one. A batch `eventIdFactory`
  returning an overlong id fails only that task (the per-task
  isolation of the batch path, no code change there). An `eventId`
  of exactly 256 characters passes verbatim everywhere, and short
  ids such as the demo's `evt_demo_*` ids are unaffected. 13 tests
  in `test/maxEventIdLength.test.ts`.

- `actor` length cap (2026-11-11, backlog #1057, mirrors escrow
  #1056): `MAX_ACTOR_LENGTH = 256`, exported from the index.
  `dispatch()` rejects an actor longer than 256 characters with an
  explicit error, never truncating it — truncating would change who
  the audit trail says performed the dispatch — checked beside the
  actor shape check, before the idempotency dedupe and the RBAC
  check, so an overlong actor reports the length error (and consumes
  no key) even on a policy-listed event. `parseHistory()` (hence
  `fromJSON()` / `fromHistory()` and the NDJSON import) enforces the
  same cap, so a corrupted snapshot cannot smuggle an unbounded actor
  back in. An actor of exactly 256 characters passes verbatim
  everywhere. RolePolicy actor names are deliberately NOT capped: a
  policy is task configuration, never audit data, and an overlong
  policy name can never match a legal dispatch (dispatch rejects
  first), so it is only dead configuration. 17 tests in
  `test/maxActorLength.test.ts`.

- `payoutRef` length cap (2026-11-11, backlog #1053):
  `MAX_PAYOUT_REF_LENGTH = 256`, exported from the index. `dispatch()`,
  `parseHistory()` (hence `fromJSON()` / `fromHistory()` and the NDJSON
  import), and `reconcilePayouts()` ledger validation all reject a ref
  longer than 256 characters with an explicit error, never truncating
  it — truncating would change which transfer the ref names. A ref of
  exactly 256 characters passes verbatim everywhere, and short refs
  such as `xfer-88f2` are unaffected. Read-only lookups
  (`tasksByPayoutRef` / `tasksByFilters`) deliberately impose no cap:
  they only read a ref, never persist it. 10 tests in
  `test/payoutRefLength.test.ts`.

- Opt-in `dryRun` rehearsal for the SLA watchdog executor
  (2026-11-11, backlog #1051, mirrors escrow #1050):
  `expireOverdueTasks(tasks, now, at, { dryRun: true })` screens the
  same overdue set in the same order but dispatches nothing — no
  state change, no history append, no subscription notification —
  and each result carries `wouldExpire` (true exactly when the live
  run would have expired that task) and, when false, the same-wording
  `error` the live run would have reported (no `EXPIRE` edge, a
  backdated `at` pin, or a `rolePolicy` that does not admit
  `system`); `expired` is false throughout and `entry` is never
  present. The prediction replays the live dispatch's checks in
  order (clock, transition table, RBAC) without dispatching.
  Unlike escrow, which pins the screening `now` as its audit
  timestamp, this executor's `now` only screens: the clock check
  reads the `at` pin when given, and is skipped without a pin
  because dispatch stamps the wall clock unchecked in that case
  (its non-decreasing-timestamp check only covers an explicitly
  provided `at`). Illegal options throw
  `invalid expireOverdueTasks options: …` fail-fast. 13 tests in
  `test/expireOverdueDryRun.test.ts`.

- `tasksByFilters` overdue axis (2026-11-11, backlog #1049, mirrors
  escrow #1048): `TasksByFiltersOptions.overdue` (`true` keeps only
  past-deadline non-terminal tasks, `false` keeps the complement,
  omitted means no overdue filtering), reusing `isOverdue()`'s rule
  exactly (boundary `now >= deadline` inclusive, no-deadline and
  terminal tasks never overdue); the screening instant is the new
  optional third argument `now` (default: the real clock), validated
  fail-fast when the axis is present, and a non-boolean `overdue`
  value throws. 12 tests in `test/tasksByFiltersOverdue.test.ts`.

- Opt-in `requirePayoutAmount` gate for `PAYOUT_COMPLETE`
  (2026-11-11, backlog #1045, mirrors `requirePayoutRef`):
  constructing a task with `new TaskLifecycle(id,
  { requirePayoutAmount: true })` makes a `PAYOUT_COMPLETE` dispatch
  without a `payoutAmount` throw `payout amount required: …` and
  append nothing — the up-front counterpart to the advisory default
  and the `unreconciledPayouts()` post-hoc check. The gate only
  checks presence: a present amount still goes through the usual
  dispatch validation (finite, non-negative, at most 2 decimal
  places), so `NaN`/negative/sub-cent amounts are rejected with the
  same `invalid dispatch options: …` error whether the switch is on
  or off, and 0 is a legal amount. Like `requirePayoutRef`, the
  switch is task configuration, not audit data — it is never written
  into the `toJSON()` snapshot and is re-enabled via
  `fromHistory(id, history, { requirePayoutAmount: true })` — and a
  rejected dispatch consumes no idempotency key and leaves no seq
  gap. Eleven new tests pin the gate, the 0-amount pass, the
  shape-error-before-gate ordering, the default advisory path, the
  PAYOUT_COMPLETE-only scope, non-boolean construction rejection,
  key non-consumption, snapshot exclusion, and both rehydration
  paths.

- Payout webhook outbox `lastError` length cap (2026-11-11,
  backlog #1044, mirrors escrow #1043): `MAX_OUTBOX_ERROR_LENGTH`
  (1024) and `truncateOutboxError` are exported from
  `src/settlementWebhook.ts`; `PayoutWebhookOutbox.recordAttempt()`
  truncates an overlong `error` to exactly 1024 characters at
  record time, keeping its prefix and ending with `…[truncated]`,
  while errors at or under the cap are stored verbatim — so one
  oversized failure (a full HTML error page, a long stack trace)
  cannot bloat the failure ledger or the snapshot (unsigned or
  signed) exported from it. Truncation is purely a storage cap: it
  does not touch the attempts count or the dead-letter boundary, and
  a later failure still refreshes `lastError` with its own text.
  Eight new tests pin the cap, the boundary, the verbatim path, the
  helper identity, both snapshot round-trips, the counting boundary,
  and the refresh without marker residue.

- Payout webhook outbox closing segment in the demo (2026-11-11,
  backlog #1042, mirrors escrow #1024): `npm run demo` now ends by
  delivering a signed payout webhook to the billing endpoint through
  a scripted fetch that answers 500 three times — each failure
  recorded in a `PayoutWebhookOutbox` on a fixed clock — so the pair
  reads pending at attempts 2 after two failures and dead-letters at
  the `maxAttempts` cap of 3 after the third, with the exact
  `server responded with status 500` delivery error as its
  `lastError`; a second event fails once and then delivers 200, so
  its success clears its own pair and the ledger ends pending 0,
  dead letter 1. Both webhooks are built fresh from the main task
  with pinned `eventId`s and `at` instants, and each attempt is
  recorded from the delivery result's `ok` branch — this repo's
  delivery reports failures instead of throwing, so the segment uses
  no try/catch, unlike the sibling escrow demo. Two new demo tests
  pin the ledger state at each stage and the printed lines
  byte-identically across two runs; the demo now prints 939 lines.

- Benchmark rows for the three signed-snapshot envelopes (2026-11-11,
  backlog #1041, mirrors escrow #1040): `bench/bench.ts` measures
  `exportSignedSnapshot` / `restoreSignedSnapshot` on
  `PayoutEventDedupe`, `TaskLifecycle`, and `PayoutWebhookOutbox`
  over the fixtures the unsigned snapshot rows already pin — the
  dedupe's fixed 1,000-entry snapshot, the task's fixed BENCH-001
  DRAFT -> PAID 8-entry chain, the outbox's fixed 1,000-pair ledger
  (700 pending, 300 dead-lettered) — with the restore rows running
  through the JSON round-tripped envelope on every iteration and
  per-iteration self-checks pinning the restored state exactly; each
  signed envelope's snapshot is pinned byte-identical to its unsigned
  snapshot, and a tampered envelope and a wrong secret are pinned to
  be rejected with the MAC-mismatch error outside the timed loop.
  Real run (2026-11-11, Node v24.22.1, AMD EPYC 9D25): dedupe export
  ~1,569 ops/sec, dedupe restore ~818.8, task export ~22,651, task
  restore ~4,102, outbox export ~323.0, outbox restore ~233.1.
  README Benchmarks table refreshed from the same run (103 paths).

- Benchmark rows for `PayoutWebhookOutbox` (2026-11-10, backlog #1039,
  mirrors escrow #1038): `npm run bench` now measures six outbox paths
  over a fixed outbox (`maxAttempts: 3`, injected fixed clock) —
  `recordAttempt` failure recording on a fresh pair, the 3-failure
  dead-letter boundary, `pending()` / `deadLetter()` listing over a
  fixed 1,000-pair ledger (700 pending, 300 dead-lettered),
  `acknowledge` clearing, `exportSnapshot`, and `restore` from the
  JSON-round-tripped snapshot — each with per-iteration self-checks
  pinning the counts and dead-letter state to hand-written
  expectations, and a mutation check proving a wrong pinned count
  fails the bench. README Benchmarks table refreshed from the same
  run (97 paths).

- Opt-in outbox retry runner `retryPayoutWebhookOutbox`
  (2026-11-10, backlog #1035, mirrors escrow #1034):
  `retryPayoutWebhookOutbox(outbox, deliverOne, opts?)`
  re-delivers a `PayoutWebhookOutbox`'s pending pairs — a success
  acknowledges (clears) the pair, a failure records one more
  attempt toward the dead letter, and dead-lettered pairs are never
  re-delivered. `opts` carries `maxRounds` (default 1), `backoffMs`
  (default 1000, exponential between rounds, same schedule as the
  delivery backoff), opt-in `jitterMs`, `maxConcurrency` (default 1,
  serial; same bounded-pool semantics as the fan-out cap), `signal`
  (abort stops at round boundaries with already-made attempts kept),
  plus injectable `sleepImpl`/`now` for deterministic tests. The
  runner is transport-agnostic: `deliverOne` wraps
  `deliverPayoutWebhook` and returns `result.ok` (this module
  reports delivery failure instead of throwing it). In-process
  only — it persists nothing, and a deployment that needs retries
  across restarts or processes must build them over shared storage.

- Fan-out concurrency cap `maxConcurrency` for
  `deliverPayoutWebhookToMany` (2026-11-10, backlog #1033, mirrors
  escrow #1032): `DeliverPayoutWebhookToManyOptions.maxConcurrency`
  is an opt-in positive integer bounding how many endpoint
  deliveries run at once — the fan-out becomes a bounded pool (a
  new endpoint starts only when one settles), so a 50-endpoint
  fan-out never opens 50 simultaneous connections. Unset, every
  endpoint starts at once, as before. Invalid values throw before
  any request, the same way as `maxEndpoints`; `overallDeadlineMs`
  keeps its meaning (the deadline still aborts every in-flight
  delivery, and an endpoint that has not started when the deadline
  fires is reported as a deadline failure with 0 attempts and no
  request made). Results stay in endpoint order, and
  `delivered`/`failed` count exactly what happened, either way.

- HMAC-signed snapshot envelopes for `PayoutWebhookOutbox`
  (2026-11-10, backlog #1031): `exportSignedSnapshot(secret)` wraps
  the unsigned snapshot in `{ v: 1, snapshot, mac }` (HMAC-SHA256
  over the canonical JSON of the snapshot, same envelope shape and
  canonical form as the #1011 dedupe envelope), and
  `restoreSignedSnapshot(envelope, secret, opts)` (alias
  `fromSignedSnapshot`) verifies the MAC in constant time before
  any snapshot parsing — a rewritten persisted file (a lowered
  `attempts` count resurrecting a dead letter, an inflated one
  killing retries, a forged `lastError`/`lastAt` or
  `(endpoint, eventId)` key) now fails closed at restore instead of
  silently rewriting the failure ledger. The secret is never
  written into the envelope, the two snapshot forms never accept
  each other, and the unsigned path is unchanged.

- Payout webhook delivery-failure ledger `PayoutWebhookOutbox`
  (backlog #1020): `recordAttempt({ endpoint, eventId, ok, status?,
  error?, at? })` counts consecutive failures per `(endpoint,
  eventId)` pair (default `maxAttempts: 3`, capped, later failures
  still refresh `lastError`/`lastAt`); `pending()` lists pairs not
  yet exhausted, `deadLetter()` lists pairs that have exhausted their
  retries, and a success (`ok: true`) or `acknowledge()` clears the
  pair so a later failure counts from 1 again. Pairs are keyed by
  `(endpoint, eventId)`, so one event fanned out by
  `deliverPayoutWebhookToMany` under a shared `eventId` still counts
  each endpoint independently. Unsigned snapshot round-trip
  (`exportSnapshot()` / `PayoutWebhookOutbox.restore()`, alias
  `fromSnapshot`) with strict fail-closed validation, in the same
  trusted-configuration posture as `PayoutEventDedupe`. Same counting
  rules as the sibling escrow `SettlementWebhookOutbox` (#1019).
  The outbox records only — it never retries, it is process-local,
  and `deliverPayoutWebhook` / `deliverPayoutWebhookToMany` behaviour
  is unchanged.

- HMAC-signed snapshot envelope for `PayoutEventDedupe` (backlog
  #1011): `exportSignedSnapshot(secret)` returns `{ v: 1, snapshot,
  mac }` with `mac` = HMAC-SHA256 over the canonical JSON of the
  snapshot, and `PayoutEventDedupe.restoreSignedSnapshot(envelope,
  secret, opts)` (alias `fromSignedSnapshot`) verifies the MAC in
  constant time before any snapshot parsing, so a rewritten persisted
  file — a deleted consumed `eventId`, an injected forged one, a
  shifted `seenAtMs` — fails closed at startup instead of silently
  reopening the double-payout window or discarding a legitimate
  payout. Same envelope shape and canonical form as the sibling
  escrow `SettlementEventDedupe` signed snapshot (#1010) and the
  rfc9421 `ReplayCache` signed snapshot. The unsigned snapshot stays
  accepted as trusted configuration and the two forms never accept
  each other; the secret is never written into the envelope and the
  MAC is integrity protection only, not encryption.

- HMAC-signed snapshot envelope for `TaskLifecycle` (backlog
  #1018): `exportSignedSnapshot(secret)` returns `{ v: 1, snapshot,
  mac }` with `mac` = HMAC-SHA256 over the canonical JSON of the
  whole snapshot, and `TaskLifecycle.restoreSignedSnapshot(envelope,
  secret, opts)` (alias `fromSignedSnapshot`) verifies the MAC in
  constant time before any snapshot parsing. The audit hash chain
  covers history entries only, so without the envelope a rewritten
  persisted file could push an SLA deadline back, loosen a budget or
  a policy, or clear consumed idempotency keys without breaking any
  history link; with it, any such rewrite fails closed at restore
  with no task produced. Same envelope shape and canonical form as
  the sibling escrow `Escrow` signed snapshot (#1017) and this
  repo's `PayoutEventDedupe` signed snapshot (#1011).
  `opts.auditSecret` is handed through to `fromJSON`, so a keyed
  history chain still needs its own key on restore; the envelope
  secret need not equal the audit secret. The unsigned snapshot stays
  accepted as trusted configuration and the two forms never accept
  each other; the secret is never written into the envelope and the
  MAC is integrity protection only, not encryption.

- Benchmark row for `tasksByFilters(tasks, { state?, actor?,
  event?, payoutRef? })` (backlog #1009): one combined-filter
  lookup over a fixed 6-task mixed batch mirroring the #990 test
  and the #1004 demo segment (a plain IN_REVIEW task, a disputed
  task, a task that went through a full dispute round and came back
  to IN_REVIEW, two PAID tasks settled under different refs, and a
  fresh task with no history), self-checked per iteration for the
  one-hit reviewer + IN_REVIEW + REJECT slice [BENCH-FILTER-03] in
  input order holding the same task object; the two-condition
  contrast [BENCH-FILTER-01, BENCH-FILTER-03], the payoutRef
  contrast [BENCH-FILTER-04], the empty-filter whole-batch return,
  and the unknown-state / unknown-event / empty-actor fail-fast
  errors are pinned once outside the timed loop. Measured
  2026-11-09 at ~106,333 ops/sec (9.40 µs/op); README Benchmarks
  prose, detail paragraph, and throughput table updated to
  ninety-one paths.

- CLI demo combined-filter segment (backlog #1004): `npm run demo`
  now shows `tasksByFilters()` over a fixed 6-task mixed batch —
  the board query `{ state: "IN_REVIEW", actor: "reviewer",
  event: "REJECT" }` selects only DEMO-092 (the task that went
  through a full dispute round and came back to review), and
  dropping the event condition widens the slice to DEMO-090 and
  DEMO-092, so each condition visibly narrows; the segment is
  self-checked against the hand-pinned hit lists and cross-checked
  by the demo tests against direct library calls.

- Combined batch filter `tasksByFilters(tasks, { state?, actor?,
  event?, payoutRef? })` (backlog #990): the combined counterpart
  to the single-axis selectors — returns, in input order, the tasks
  matching every condition given (AND), in a single pass over the
  batch, holding the same task objects. Each condition uses its
  single-axis selector's validation and matching rule (unknown
  state/event, empty or non-string actor/payoutRef all fail fast),
  and an empty condition object returns every task.

- Benchmark row for `tasksByEvent(tasks, event)` (backlog #982): one
  event-filter lookup over a fixed 6-task mixed-history batch (a
  disputed task, a never-disputed task, a twice-resubmitted task, an
  expired task, a second disputed task, and a fresh task with no
  history), self-checked per iteration for the one-hit RESUBMIT slice
  [BENCH-EVENT-03] in input order holding the same task object, so
  the twice-resubmitted task appears exactly once; the DISPUTE
  contrast [BENCH-EVENT-01, BENCH-EVENT-05], the EXPIRE contrast
  [BENCH-EVENT-04], and the unknown-event fail-fast are pinned once
  outside the timed loop. Measured 2026-11-08 at ~86,086 ops/sec
  (11.62 µs/op); README Benchmarks prose, detail paragraph, and
  throughput table updated to ninety paths.

- Batch filter `tasksByEvent(tasks, event)` (backlog #970): the
  event counterpart to `tasksByActor` — returns, in input order,
  every task whose audit history contains the given event, holding
  the same task objects. A task matches once no matter how many of
  its entries carry the event, terminal tasks match on their history
  exactly like any other task, and an unknown event (anything
  outside the `TaskEvent` set, including a state name such as
  `"DISPUTED"`) fails fast with
  `invalid tasksByEvent: unknown event "..."`, the same wording
  style as `tasksByState`. New `test/tasksByEvent.test.ts` pins the
  DISPUTE / RESUBMIT / EXPIRE slices, the twice-resubmitted
  single-appearance, the empty batch, the no-hit empty list, the
  unknown-event (typo, state name, non-string) rejections, input
  order, input immutability, the fresh-task no-history case, and
  terminal-task history matching.

- CLI demo gains an event-filter branch (backlog #979): four
  more tasks (DEMO-086–DEMO-089) slice the same batch by audit
  history — `tasksByEvent()` selects the disputed task, the
  twice-resubmitted task (matched once), and the expired task,
  while the fresh task matches no event. New
  `test/demo.test.ts` cases pin the three slices, the
  single-appearance of the twice-resubmitted task, the purity of
  all three filters, the printed lines, and the byte-identical
  determinism of the segment.

- `summarizeTaskSettlements(tasks)` batch settlement summary
  (backlog #966): the one-call form of the `totalQuoted` /
  `totalPaidOut` pair — task and `PAID` counts, `quotedTotal` and
  `paidTotal` in integer minor units, the `gap`
  (`quotedTotal - paidTotal`), the `mismatched` count (the
  `payoutMismatch` population), and the `unquotedPaid` /
  `unquotedPaidTotal` split that makes the gap identity visible in
  the numbers (`gap + unquotedPaidTotal` is the negated sum of the
  per-task deltas for every batch). Single-currency by
  construction — tasks carry no currency field, so multi-currency
  batches must be grouped by the caller first — and overflow is
  fail-fast, mirroring the two helpers it builds on. New
  `test/summarizeTaskSettlements.test.ts` pins the demo-batch
  numbers (6 tasks, 3 PAID, quoted 650000, paid 1634900, gap
  -984900, 1 mismatched, 1 unquoted PAID at 1009850), the empty
  batch, the two-unquoted deviation split, the all-quoted
  identity, non-PAID exclusion, minor-unit integer-ness
  (0.1 + 0.2), the quote-without-payout case, exact settlement,
  legacy-giant overflow, and purity. A
  `summarizeTaskSettlements` benchmark row measures the same shape
  over a fixed 10-task mixed batch.

- `diffTaskSnapshots` gains an `idempotencyKeysChanged` dimension
  (backlog #963): the consumed idempotency-key set is now compared
  order-insensitively (duplicates collapse, a snapshot without the
  field counts as the empty set), so a key consumed — or dropped on
  restore — between two stored snapshots is visible in the diff as
  a plain boolean. The key set is task state, not fixed
  configuration: it grows with every keyed dispatch, which is why
  it is reported while the budgets and the role policy stay
  deliberately excluded (the #890 config pins are updated to the
  new semantics). New `test/diffTaskSnapshotsIdempotencyKeys.test.ts`
  covers key added/dropped, same-set reorder, identical snapshots,
  legacy no-field snapshots, the empty-array/no-field equivalence,
  duplicate keys, orthogonality to the other five dimensions, and
  co-occurrence with a state change and with history appends. This
  mirrors the sibling `escrow-state-machine-ts` repo's
  `diffEscrowSnapshots` dimension of the same name (backlog #959).

- CLI demo gains a `totalQuoted` quoted-total branch (backlog #946):
  the finance pass now also sums the owed half of the settlement
  batch — `totalQuoted()` over the five screened tasks plus one more
  task (DEMO-085) ACCEPTed with a quote of 9999 and then REJECTed,
  pinning the owed total 6500 (2500 + 4000 across the 2 quoted PAID
  tasks; the quoteless PAID task, the two non-PAID tasks, and the
  rejected quoted task contribute 0) and the quoted-vs-settled gap
  -9849 (the batch settled more than it was quoted, because DEMO-001
  settled 10098.5 with no recorded quote). The probe task is built
  silently (bare dispatches, no printed drive — the patrol segments
  build their probe tasks the same way), so the subscription branch
  keeps its "sixth task" label. `DemoResult` gains `totalQuoted`
  and `quotedRejectedTask`; the README demo intro gains the branch.
  New demo test pins the totals, the probe task's history, and the
  printed lines verbatim.

- `totalQuoted` batch-sum benchmark row (backlog #935): `bench/bench.ts`
  measures `totalQuoted(tasks)` over its own fixed mixed batch of 10
  tasks (6 PAID with quotes, 2 PAID without a quote, 2 non-PAID
  carrying quotes that contribute 0), self-checked on every iteration
  against the hand-computed total 1175, with the empty batch pinned
  to 0 once outside the timed loop. The `buildPaidTask` bench helper
  now takes an optional `quotedAmount`, so a PAID task can be built
  without a quote; the README Benchmarks section gains the row and
  the prose description.

- `TaskLifecycleOptions.requireActor` opt-in actor-required enforcement
  (backlog #928): constructing a task with `{ requireActor: true }`
  makes every dispatch without an `actor` throw `actor required: …`
  (checked after the transition/RBAC/budget checks, before the
  idempotency key is consumed, so a rejected dispatch leaves no trace
  and consumes nothing). It complements `rolePolicy`, which only
  constrains the events it lists: `requireActor` covers all of them,
  and a listed event still needs a matching actor, not just any actor.
  Like `requirePayoutRef`, the switch is task configuration, not audit
  data — it is never written into the `toJSON()` snapshot, so a restored
  task re-enables it via `fromHistory(id, history, { requireActor: true })`.
  It guarantees an actor string is present, not who the actor really is
  (see the README FAQ on RBAC authentication). New
  `test/requireActor.test.ts` (11 cases).

- Watchdog executors take an optional `at` timestamp pin (backlog
  #925): `expireOverdueTasks(tasks, now, at)` and
  `actOnStaleTasks(tasks, action, maxAgeByState, now, at)` accept a
  `Date` or a canonical ISO-8601 string that stamps the default
  dispatch's audit entry, so a caller replaying a fixed screening
  instant gets deterministic watchdog entries instead of
  wall-clock stamps. Omitted, the wall clock applies as before. An
  `at` earlier than a task's last entry trips dispatch's
  non-decreasing check and lands as a per-task `{ expired: false,
  error }` / `{ acted: false, error }` — the batch continues; an
  invalid `at` throws `invalid at: …` before any task is touched.
  A custom `actOnStaleTasks` action manages its own timestamps, so
  `at` is ignored when one is passed (still validated fail-fast).
  The demo's stale execution branch now uses the default action +
  `at` instead of a custom action workaround. New
  `test/watchdogExecutorAt.test.ts` (12 cases).

- `tasksByPayoutRef` × `reconcilePayouts` pairing-consistency pins
  (backlog #922): both helpers pair tasks against an external payout
  reference by reading the `payoutRef` on the `PAYOUT_COMPLETE`
  entry, but nothing pinned that they cannot drift apart — the
  per-reference listing and the matched / task-only / amount-mismatch
  split are two spellings of one evidence rule. New
  `test/tasksByPayoutRefReconcileConsistency.test.ts` pins the
  existing semantics with no implementation change: over one shared
  mixed batch, for every ref the listing's ids equal the ids of the
  paired-group tasks whose completion entry carries that ref, a
  shared ref selects both batch tasks in input order and both land in
  `matched`, a no-ref PAID task enters `unreconciled` and no listing,
  a ledger-only ref and a request-only ref (on a PAID or a non-PAID
  task) select nothing, and the union over all refs equals the three
  paired groups exactly once each.

- `totalQuoted(tasks)` batch owed total (backlog #919): the pair of
  `totalPaidOut` and the batch form of the owed half that
  `payoutMismatch` compares per task. It sums the `quotedAmount` on
  each `PAID` task's last `ACCEPT` entry in integer minor units and
  returns major units, with the same honest rules as `totalPaidOut`
  — only `PAID` tasks contribute, a quoteless `ACCEPT` contributes 0,
  a `quotedAmount` on a non-`ACCEPT` entry is ignored, and overflow
  is fail-fast with `total quoted computation overflowed: inputs too
  large` (legacy `1e308` quotes and accumulation-only overflow both
  throw, never a silent `Infinity`). On a batch where every task
  carries both amounts, `totalQuoted - totalPaidOut` equals the sum
  of `quoted - paid` over the tasks `mismatchedPayouts` flags.
  `test/totalQuoted.test.ts` pins the 15 cases, including the
  premise that a second `ACCEPT` is impossible through the live
  machine, so last-wins is by construction.

- CLI demo parsing branch gains a quoted-total string cross-check
  (backlog #960): the demo's minor-unit parsing segment already
  parsed the finance-pass total as a string ("16349.00" -> 1634900,
  cross-checked against the conversion branch), but the #946-pinned
  quoted total 6500 had no string form in the segment. It now
  parses "6500.00" -> 650000 and asserts equality with
  `toMinorUnits(totalQuotedValue)`, printed as a `quoted total:`
  line immediately after the finance-pass total line.
  `DemoResult` gains `parseMinorUnitsQuotedTotal`; the demo test
  pins the value, the library cross-check, the printed line, and
  its order after the finance-pass total row.

### Changed

- `unreconciledPayouts()` now also flags a PAID task whose
  `PAYOUT_COMPLETE` entry carries a `payoutRef` but no `payoutAmount`
  (2026-11-11, backlog #1046, post-hoc counterpart to the #1045
  `requirePayoutAmount` up-front gate): a reference without a settled
  amount cannot be checked against a ledger by amount, so it stays
  unreconciled. An amount of 0 still counts as recorded (a zero-value
  settlement is still a settlement); only a missing amount is flagged.
  `reconcilePayouts()` follows the same population — a task-side
  amount missing lands in `unreconciled` and its ledger row stays
  `ledgerOnly`, while a ledger-side amount missing still pairs on the
  reference alone. Behavior change: a "ref without amount" settlement
  previously counted as reconciled. The demo's reconciliation branch
  gains a third PAID task (DEMO-096, ref `xfer-91c8`, no amount, no
  quote) that is flagged by `unreconciledPayouts()` only, and
  `totalPaidOut` is unchanged at 16349. Eight new tests pin the new
  screen rule, the 0-amount pass, the unchanged no-ref rule, the
  non-PAID exclusion, the request-only-ref case, the fromJSON
  verdict, and purity; the aging, NDJSON, and reconcile-consistency
  tests were extended to the same population.

- `exactOptionalPropertyTypes` enabled (2026-11-10, backlog #1037,
  mirrors escrow #1036 and the rfc9421 #1021 pilot): optional config
  properties (`TaskLifecycleOptions`, `DispatchOptions`,
  `TasksByFiltersOptions`, `AuditChainOptions`, `SubscribeOptions`,
  `BuildPayoutWebhookOptions`, `BuildPayoutWebhooksOptions`,
  `VerifyPayoutWebhookOptions`, `PayoutEventDedupeOptions`,
  `PayoutWebhookOutboxOptions`, `PayoutWebhookOutboxRetryOptions`,
  `DeliverPayoutWebhookOptions`, `DeliverPayoutWebhookToManyOptions`,
  `PayoutWebhookEndpoint`) no longer accept an explicit `undefined`
  assignment — omitting the field is the only way to take the default.
  Data shapes that genuinely carry `undefined` at runtime are
  annotated `| undefined` instead (`TaskHistoryEntry` hash/prevHash,
  `PayoutWebhookPayload` payoutRef/payoutAmount/quotedAmount,
  `PayoutWebhookOutboxAttempt` at, `DeliverWebhookResult` status,
  `ResolvedDeliverOptions` signal). Internal forwarding omits unset
  values via conditional spread instead of passing `undefined`
  through. Tests that documented the old "explicit undefined behaves
  like unset" behavior now pin omission instead. New
  `test/exactOptionalPropertyTypes.test.ts` pins both sides with
  `@ts-expect-error` cases plus one runtime case. This is a small
  type-level breaking change; there is no runtime behavior change.

### Fixed

- `payoutAging` bench fixture went stale at backlog #1046
  (2026-11-11): the fixture's supposedly reconciled task carried a
  payoutRef but no payoutAmount, which #1046 made unreconciled, so
  the bench failed its load-time self-check (`bench-age-reconciled`
  landed in over30Days with age 99) and `npm run bench` could not run
  at all. The reconciled stand-in now carries a payoutAmount of 100
  as well, restoring the fixture's stated shape (one reconciled task
  excluded from every bucket); no library code changed.

- `getSlaDeadline` / `clearSlaDeadline` reject unknown states like
  `setSlaDeadline` does (2026-11-12, backlog #1082): both now throw
  `invalid SLA deadline: unknown state …` before touching the
  deadline map, so `clearSlaDeadline("OPNE")` can no longer look
  like a successful clear and `getSlaDeadline("OPNE")` can no longer
  be mistaken for "no deadline set". The no-argument
  `clearSlaDeadline()` still clears every state, and a known state
  with no deadline still reads back `undefined`. 9 tests in
  `test/slaUnknownState.test.ts`.

- `reconcilePayouts()` compares a shared `payoutRef` as a batch
  total (2026-11-11, backlog #1054): several PAID tasks sharing
  one reference are one transfer, so the ledger row's amount is
  now checked against the SUM of the sharing tasks' settled
  amounts (integer minor units, the `totalPaidOut()` cents
  convention), not against each task's amount in turn. The old
  per-task comparison was wrong in both directions: a row
  recording the batch total flagged every task as mismatched (a
  false positive), while a row recording one task's amount
  matched every task and hid the money the ledger never recorded
  (a double payment the library failed to catch). Equal sums
  match the whole group; a difference puts every task in the
  group into `amountMismatch`, each entry carrying its own
  `taskAmount` and the group's sum as the new optional
  `groupAmount` field on `ReconcileAmountMismatch`. A reference
  carried by exactly one task keeps the per-task comparison and
  carries no `groupAmount`. A group member with no recorded
  amount stays `unreconciled` and contributes nothing to the sum;
  a ledger row with no amount still pairs the whole group on the
  reference alone. 12 tests in
  `test/reconcilePayoutsSharedRef.test.ts`, plus the two
  `test/reconcilePayouts.test.ts` cases and the shared-ref
  `test/tasksByPayoutRefReconcileConsistency.test.ts` fixture that
  pinned the old semantics (their ledger rows now record the
  batch total, 60 for two tasks at 30).

- `tasksByFilters` rejects unknown filter keys fail-closed (backlog
  #1013): the combined filter previously read only the four known
  axes (`state`, `actor`, `event`, `payoutRef`), so a typo'd key
  such as `states` was silently ignored and the call returned the
  unfiltered batch. The entry now scans `filters` against the
  four-key whitelist before any value is validated, so an unknown
  key throws `invalid tasksByFilters: unknown filter "<name>"`
  naming the key, and a non-object `filters` argument throws a
  configuration error instead of surfacing a `TypeError` from the
  first property read. Mirrors the escrow state machine's
  `escrowsByFilters` guard (backlog #1012), which has three axes
  and no `payoutRef` counterpart. Six new tests in
  `test/tasksByFilters.test.ts` pin the four typo/case variants
  naming the key, the legal+unknown mix throwing before any
  filtering, the five non-object shapes, the whitelist winning
  over value validation, the four-axis slice unchanged, and
  explicitly-undefined legal keys still meaning "condition absent".

- `TaskLifecycleOptions` unknown fields now fail closed (backlog
  #1006): the constructor scans `opts` against a `TASK_OPTION_FIELDS`
  whitelist before any field is consumed, so a typo'd key such as
  `maxResubmit` throws `invalid task options: unknown option
  "maxResubmit"` instead of silently running with the default
  unlimited budget. Non-object `opts` are rejected the same way.
  `fromHistory` inherits the guard through the constructor; `fromJSON`
  builds its own options object from the parsed snapshot, so it can
  never carry an unknown field. Mirrors the escrow state machine's
  `ESCROW_OPTION_FIELDS` guard (backlog #548). New
  `test/taskOptionsUnknownFields.test.ts` (10 cases) pins the
  all-nine-legal-fields construction with the budget really biting,
  five typo/case variants naming the field, the legal+unknown mix
  throwing before any field is consumed, the empty/omitted-opts
  paths, and both `fromHistory` directions.

- `buildPayoutWebhooks` rejects a duplicate `eventId` in the batch
  (backlog #998): the batch previously kept no record of the
  `eventId`s it had already issued, so a buggy `eventIdFactory`
  (counter reset, fixed value) shipped two signed payout webhooks
  under one `eventId`, and a receiver deduplicating on `eventId`
  dropped the second payout as an apparent duplicate while the
  sender believed it delivered. The batch now keeps the set of
  issued `eventId`s: a repeated id fails only that entry as
  `{ taskId, error }` with `duplicate eventId "…" in batch: eventIds
  must be unique within a batch` — never signed, never occupying a
  slot — and later entries are still attempted. Only issued ids are
  recorded, so a failed build never claims its id and a later task
  may legitimately reuse that value. This is the dataquest-side peer
  of escrow's `buildSettlementWebhooks` issuedEventIds guard. New
  `test/payoutWebhookBatchDuplicateEventId.test.ts` (8 cases) pins
  the fixed-value factory (first signed, second the duplicate
  error), the still-attempted later entry, the failed build not
  claiming its id, the unaffected distinct-id factory, the verbatim
  error text, the unmasked empty/non-string factory validation
  errors, and the unaffected single build.

- `buildPayoutWebhooks` rejects a repeated `taskId` in the batch
  (backlog #997): the batch previously mapped tasks with no
  de-duplication, so one task listed twice produced two signed
  payout webhooks with different `eventId`s, and a receiver
  deduplicating on `eventId` could not tell they were the same
  payout. The batch now scans `taskId`s up front and throws
  `buildPayoutWebhooks: duplicate taskId "…" in batch: …` before
  building anything (all duplicated ids named, each once) — the
  escrow-side peer of the `buildSettlementReports`
  duplicate-`escrowId` guard (#993). The single
  `buildPayoutWebhook` is unaffected, and entries with no string
  id keep their per-task failure. New
  `test/payoutWebhookBatchDuplicateTaskId.test.ts` (8 cases) pins
  the fail-closed throw, the never-called `eventIdFactory`, the
  non-PAID duplicate pair, multiple duplicates, the unchanged
  distinct-id path, the unaffected single build, the malformed
  entry behavior, and the unchanged empty-secret error.
  (backlog #954): the gap `totalQuoted(tasks) - totalPaidOut(tasks)`
  was documented as unconditionally equal to the sum of `quoted -
  paid` over the tasks `mismatchedPayouts` flags. That holds if and
  only if every `PAID` task in the batch carries a recorded quote —
  the demo batch already falsifies the unconditional reading (gap
  -9849 against a -249.5 delta sum; the -10098.5 difference is
  DEMO-001's quoteless settlement). The JSDoc now states the premise
  and the deviation rule (the gap additionally absorbs the settled
  amounts of quoteless `PAID` tasks); the README reconciliation
  section carries the same premise. New
  `test/totalQuotedGapBoundary.test.ts` (7 cases) pins the
  demo-batch numbers, the all-quoted identity, the multi-quoteless
  deviation sum, the all-quoteless negated settled total, the
  no-payout-amount quoteless case, the empty batch, and non-PAID
  exclusion.

- `toMinorUnits` rejects non-finite input (backlog #844): the
  converter was `Math.round(amount * 100)` with no finiteness check,
  so `toMinorUnits(1e308)` silently returned `Infinity` and any
  caller downstream of the conversion could carry it onward. It now
  throws `minor units conversion overflowed: …` for a non-finite
  input (NaN, ±Infinity) and for a finite input whose minor-unit
  product overflows the double range, while normal, negative,
  sub-cent-rounding, and large-but-finite conversions are unchanged.
  `totalPaidOut` translates a settled entry's conversion failure back
  into its documented #838 message, so its read-side error contract
  is unchanged; `parseHistory`'s legacy acceptance is untouched.
  `test/toMinorUnitsFinite.test.ts` pins the overflow/NaN rejections,
  the large-finite boundary, the unchanged round-trips, the
  no-partial-result throw, and the `totalPaidOut` message
  translation.

### Added

- CLI demo minor-unit string-parsing branch (backlog #916): the demo
  never showed `parseMinorUnits` even though the parser has unit
  tests and a benchmark row. A new demo segment parses nine fixed
  reconciliation strings — the #853 fixtures (positive, zero,
  negative, whitespace-trimmed, `-0.00` parsing to `0` never `-0`)
  — plus the finance-pass total itself as a string (`"16349.00"` →
  1634900, cross-checked against the conversion branch's integer),
  and pins three illegal shapes to their exact fail-fast wording
  (sub-cent `"12.345"`, thousands separator `"1,234.56"`,
  scientific notation `"1.2e3"`). `DemoResult` gains
  `parseMinorUnitsCases` / `parseMinorUnitsTotal` /
  `parseMinorUnitsRejected`; `test/demo.test.ts` gains a structure
  test (independent re-parsing, ordering, printed lines) and a
  byte-identical determinism test, and the golden output grows by
  16 lines.
- Benchmark `parseMinorUnits` row (backlog #913): a fixed 10-vector
  corpus (positive, zero, negative, whitespace-trimmed, `-0.00`
  parsing to `0` never `-0`, and the MAX_SAFE_INTEGER boundary
  `"90071992547409.91"`), self-checked per iteration against the
  hand-pinned minor units, with the thousands-separator, scientific
  notation, sub-cent, and one-cent-past-safe-integer shapes pinned
  to their exact fail-fast errors outside the timed loop. This run
  measured ~289,603 ops/sec (3.45 µs/op) on Node v24.22.1 / AMD
  EPYC 9D25; only the new row was added to the README Benchmarks
  table — the other rows are retained from the 2026-11-04 run,
  because this run's shared host was heavily loaded (the unchanged
  `tasksByActor` row measured 58,274 ops/sec here versus 334,426 on
  2026-11-04), so a whole-table refresh from this run would have
  misrepresented the other paths.

- CLI demo state visit budget branch (backlog #910): the demo never
  showed `maxVisitsByState` even though the budget has unit tests and
  a benchmark row. A new demo segment drives two fixed-timestamp
  tasks — DEMO-083 with `{ CAPTURING: 2 }` takes one RESUBMIT round
  inside the budget (2 of 2 visits used) and has its second RESUBMIT
  rejected with the pinned `state visit budget exhausted: CAPTURING
  already visited 2 of 2 times` error, state and history untouched,
  while the unbudgeted DEMO-084 runs the same two RESUBMIT rounds
  and both pass (the library default is unlimited). `DemoResult`
  gains `visitBudgetTask` / `visitBudgetCap` / `visitBudgetError` /
  `visitBudgetStateAfterReject` / `visitBudgetHistoryLengthAfterReject`
  / `visitBudgetDefaultTask` / `visitBudgetDefaultResubmitRounds`;
  `test/demo.test.ts` gains a structure test (independent re-drive
  of the same budget, ordering, printed lines) and a byte-identical
  determinism test, and the golden output grows by 31 lines.
- CLI demo payout-reference reverse-lookup branch (backlog #909):
  the demo never showed `tasksByPayoutRef` even though the helper
  has unit tests and a benchmark row. A new demo segment drives six
  fixed-timestamp tasks — two PAID tasks settled under "xfer-88f2",
  one under "xfer-99g3", one settled with no reference, one stopped
  at PAYOUT_PENDING whose REQUEST_PAYOUT names "xfer-88f2", and one
  fresh DRAFT task — and prints both lookups with the exclusion
  reasons (only a `PAYOUT_COMPLETE` entry counts as settlement
  evidence). `DemoResult` gains `payoutRefTasks` / `payoutRefFound`
  / `payoutRefOtherFound`; `test/demo.test.ts` gains a structure
  test (independent re-screening, purity, ordering) and a
  byte-identical determinism test, and the golden output grows by
  56 lines.
- `payoutAging` × `reconcilePayouts` unreconciled-population pins
  (backlog #893): the three helpers are three hand-written spellings
  of one rule — a PAID task is unreconciled when its
  `PAYOUT_COMPLETE` entry carries no `payoutRef` (or it has no
  completion entry at all) — but nothing pinned that they cannot
  drift apart. New `test/payoutAgingReconcileConsistency.test.ts`
  pins the existing semantics with no implementation change: over
  one shared mixed batch, `reconcilePayouts(...).unreconciled` ids
  equal `unreconciledPayouts(...)` ids, the four `payoutAging`
  buckets' union (unknown bucket included) holds the same id set,
  a ref on `REQUEST_PAYOUT` alone does not reconcile, a ledger row
  carrying that request-only ref stays `ledgerOnly` without pulling
  the task out of the unreconciled group, and ledger presence
  (populated vs empty) does not change unreconciled membership.
- `diffTaskSnapshots` configuration-exclusion pins (backlog #890):
  the helper's documented "configuration is deliberately not reported"
  rule had no test backing it, so a future change that reported a
  budget, policy, or consumed-key change would drift silently. New
  `test/diffTaskSnapshotsConfig.test.ts` pins the existing semantics
  with no implementation change: each of `maxResubmits`,
  `maxDisputes`, `maxVisitsByState`, `rolePolicy`, and consumed
  `idempotencyKeys` differing alone diffs to `{}`, all five differing
  at once still diffs to `{}`, and a config change co-occurring with
  a dispatch (plus an SLA deadline) reports only the state, history,
  and SLA keys. Each single-field case first asserts the two snapshots
  really carry different values for that field, so the empty diff
  cannot pass vacuously.
- Benchmark `tasksByPayoutRef` row (backlog #888): a fixed 6-task
  batch (two PAID tasks settled under "xfer-bench-01" with a
  different-ref task between them, one PAID task settled under
  "xfer-bench-02", one request-only PAID task, one no-ref PAID
  task, and one fresh DRAFT task), self-checked per iteration
  for the two-hit slice in input order holding the same task
  objects, with the contrast ref and empty / non-string ref
  fail-fast pinned outside the timed loop. This run measured
  ~17,237 ops/sec (58.01 µs/op) on Node v24.22.1 / AMD EPYC 9D25;
  only the new row was added to the README Benchmarks table —
  the other rows are retained from the 2026-11-04 run, because
  this run's shared host was heavily loaded (the unchanged
  `payoutAging` row measured 5,992 ops/sec here versus 14,305
  on 2026-11-04), so a whole-table refresh from this run would
  have misrepresented the other paths.
- Benchmark `payoutAging` row (backlog #885): a fixed 10-task batch
  under one fixed `now` (seven unreconciled PAID tasks across all
  four buckets including the 7-day and 30-day endpoints, one
  unknown stand-in, one reconciled task, and one PAYOUT_PENDING
  task), self-checked per iteration for the four bucket counts
  and the pinned age days, with an invalid `now` pinned to its
  exact fail-fast error outside the timed loop. This run measured
  ~14,305 ops/sec (69.91 µs/op) on Node v24.22.1 / AMD EPYC 9D25;
  the README Benchmarks table is refreshed from the same run.
- Benchmark `diffTaskSnapshots` row (backlog #882): a 25-entry
  before snapshot (five REJECT/RESUBMIT review cycles, one OPEN SLA
  deadline) against its 28-entry after snapshot (PAYOUT_PENDING SLA
  deadline added, APPROVE/REQUEST_PAYOUT/PAYOUT_COMPLETE settling
  900), self-checked per iteration for the four changed keys and the
  appended seq range 26..28, with identical-pair and rewritten/
  truncated-history checks outside the timed loop. This run measured
  ~5,474 ops/sec (182.67 µs/op) on Node v24.22.1 / AMD EPYC 9D25;
  the README Benchmarks table is refreshed from the same run.
- Demo payout-aging segment (backlog #878): three demo tasks
  (DEMO-073/074/075) driven to PAID with no payoutRef and
  completing 1, 15, and 41 whole days before the fixed now
  2026-04-10, plus a DEMO-076 unknown stand-in (a PAID task
  with no PAYOUT_COMPLETE entry, unreachable via validated
  construction), printing the `payoutAging` result — one task
  per bucket (under7Days, days7To30, over30Days, unknown).
  The segment asserts its pinned shape in-process (a broken
  fixture fails the demo instead of printing wrong buckets)
  and is pinned by two new demo tests (structured buckets +
  byte-identical double-run lines); the golden demo output
  grows from 696 to 732 lines.

- Demo snapshot-diff segment (backlog #875): one demo task
  (DEMO-072) driven to APPROVED and snapshotted, then given a
  PAYOUT_PENDING SLA deadline (advisory, no history entry) and
  driven through REQUEST_PAYOUT + PAYOUT_COMPLETE (ref
  "xfer-diff-01", 900) to PAID, printing the `diffTaskSnapshots`
  result — stateChanged APPROVED -> PAID, payoutChanged
  undefined -> 900, historyAppended seq 7..8, slaChanged {} ->
  { PAYOUT_PENDING: "2026-04-20T09:00:00.000Z" } — plus two
  equal snapshots diffing to `{}`. The segment asserts its
  pinned shape in-process (a broken fixture fails the demo
  instead of printing a wrong diff) and is pinned by two new
  demo tests (structured diff + byte-identical double-run
  lines); the golden demo output grows from 677 to 696 lines.

- Benchmark `reconcilePayouts` external-ledger reconciliation row
  (backlog #872): `bench/bench.ts` now measures one five-way
  reconciliation over a fixed 5-task batch against a 4-row ledger
  (matched, taskOnly, ledgerOnly, amountMismatch, unreconciled —
  per-iteration self-check on the five group counts and the matched
  amount 350, duplicate ledger reference pinned to its exact
  fail-fast error outside the timed loop). README Benchmarks prose
  and the full table are refreshed from one real `npm run bench`
  run on 2026-11-04 (this run: reconcilePayouts ~40,619 ops/sec).

- Unreconciled-payout aging helper `payoutAging(tasks, now)`
  (backlog #870): buckets exactly the `unreconciledPayouts()`
  population by whole days since the `PAYOUT_COMPLETE` entry —
  `under7Days`, `days7To30` (7 up to, not including, 30 days),
  `over30Days` (30 days or more), and `unknown` for a task with no
  completion entry at all — so finance ops chase the oldest
  unevidenced settlements first instead of hand-computing a time
  difference per task. Each dated bucket carries `{ id, ageDays }`
  (floor; a future-dated completion counts as 0, never negative);
  reconciled and non-PAID tasks appear in no bucket. Pure, like the
  screen it ages. Pinned by `test/payoutAging.test.ts` (bucket
  endpoints at exactly 7 and exactly 30 days, sub-day floor,
  unknown bucket, last-completion-wins, future-clamp, purity, and
  invalid-`now` fail-fast).
- Demo external-ledger reconciliation segment (backlog #867):
  four PAID demo tasks (DEMO-068–DEMO-071) paired against a
  three-row external ledger through `reconcilePayouts`, printing
  one example of each group — matched, taskOnly, ledgerOnly,
  amountMismatch, and unreconciled — with the hand-pinned
  amounts (1200 matched, 800 task-only, 950 ledger-only, 1500
  vs 1400 mismatched, 600 unreconciled). The segment asserts
  its pinned shape in-process (a broken fixture fails the demo
  instead of printing a wrong reconciliation) and is pinned by
  two new demo tests (structured groups + byte-identical
  double-run lines); the golden demo output grows from 633 to
  677 lines.
- Snapshot comparison helper `diffTaskSnapshots(a, b)` (backlog
  #864): reports only what changed between two snapshots of the
  same task — `stateChanged`, `payoutChanged` (settled
  `PAYOUT_COMPLETE` amount, `undefined` when none recorded),
  `historyAppended` (appended entries with their seq range), and
  `slaChanged` (full before/after deadline maps, key order ignored).
  Equal snapshots diff to `{}`; a rewritten, truncated, or
  seq-breaking later history throws a divergence error instead of
  being reported as progress, as do snapshots of different tasks.
  Pure, with detached copies in the result; it compares snapshots
  and does not re-validate transitions or the hash chain.
  `test/diffTaskSnapshots.test.ts` pins the empty diff, the
  state/history/payout/SLA branches, the key-order rule, the three
  divergence throws, the cross-task throw, and purity.

- External-ledger reconciliation helper `reconcilePayouts(tasks,
  ledger)` (backlog #859): pairs `PAID` tasks against ledger rows
  (`{ payoutRef, payoutAmount? }`) by the `PAYOUT_COMPLETE` entry's
  reference, returning `{ matched, taskOnly, ledgerOnly,
  amountMismatch, unreconciled }` — the two-sided gap the task-side
  screens cannot see (a task the ledger never paid, a ledger
  payment no task accounts for). Several tasks may share one
  reference; an amount disagreement is reported only when both
  sides recorded an amount and they differ exactly; a duplicated or
  malformed ledger row fails fast. Pure, no dispatch.

- Opt-in `requirePayoutRef` gate for payout webhooks (backlog
  #856): `buildPayoutWebhook(task, secret, { requirePayoutRef: true
  })` now refuses to build a notification for a `PAID` task whose
  `PAYOUT_COMPLETE` entry carries no `payoutRef` — the build-side
  counterpart to the dispatch-side gate, for callers whose receivers
  cannot act on a payout they cannot trace to an external transfer.
  The batch path `buildPayoutWebhooks` passes the option through
  per task, so a gated task records a `{ taskId, error }` result and
  never blocks the rest of the batch. Default off: ref-less `PAID`
  tasks keep building with the field omitted, exactly as before, and
  a missing `payoutAmount` alone never trips the gate.
  `test/payoutWebhookRequirePayoutRef.test.ts` pins the single-build
  throw, the with-ref build-and-verify, the default/explicit-off
  unchanged behavior, the amount-only throw, the non-`PAID` state
  error taking precedence, and the batch per-task isolation with
  input order preserved.

- Strict decimal amount parser `parseMinorUnits(text)` (backlog
  #853): the string counterpart to `toMinorUnits` for
  reconciliation and CSV-import callers — `"12.34"` becomes `1234`,
  `"-0.50"` becomes `-50`, and it round-trips with
  `formatMinorUnits`. Only an optional minus, at least one digit,
  and at most 2 decimal places are accepted (surrounding whitespace
  trimmed); thousands separators, scientific notation, a leading
  `+`, a bare or trailing decimal point, internal whitespace, and
  empty or non-string input all fail fast, and the conversion is
  exact integer arithmetic, rejecting amounts past
  `Number.MAX_SAFE_INTEGER` instead of returning a rounded-off
  integer. `test/parseMinorUnits.test.ts` pins the conversions, the
  whitespace and `-0` rules, the round-trip, the rejection table,
  and the safe-integer boundary.

- Batch filter `tasksByPayoutRef(tasks, payoutRef)` (backlog #850):
  the payout-reference counterpart to `tasksByActor` — returns, in
  input order, every task whose `PAYOUT_COMPLETE` entry carries the
  given reference, so a reconciliation run can answer "which tasks
  did this transfer settle" without hand-writing a history scan.
  Only the completion entry counts (the same evidence rule
  `unreconciledPayouts` uses): a reference on `REQUEST_PAYOUT` alone
  or on any other event never matches, and an empty or non-string
  reference fails fast instead of silently returning an empty list.
  `test/tasksByPayoutRef.test.ts` pins the multi-task hit, the
  request-only and early-event non-matches, exact case-sensitive
  matching, input order, purity, the fail-fast rejections, and the
  agreement with `unreconciledPayouts` on the completion-entry rule.

- Benchmark `nextSlaDeadline` scheduler row (backlog #847):
  `bench/bench.ts` now measures one scheduler pick over a fixed
  8-task batch (earliest future current-state deadline wins, 12-hour
  tie keeps input order, terminal / overdue / departed-state
  deadlines excluded, per-iteration self-check on the hand-pinned
  NSL-01 winner and deadline). README Benchmarks prose and the full
  table are refreshed from one real `npm run bench` run on
  2026-11-03 (this run: nextSlaDeadline ~38,560 ops/sec).

- CLI demo `nextSlaDeadline` scheduler branch (backlog #841): the
  demo now shows the #835 helper on seven tasks under the same
  fixed screening `now` as the approaching branch — DEMO-061
  (OPEN, deadline 12 hours out) wins over DEMO-062 (ACCEPTED,
  earlier deadline on OPEN, a left state), DEMO-063 (ABANDONED
  terminal, earliest deadline of all), DEMO-064 (overdue) and
  DEMO-065 (no deadline), and DEMO-066 wins the DEMO-066/DEMO-067
  tie on input order. `DemoResult` gains `nextSlaTasks` /
  `nextSlaNext` / `nextSlaTieTasks` / `nextSlaTieNext`, and
  `test/demo.test.ts` pins the branch in-process, its
  byte-identical double run, and the golden demo output.

- `nextSlaDeadline(tasks, now)` scheduler helper (backlog #835): the
  escrow `nextEscrowDeadline` counterpart for the SLA side — it returns
  the single task whose current-state SLA deadline comes next as
  `{ task, deadline }` (canonical ISO), or `undefined` when no task
  qualifies. Only non-terminal tasks with a deadline on their current
  state, strictly after `now`, are candidates, so a deadline exactly
  at `now` (overdue, `expiredTasks`' job), a terminal task's deadline,
  and a deadline set for a state the task has already left are all
  excluded; ties keep input order. It is pure (never dispatches) and
  exported as `nextSlaDeadline`/`NextSlaDeadline` from the package
  entry; an invalid `now` throws `invalid now: expected a valid Date`.
  `test/nextSlaDeadline.test.ts` pins the mixed-batch pick, the
  left-state exclusion, the at-`now` boundary, tie stability, the
  empty/no-candidate cases, the fail-fast `now`, purity, repeat-run
  determinism, and the state-change retirement rule.

- `TaskLifecycleOptions.maxVisitsByState` per-state visit budget
  (backlog #832): a map of state → positive-integer cap on how many
  times the task may enter that state — the state-level counterpart to
  the `maxResubmits`/`maxDisputes` event budgets, for tasks bouncing
  between states (CAPTURING ↔ REJECTED) without bound. A visit counts
  as 1 for the task's initial state (the first history entry's `from`,
  or the current state when the history is still empty) plus 1 per
  history entry landing in that state, so the used counts derive from
  the append-only history and survive persistence: `toJSON()` stores a
  non-empty map in the snapshot envelope (an empty map is omitted),
  `fromJSON()` restores it, and `fromHistory(id, history,
  { maxVisitsByState })` re-attaches it; a snapshot whose history
  already exceeds a budget still rehydrates (the budget governs future
  dispatches only). Invalid maps (unknown state, non-positive or
  non-integer budget, non-object) throw `invalid option:
  maxVisitsByState …` at construction, and malformed envelopes throw
  `invalid snapshot: maxVisitsByState …`; the dispatch check runs
  after the transition, RBAC, and event-budget checks and appends
  nothing on rejection. `test/stateVisitBudget.test.ts` pins the
  counting rule (including the already-spent budget-1 CAPTURING case),
  the DRAFT initial-count rule, unlisted-state freedom, check
  ordering, snapshot/fromHistory round-trips, and the REJECTED and
  IN_REVIEW re-entry cases.

- `TaskLifecycleOptions.slaDeadlines` constructor option (backlog
  #829): per-state advisory SLA deadlines attached up front
  (`{ OPEN: …, ACCEPTED: … }`), validated and normalized to
  canonical ISO by the same bar `setSlaDeadline` applies singly —
  an unknown state, a non-Date/non-string value, a non-object map,
  or an unparseable date throws at construction and no task is
  created. `fromHistory(id, history, { slaDeadlines })` passes the
  option through the constructor, closing the gap where deadlines
  were the one piece of configuration that could not be re-attached
  after a history-only rebuild (unlike rolePolicy/maxDisputes);
  `toJSON()` shape is unchanged (it already carries
  `slaDeadlines`). `setSlaDeadline` itself now also fails fast on
  an unknown state instead of silently storing it; `test/
  constructorSlaDeadlines.test.ts` pins the option, the
  `isOverdue`/`expiredTasks` agreement, the fromHistory
  re-attach + continued dispatch, and the snapshot round-trip.

- `expectedSeq` guard through settlement demo segment (backlog #826):
  new DEMO-060 section in `src/demo.ts` carries the optimistic
  concurrency guard past CAPTURING to the settlement it exists to
  protect — a stale `expectedSeq` 6 `PAYOUT_COMPLETE` carrying an
  idempotency key is rejected with the pinned dispatch-conflict
  error and consumes nothing, not even the key, so building a
  payout webhook while the task is still PAYOUT_PENDING is
  refused with the pinned not-PAID error; the same key retried
  with the fresh `expectedSeq` 7 settles the task to PAID
  (payoutRef `xfer-demo-seq-settle`, payoutAmount 106.3), its
  signed webhook builds under a fixed eventId and verifies over
  its payload, and a same-key repeat with `expectedSeq` 8 is a
  no-op with history still at 8 entries; `test/demo.test.ts`
  pins the segment in-process, its printed lines verbatim, the
  golden demo output, and two-run determinism.

- Payout webhook freshness window x `PayoutEventDedupe` receiver-flow
  benchmark row (backlog #824): new
  `benchVerifyPayoutWebhookFreshnessDedupe` in `bench/bench.ts`
  measures what the freshness-only rows and the verify x dedupe row
  never measured together — one measured op runs an in-window
  delivery that verifies under the two-sided window
  (`{ maxAgeMs, maxFutureSkewMs, now }`) and records as a first
  sighting, its redelivery that verifies again and reports
  duplicate, and an over-age delivery (signed 1 ms past `maxAgeMs`)
  that verifies false and records nothing, proven by its claimed
  id still recording as first-seen afterwards; outside the timed
  loop the over-age body is pinned to verify without a window but
  fail under it, and the exactly-`maxAgeMs`-old boundary body is
  pinned to verify and record.

- Payout webhook freshness window x `PayoutEventDedupe` combination
  coverage (backlog #819): new
  `test/payoutWebhookFreshnessDedupe.test.ts` pins what no freshness
  file and no dedupe file pinned together: a stale payload
  (`now - at > maxAgeMs`) and an over-future-window payload
  (`at - now > maxFutureSkewMs`) both verify false and record
  nothing, so the same eventId re-signed with a fresh `at` is still
  a first sighting; an in-window payload is accepted once and then
  reported duplicate; freshness failures pollute neither the dedupe
  counters nor an already-seen verdict; and the inclusive
  boundaries (exactly `maxAgeMs` old, exactly `maxFutureSkewMs`
  ahead) both verify and record.

- Payout webhook x `expireOverdueTasks` combination coverage
  (backlog #815): new `test/payoutWebhookExpireOverdue.test.ts`
  pins what no payout-webhook file and no watchdog file pinned
  together: in a mixed batch (overdue OPEN + PAID + not-overdue
  OPEN) the watchdog expires only the overdue task and its result
  carries the EXPIRE audit entry (OPEN -> EXPIRED, `system`
  actor) that also ends the task history; the expired task builds
  no payout webhook (the only-PAID guard refuses it with an
  explicit non-PAID error); the PAID task is never attempted by
  the watchdog and its webhook still builds and verifies; the
  not-overdue task keeps its state and history and builds no
  webhook; a PAID task with a past deadline for its own state is
  still terminal, never attempted, and keeps its webhook; and an
  expired task cannot reach PAID afterwards, so no webhook can
  ever follow the expiry.

- Payout webhook secret rotation x future-skew combination coverage
  (backlog #814): new `test/payoutWebhookRotationFutureSkew.test.ts`
  pins what no rotation file and no future-skew file pinned
  together: an old-secret notification stamped inside the future
  window passes under `secrets: [new, old]` in either list order,
  as does a new-secret one; a stamp beyond the window fails
  whichever listed secret signed it; the future boundary stays
  inclusive for a rotated secret (exactly at it passes, 1ms past
  fails); an expired rotated payload is still bounded by
  `maxAgeMs` when a future window is also set, while a fresh
  rotated payload passes both bounds; and a wrong-secret list and
  a tampered body both fail inside the window, so the passes are
  not vacuous.

- Payout webhook x `expectedSeq` combination coverage
  (backlog #813): new `test/payoutWebhookExpectedSeq.test.ts`
  pins what no payout-webhook file and no `expectedSeq` file
  pinned together: a stale-seq PAYOUT_COMPLETE throws a dispatch
  conflict, leaves the task in PAYOUT_PENDING with history
  untouched, and builds no webhook (the only-PAID guard refuses
  it); an ahead seq conflicts the same way; a fresh-seq retry
  settles to PAID and its webhook carries the settlement
  payoutRef/payoutAmount and the ACCEPT quote and verifies
  (tampered body and wrong secret both fail); and a conflict
  consumes no idempotency key, so the same key retries
  successfully and only then is consumed.

- Payout webhook fan-out x resubmit payoutRef benchmark row
  (backlog #804): `bench/bench.ts` gains the bench variant of the
  #803 combination row — a rejected, resubmitted, then paid task
  fanned out to 4 endpoints under the plain fan-out fixture
  (fake fetch, zero network, fixed clock), self-checked every
  timed iteration: one measured op is a fresh eventId's 4 first
  sightings, each copy carrying the new PAYOUT_COMPLETE
  payoutRef (never the REJECT entry's ref) and verifying under
  its own endpoint secret, plus a pre-recorded old eventId's
  re-fan-out reporting 4 duplicates (the resubmit reopens no
  dedupe window). The Benchmarks table is refreshed from this
  run's real output (78 rows).

- Payout webhook fan-out x dedupe x resubmit combination coverage
  (backlog #803): new `test/payoutWebhookFanoutResubmit.test.ts`
  pins what no payout-webhook fan-out file and no resubmit file
  pinned together: a resubmitted task's payout fanned out to 4
  endpoints is accepted as a first sighting by every receiver, the
  payload carries the new PAYOUT_COMPLETE payoutRef (not the REJECT
  entry's ref) under one shared eventId with per-endpoint
  signatures, an old eventId recorded before the resubmit stays a
  duplicate on all four receivers after the new fan-out while the
  new eventId's own replay is a duplicate too, a second fan-out of
  the same eventId yields byte-identical wire bodies that every
  receiver reports as duplicates, two distinct eventIds for the
  same resubmitted settlement are both first sightings on fresh
  receivers (dedupe keys on eventId, not taskId/payoutRef), and a
  resubmitted task still in CAPTURING cannot fan out at all (the
  only-PAID error fires before any fetch). No source change: the
  combination was untested, not unimplemented.

- Payout webhook x NDJSON restore combination coverage (backlog
  #802): new `test/payoutWebhookNdjsonRestore.test.ts` pins what
  no payout-webhook file and no NDJSON file pinned together: a
  PAID task rebuilt from its shipped NDJSON log (restored under
  its original id, since the log carries no id) builds a
  payload-identical, signature-identical payout webhook (same
  payoutRef, payoutAmount, and quotedAmount, same eventId and
  timestamp), the restored history is deep-equal with state PAID
  and the payout fields riding on the PAYOUT_COMPLETE line itself,
  the restored webhook verifies while a tampered body and a wrong
  secret both fail, a payout line tampered to a negative amount
  fails import with its NDJSON line number and a payout line
  rewritten to another valid amount is caught by the hash chain
  so no webhook can be produced from either damaged log, a
  non-PAID task restored from NDJSON still cannot build a
  webhook, blank-line-tolerant NDJSON restores the same webhook,
  and two restored tasks keep their own payoutRefs. No source
  change: the combination was untested, not unimplemented.

- Payout webhook x snapshot restore combination coverage (backlog
  #801): new `test/payoutWebhookSnapshotRestore.test.ts` pins what
  no payout-webhook file and no snapshot file pinned together: a
  PAID task restored through a JSON stringify/parse round-trip
  builds a payload-identical, signature-identical payout webhook
  (same payoutRef, payoutAmount, and quotedAmount, same eventId
  and timestamp), the restored webhook verifies while a tampered
  body and a wrong secret both fail, a failed dispatch on the
  restored PAID task (PAID is terminal) leaves an already-built
  webhook untouched, snapshots with a tampered payoutAmount or a
  history entry removed mid-chain fail restore so no webhook can
  be produced from them, and a non-PAID task restored from a
  snapshot still cannot build a webhook. No source change: the
  combination was untested, not unimplemented.

- Payout webhook fan-out x limits x secret rotation combination
  coverage (backlog #792): new
  `test/payoutWebhookFanoutLimitsRotation.test.ts` pins the
  combination the limits file and the rotation file leave unpinned:
  an over-`maxEndpoints` batch (4 endpoints under a cap of 3)
  throws before any request with zero fetch calls and zero dedupe
  records, before rotation (old secrets) and after it (new
  secrets); a rotated in-limit batch of 3 endpoints delivers
  byte-identical bodies (shared eventId) with per-endpoint
  signatures, each copy verifying under its own new secret and
  failing under its retired old secret (single-secret and
  candidate-list forms, with no cross-endpoint verification); and
  a refused over-cap batch after rotation adds zero dedupe
  records — prior first sightings stay at size 1, the
  never-delivered fourth receiver stays at size 0, and replaying
  the rotated eventId is still a duplicate. No source change: the
  combination was untested, not unimplemented.

- Payout webhook x resubmit combination coverage (backlog #791):
  new `test/payoutWebhookResubmit.test.ts` pins the resubmitted
  task's webhook: its payload carries the new PAYOUT_COMPLETE
  payoutRef (not a ref on the earlier REJECT entry), its first
  delivery is a first sighting and its redelivery a duplicate, an
  eventId recorded before the resubmit is still a duplicate when
  replayed afterwards while the new eventId is a first sighting,
  two distinct eventIds for the same resubmitted settlement are
  both first sightings (dedupe keys on eventId, not taskId or
  payoutRef), a tampered resubmitted webhook records nothing, and
  a task mid-resubmit (CAPTURING or PAYOUT_PENDING) still throws
  the only-PAID build error. No source change: the combination
  was untested, not unimplemented.

- `deliverPayoutWebhookToMany` limits x `PayoutEventDedupe`
  benchmark row (backlog #790): new
  `benchDeliverPayoutWebhookToManyLimitsDedupe` measures the
  fan-out limits x dedupe receiver flow per timed op over the
  fixed 4-endpoint fan-out fixture — an over-cap batch (4
  endpoints under `maxEndpoints` 3) throws the pinned
  configuration error with zero fetch calls and zero dedupe
  records, then the in-limit fan-out records 4 first sightings,
  one per endpoint's independent dedupe, and its redelivery
  reports 4 duplicates; the README Benchmarks table is refreshed
  from this run (77 rows, new row 2,035 ops/sec). No source
  change: the combination was unbenchmarked, not unimplemented
  (the #761 test row pins the fan-out limits x dedupe
  combination on the test side).

- Payout webhook `X-Event-Id` x `PayoutEventDedupe` combination
  coverage (backlog #779): new
  `test/payoutWebhookEventIdDedupe.test.ts` (7 cases) pins the
  combination the two single-feature suites never exercised together
  — the same eventId built twice carries a byte-identical
  `X-Event-Id` header on both deliveries and the receiver accepts
  the first and reports the second as a duplicate; different
  eventIds carry different headers and are both first sightings; a
  tampered body fails verification, records nothing, and the true
  delivery afterwards is still a first sighting; the unsigned header
  never drives the dedupe decision (a redelivery with a spoofed
  header is still a duplicate on the verified body eventId, and a
  first delivery with a spoofed header is still accepted); a missing
  header never blocks dedupe either (a headerless delivery is still
  accepted on its verified body eventId and its redelivery is still
  a duplicate); retry attempts carry the same header, so a retry is
  a redelivery for dedupe purposes; and reusing one eventId across
  two different tasks still dedupes the second delivery. No source
  change: the combination was untested, not unimplemented.

- `deliverPayoutWebhookToMany` x `PayoutEventDedupe` x `jitterMs`
  benchmark row (backlog #778): new
  `benchDeliverPayoutWebhookToManyJitterDedupe` measures the
  fan-out x dedupe x jitter receiver flow per timed op over the
  fixed 4-endpoint fan-out fixture — a jittered fan-out (one
  endpoint on a 500 / 500 / 200 script with call-level
  `jitterMs` 1000, two sleeps inside [100, 1100] and [200, 1200],
  byte-identical retry bodies) records 4 first sightings, one
  per endpoint's independent dedupe, and its jittered redelivery
  reports 4 duplicates; the README Benchmarks table is refreshed
  from this run (76 rows, new row 3,530 ops/sec). No source
  change: the combination was unbenchmarked, not unimplemented
  (the #774 test row pins the fan-out x dedupe x jitter
  combination on the test side).

- Payout webhook fan-out x `PayoutEventDedupe` x `jitterMs`
  combination coverage (backlog #774): new
  `test/payoutWebhookFanoutDedupeJitter.test.ts` (3 cases) pins the
  combination the fan-out/dedupe (#740) and fan-out/jitter (#714)
  suites never exercised together — a 500/500/200 endpoint sleeps
  twice inside the jitter windows, resends byte-identical bodies,
  and its successful delivery is still a first sighting (sender-side
  retries are not receiver-side duplicates); an endpoint that
  exhausts its retries records nothing, so a later true delivery of
  the same eventId is still accepted and only its re-presentation
  reports duplicate, without disturbing sibling dedupes; and one
  endpoint's jittered retries never make a sibling's first delivery
  a duplicate. No source change: the combination was untested, not
  unimplemented.

- Payout webhook `Idempotency-Key` x `PayoutEventDedupe` combination
  coverage (backlog #768): new
  `test/payoutWebhookIdempotencyKeyDedupe.test.ts` (6 cases) pins the
  combination the two single-feature suites never exercised together
  — the same eventId built twice carries a byte-identical
  `Idempotency-Key` header on both deliveries and the receiver
  accepts the first and reports the second as a duplicate; different
  eventIds carry different headers and are both first sightings; a
  tampered body fails verification, records nothing, and the true
  delivery afterwards is still a first sighting; the unsigned header
  never drives the dedupe decision (a redelivery with a spoofed
  header is still a duplicate on the verified body eventId, and a
  first delivery with a spoofed header is still accepted); retry
  attempts carry the same header, so a retry is a redelivery for
  dedupe purposes; and reusing one eventId across two different
  tasks still dedupes the second delivery. No source change: the
  combination was untested, not unimplemented.
- `deliverPayoutWebhookToMany` x secrets rotation x `PayoutEventDedupe`
  benchmark row (backlog #766): new
  `benchDeliverPayoutWebhookToManyRotationDedupe` measures the
  fan-out x rotation x dedupe receiver flow per timed op over the
  fixed 4-endpoint fan-out fixture — a fresh fan-out's 4 copies
  each verify through their endpoint's rotation candidate list
  `[new, old]` (the fan-out signs with the old secret, so every
  copy pays one failed HMAC trial before the match) and record as
  first sightings on their independent dedupes, the redelivery
  fan-out's 4 copies verify again but report duplicate, and a
  tampered copy fails rotation verification, so the receiver never
  reaches the dedupe step (proven by the tampered copy's claimed id
  still recording as first-seen afterwards). No source change: the
  combination was unbenchmarked, not unimplemented (the #756 test
  row pins the fan-out x dedupe x rotation combination on the
  test side). This run: 3,445 ops/sec (290.26 µs/op),
  Node v24.22.1.
- NDJSON x snapshot RBAC recovery asymmetry coverage (backlog #764):
  new `test/ndjsonRbacAsymmetry.test.ts` (4 cases) pins the recovery
  asymmetry the two single-feature suites never exercised together —
  a JSON snapshot round-trip preserves the `rolePolicy`, so a
  contributor is still refused the gated arbitration event, while
  an NDJSON history restored via `fromHistory()` without a
  re-attached policy restores state and history but is unrestricted
  (the log carries no policy, and the NDJSON text contains neither
  the policy field nor the moderator name), and re-attaching the
  same policy on `fromHistory()` gates again. No source change:
  the asymmetry is documented behaviour, pinned so NDJSON is never
  mistaken for a policy-restore channel.
- `payoutWebhookFanoutLimits` x `PayoutEventDedupe` combination coverage
  (backlog #761): new `test/payoutWebhookFanoutLimitsDedupe.test.ts`
  (2 cases) pins the combination the two single-feature suites never
  exercised together — an over-`maxEndpoints` batch refused before
  any request, leaving all four receivers' dedupes empty, and a
  3-endpoint batch where one endpoint's retries are exhausted on
  500s while the other two endpoints record first sightings, the
  failed endpoint's dedupe stays empty despite two wire attempts,
  and its later true delivery of the same eventId is still a first
  sighting. No source change: the combination was untested, not
  unimplemented (the dataquest-side peer of escrow #758).
- `payoutWebhookFanoutDedupe` x secret rotation combination coverage
  (backlog #756): new `test/payoutWebhookFanoutDedupeRotation.test.ts`
  (5 cases) pins the combination the two single-feature suites never
  exercised together — one old-signed eventId fanned out to 4
  endpoints, each receiver verifying under its `[new, old]` candidate
  list and recording a first sighting in its own `PayoutEventDedupe`;
  re-delivery reporting duplicate on all four receivers with
  per-receiver hits/misses; a tampered delivery verifying false,
  recording nothing, and leaving the true delivery first-seen; a
  new-signed copy of the same eventId still reporting duplicate on
  all four receivers while a fresh eventId is processed; and an
  unrelated-secret copy rejected with the true delivery still
  first-seen. No source change: the combination was untested, not
  unimplemented (the dataquest-side peer of escrow #755).
- `expireOverdueTasks` x `subscribe` benchmark row (backlog #754):
  new `benchExpireOverdueTasksSubscribe` measures one watchdog batch
  expiry pass plus its subscription fan-out per timed op over the
  fixed 12-task watchdog batch, rebuilt fresh on every iteration
  with a collecting listener subscribed to every task before
  `expireOverdueTasks` — self-checked per iteration for exactly 3
  notifications, the WD-01 / WD-10 / WD-12 EXPIREs each carrying
  its audit entry, because only those three can expire and the
  failed WD-06 attempt notifies nobody; outside the timed loop, a
  failure-isolated batch notifies nobody for its stuck task while
  the rest still expires, and an unsubscribed batch stays silent
  while the executor still expires. No source change: the
  combination was unbenchmarked, not unimplemented (the #748 test
  row pins the same combination). This run: 2,753 ops/sec
  (363.28 µs/op), Node v24.22.1.
- `expireOverdueTasks` x `subscribe` combination coverage (backlog
  #748): new `test/expireOverdueSubscribe.test.ts` (5 cases) pins the
  combination the two single-feature suites never exercised together
  — a watchdog-driven expiry notifies exactly once with the EXPIRE
  audit entry (frozen, matching the history last entry and the
  executor's reported entry), a batch notifies only its attempted
  tasks once each while not-overdue, deadline-free, and terminal
  tasks stay silent, a failure-isolated IN_REVIEW task notifies
  nobody and stays untouched while the rest of the batch still
  expires, an unsubscribed listener stays silent while the executor
  still expires, and a throwing listener is isolated so the executor
  action and its peer still complete. No source change: the
  combination was untested, not unimplemented.
- `actOnStaleTasks` x `subscribe` benchmark row (backlog #746):
  new `benchActOnStaleTasksSubscribe` measures one watchdog batch
  ABANDON pass plus its subscription fan-out per timed op over
  the fixed 12-task watchdog batch, rebuilt fresh on every
  iteration with a collecting listener subscribed to every task
  before the default ABANDON action — self-checked per iteration
  for exactly 1 notification, the WD-04 ABANDON ACCEPTED ->
  ABANDONED carrying its audit entry, because only WD-04 can be
  abandoned and the three failed attempts notify nobody; outside
  the timed loop, a notify-only action notifies nobody and an
  unsubscribed batch stays silent while WD-04 is still abandoned.
  No source change: the combination was unbenchmarked, not
  unimplemented (the #732 test row pins the same combination).
  This run: 827.3 ops/sec (1208.80 µs/op), Node v24.22.1. The
  README Benchmarks table is refreshed from this run (72 -> 73
  rows).
- Payout webhook `deliverPayoutWebhookToMany` x `PayoutEventDedupe`
  fan-out receiver-flow benchmark row (backlog #744): new
  `benchDeliverPayoutWebhookToManyDedupe` measures one fan-out
  receiver pass per timed op over the plain fan-out fixture — a
  fresh fan-out of one eventId to 4 endpoints, each copy verified
  under its own endpoint's secret and recorded as a first sighting
  on that endpoint's independent dedupe, followed by a redelivery
  fan-out of the same eventId whose 4 copies verify again but
  report duplicate — the bench variant of the #740 test row,
  which neither the fan-out-only row nor the single-endpoint
  receiver-flow row exercises together. No source change: the
  combination was unbenchmarked, not unimplemented. This run:
  2,819 ops/sec (354.68 µs/op), Node v24.22.1. The README
  Benchmarks table is refreshed from this run (71 -> 72 rows).
- Payout webhook `deliverPayoutWebhookToMany` x `PayoutEventDedupe`
  endpoint-isolation coverage (backlog #740): new
  `test/payoutWebhookFanoutDedupe.test.ts` (5 cases) pins the
  combination the single-endpoint receiver flow (#726) and the
  fan-out suite never exercised together — one fan-out to 4
  endpoints where every receiver accepts its own per-endpoint-signed
  copy of one shared eventId as a first sighting, re-delivery to
  the same endpoint reporting duplicate on all four receivers, an
  eventId recorded at endpoint A alone leaving endpoint B's first
  delivery of the same eventId accepted (per-receiver dedupe state,
  never shared across endpoints), a tampered delivery to one
  endpoint recording nothing anywhere so its true delivery is still
  first-seen, and a wire body recorded for A being rejected by B's
  receiver (wrong-endpoint secret) without touching B's dedupe. No
  source change: the isolation was untested, not unimplemented.
- `actOnStaleTasks` x `subscribe` combination coverage (backlog
  #732): new `test/staleActionSubscribe.test.ts` (7 cases) pins the
  combination the two single-feature suites never exercised together
  — a watchdog-driven default ABANDON notifies exactly once with the
  ABANDON audit entry (frozen, matching the history last entry and
  the executor's reported entry), a batch notifies only its acted
  tasks once each while fresh and terminal tasks stay silent, a
  policy-refused task (ABANDON allowlist without `system`) notifies
  nobody and stays untouched before its allowlisted actor can still
  abandon it with a notification, a failed ABANDON transition
  notifies nobody and leaves no trace, a notify-only custom action
  notifies nobody, an unsubscribed listener stays silent while the
  executor still abandons, and a throwing listener is isolated so
  the executor action and its peer still complete. No source change:
  the combination was untested, not unimplemented.
- Payout webhook `verifyPayoutWebhook` x `PayoutEventDedupe`
  receiver-flow benchmark row (backlog #729): new
  `benchVerifyPayoutWebhookDedupe` measures one receiver pass per
  timed op over the fixed signed webhook — a first sighting
  (genuine body verifies, fresh id records as first-seen), its
  redelivery (same body verifies again, same id reports
  duplicate), and a tampered delivery (tampered body verifies
  false, so the receiver never reaches the dedupe step, proven
  by a later genuine delivery carrying the tampered delivery's
  claimed id still recording as first-seen) — the bench variant
  of the #726 test row, which neither the verify-only rows nor
  the dedupe-only rows exercise together. No source change:
  the combination was unbenchmarked, not unimplemented. This
  run: 18,645 ops/sec (53.63 µs/op), Node v24.22.1. The README
  Benchmarks table is refreshed from this run (70 -> 71 rows).
- Payout webhook `verifyPayoutWebhook` + `PayoutEventDedupe`
  receiver-flow coverage (backlog #726): new
  `test/payoutWebhookVerifyDedupe.test.ts` (7 cases) pins the
  documented verify-then-record order the two single-feature suites
  never exercised together — a first verified delivery is accepted
  and its verified re-delivery reports duplicate, a tampered body
  verifies false and records nothing so the true delivery is still
  first-seen, a forged delivery for an already-seen eventId is
  rejected with dedupe stats untouched, the same eventId is
  first-seen again at exactly the TTL boundary, a rotation-window
  old-signed delivery is deduplicated exactly like a new-signed
  one, an all-mismatch candidate pair verifies false and records
  nothing, and an empty `secrets` array throws a configuration
  error (not `false`) while recording nothing. No source change:
  the combination was untested, not unimplemented.
- Payout webhook `verifyPayoutWebhook` secrets-rotation x
  maxFutureSkewMs combination benchmark row (backlog #723): new
  `benchVerifyPayoutWebhookRotationFutureSkew` measures the
  old-signed fixed webhook under `{ secrets: [new, old],
  maxFutureSkewMs: 300000, now: at - 60s }` — one failed HMAC trial
  before the second-candidate match, then the freshness gate, in
  that order — with outside-the-loop probes pinning the inclusive
  skew boundary under rotation, the 1 ms beyond-window rejection
  despite a successful rotation match, and the all-mismatch
  candidate pair failing both inside and beyond the window
  (skew-independent). No source change: the combination was
  unbenchmarked, not unimplemented. This run: 55,566 ops/sec
  (18.00 µs/op), Node v24.22.1; README Benchmarks table refreshed
  to all 70 rows from this run, dated 2026-10-30.
- Single-endpoint `deliverPayoutWebhook` maxRetryDelayMs x jitterMs
  combination coverage (backlog #720): new
  `test/payoutWebhookMaxRetryJitter.test.ts` (6 cases) pins the
  combined semantics the two single-option suites never exercised
  together — an over-cap 429 hint sleeps exactly `maxRetryDelayMs`
  with jitter configured (jitter never pushes the clamped wait over
  the cap), an under-cap hint sleeps exactly the hint with no jitter
  added, a no-hint 500 stays inside the `[backoff, backoff +
  jitterMs]` window, `jitterMs: 0` with an over-cap hint still sleeps
  exactly the cap, an unparsable hint falls back to the jittered
  backoff that the cap never clamps, and invalid cap/jitter
  combinations throw before any request is made. No source change:
  the combination was untested, not unimplemented (`retryDelayMs`
  already clamps hints without jitter and only jitters the
  hint-less backoff).
- DISPUTE rolePolicy x maxDisputes budget ordering combination coverage
  (backlog #717): new `test/rbacDisputeBudget.test.ts` (6 cases) pins
  the gate order inside `dispatch()` when both DISPUTE gates would
  fail: an unauthorized actor (or a missing actor) still gets the
  `actor not authorized for DISPUTE` error rather than the budget
  error, the authorized actor gets `dispute budget exhausted: 1 of 1
  DISPUTEs already used`, neither failed dispatch leaves a history
  trace or consumes budget, an unauthorized rejection before the
  budget is spent leaves the single appeal intact, the ordering
  survives a `toJSON()`/`fromJSON()` round-trip (used count derived
  from history, policy and budget restored from the snapshot), and
  the transition check still precedes both gates. No source change:
  the combination was untested, not unimplemented (`dispatch()`
  already checks the policy before the budget).
- Payout webhook fan-out x jitterMs combination coverage (backlog
  #714): new `test/payoutWebhookFanoutJitter.test.ts` (7 cases) pins
  that `deliverPayoutWebhookToMany` forwards call-level and
  per-endpoint `jitterMs` into each endpoint's retry schedule: all
  four endpoints answering 500/500/200 succeed with each endpoint's
  sleeps inside `[backoff, backoff + jitterMs]` per attempt,
  `jitterMs: 0` keeps the exact exponential schedule on every
  endpoint, a per-endpoint value overrides the call-level one in
  both directions (0 cancels it, a wider/narrower value wins), sleep
  records never cross-wire between concurrently delivered endpoints
  (distinct per-endpoint backoffs stay distinct), the jittered
  fan-out still carries one shared `eventId` with per-endpoint
  signatures, and one endpoint's jittered retries never delay a
  sibling. No source change: the combination was untested, not
  unimplemented (`deliverPayoutWebhookToMany` already resolves
  `endpoint.jitterMs ?? call-level jitterMs`).
- Payout webhook fan-out x Retry-After cap combination benchmark
  (backlog #710): `bench/bench.ts` gains
  `benchDeliverPayoutWebhookToManyRetryCap` — per iteration, one
  4-endpoint fan-out where the billing endpoint answers 429 with a
  `Retry-After: 30` hint then 200 and the other three answer 200
  immediately, under call-level `maxRetryDelayMs` 5000 and
  `backoffMs` 100: the 429 endpoint reports
  `{ ok: true, attempts: 2, status: 200 }` with exactly one recorded
  sleep of exactly 5000 ms (the hint clamped, never the raw 30 s or
  the 100 ms base), the healthy endpoints report
  `{ ok: true, attempts: 1, status: 200 }` with zero sleeps, and all
  four bodies are byte-identical copies of the shared `eventId`.
  Outside the timed loop, per-endpoint signatures verify under each
  endpoint's own secret, a below-cap `Retry-After: 2` hint is
  honored exactly at 2000 ms, and a 500 carrying a `Retry-After`
  header ignores the hint for the 100 ms backoff. No source change:
  the combination was unbenchmarked, not unimplemented. README
  Benchmarks prose and table refreshed from this run (69 paths;
  new row 2,842 ops/sec). The same commit also repairs the bench
  delivery-headers row, which backlog #701's HTTPS default had left
  red: the loopback `http://127.0.0.1` delivery now passes the
  explicit `allowInsecureHttp: true` opt-in the demo and header
  tests already use, so `npm run bench` is green again.
- Stale-action x RBAC combination coverage (backlog #707): new
  `test/staleActionRolePolicy.test.ts` (4 cases) pins that
  `actOnStaleTasks()`'s default `system`-actor ABANDON is gated per task
  by `rolePolicy`: a batch mixing an admitted task, a refused task, and
  a policy-free task abandons exactly the admitted ones, reports the
  RBAC refusal as a per-task outcome (never throwing out of the batch,
  refused task first or not), leaves the refused task untouched with no
  seq gap for its allowlisted actor, and that caller-supplied custom
  actions are not gated by the default `system` actor. No source change:
  the combination was untested, not unimplemented.
- Payout webhook fan-out x Retry-After cap combination coverage
  (backlog #704): `test/payoutWebhookFanoutRetryCap.test.ts` (2 cases)
  pins that a 429 `Retry-After: 30` on one fan-out endpoint is
  clamped to the call-level `maxRetryDelayMs` (5000 ms here, not
  30 seconds) before its retry while the sibling endpoint succeeds
  untouched, and that a 500 carrying a `Retry-After` header does not
  take the hint — it falls back to the 100 ms exponential backoff,
  the same rule as the single-endpoint path. No source change: the
  combination was untested, not unimplemented
  (`deliverPayoutWebhookToMany` already resolves
  `endpoint.maxRetryDelayMs ?? call-level maxRetryDelayMs`).
- Payout webhook HTTPS enforcement by default (backlog #701):
  `DeliverPayoutWebhookOptions.allowInsecureHttp` (default `false`)
  rejects an `http:` URL in `deliverPayoutWebhook` before any request
  is made (zero fetch calls) with the pinned `cannot deliver payout
  webhook: insecure http url rejected: use https or set
  allowInsecureHttp: true` configuration error, checked after URL
  parsing and the http/https protocol whitelist; a non-boolean opt-in
  is itself a configuration error. `PayoutWebhookEndpoint` gains the
  same per-endpoint override, resolved as
  `endpoint.allowInsecureHttp ?? call-level allowInsecureHttp` in
  `deliverPayoutWebhookToMany`, where a rejected endpoint is reported
  for that endpoint alone and never blocks the others. Existing
  loopback-http call sites (the idempotency / X-Event-Id / jitter
  tests and demo segments) now pass the explicit opt-in. README
  Webhooks section and SECURITY.md gain the transport-security
  statement, with the honest limit that plaintext rejection is not
  certificate validation or TLS pinning. New
  `test/payoutWebhookHttpsEnforcement.test.ts` (11 cases): default
  rejection with zero fetch calls, opt-in delivery, https unaffected,
  fan-out per-endpoint opt-in on/off, call-level opt-in, verbatim
  rejection message, check order (URL parse -> protocol whitelist ->
  https check), illegal opt-in type (single + per-endpoint), and an
  uppercase HTTP scheme still rejected.
- NDJSON x unreconciled-payout screening combination benchmark
  (backlog #700): `bench/bench.ts` gains
  `benchNdjsonUnreconciledPayouts` — per iteration, each of the 12
  screening-batch PAID tasks is exported with `historyToNdjson`,
  parsed back with `historyFromNdjson`, and rebuilt with
  `TaskLifecycle.fromHistory`, then the rebuilt batch is screened
  with `unreconciledPayouts`. The per-iteration self-check pins
  every rebuilt task's id, PAID state, and 8-entry history,
  byte-identical re-exported NDJSON, and exactly the hand-computed
  unreconciled ids (BENCH-SCR-03 / -06 / -09 / -12) in batch order.
  This run: ~118.9 ops/sec (8408.80 µs/op), Node v24.22.1 / AMD
  EPYC 9D25 shared host; README Benchmarks table refreshed to the
  full 68-row run (67 -> 68 rows, dated 2026-10-29). No source
  change: the combination was untested at bench level, not
  unimplemented (unit coverage is backlog #687).
- SLA batch expiry x event-level RBAC combination coverage
  (backlog #699): `test/expireOverdueRolePolicy.test.ts` (6 cases)
  pins that `expireOverdueTasks` — which dispatches EXPIRE as the
  `system` actor — expires exactly the overdue tasks whose EXPIRE
  policy admits `system` (including a policy listing `system` among
  other roles, and a policy covering only other events), reports a
  policy that excludes `system` as a per-task `expired: false`
  outcome with the pinned `actor not authorized for EXPIRE:
  "system" is not in [ops-lead]` error (never throwing out of the
  batch, even when the refused task comes first), leaves the refused
  task's state and history untouched with no result entry, and leaves
  it usable afterwards — its allowed actor can still EXPIRE it with
  no seq gap. No source change: the combination was untested, not
  unimplemented.
- DISPUTE budget x payout-reference gate combination coverage
  (backlog #698): `test/disputePayoutRef.test.ts` (5 cases) pins
  that a task which spent its one DISPUTE on a won appeal
  (REJECTED -> DISPUTED -> APPROVED via ARBITRATE_APPROVE) still
  has PAYOUT_COMPLETE without a payoutRef rejected with the pinned
  `payout reference required: …` error, leaving history length,
  seq continuity, and the history-derived DISPUTE count untouched,
  and then settles with a ref; a rejected payout consumes no
  idempotency key; the DISPUTE budget stays exhausted after a lost
  appeal round even with the gate on; the same round without the
  gate settles without a ref; and `fromHistory` re-attaches both
  switches together. No source change: the combination was
  untested, not unimplemented.
- Payout webhook fan-out x secret rotation combination coverage
  (backlog #697): `test/payoutWebhookFanoutRotation.test.ts` (5 cases)
  pins that one fan-out to a legacy endpoint (old secret) and a
  migrated endpoint (new secret) delivers byte-identical bodies
  (shared eventId and `at`), each signed with its own secret; each
  copy verifies under `{ secrets: [new, old] }` and `[old, new]`,
  never under the other endpoint's single secret, and a
  single-candidate window rejects exactly the retired copy
  (`[new]` rejects legacy only, `[old]` rejects migrated only) while
  an unrelated secret fails both copies; a 500 legacy endpoint
  exhausts only its own retries and never blocks the migrated
  delivery or its rotation verification. No source change: the
  combination was untested, not unimplemented.
- NDJSON history export x unreconciled-payout screening combination
  coverage (backlog #687): `test/ndjsonUnreconciled.test.ts` (5 cases)
  pins that a mixed batch (ref PAID, no-ref PAID, request-only-ref
  PAID, PAYOUT_PENDING, EXPIRED) screens identically before and after
  a per-task NDJSON -> `fromHistory` round-trip, with state and full
  history deep-equal; a ref on REQUEST_PAYOUT alone still leaves the
  task unreconciled after the hop (the screen reads the
  PAYOUT_COMPLETE entry, and NDJSON does not promote the request ref
  onto it); a second hop keeps the screening identical; and damaged
  payout lines fail closed with the NDJSON line number
  (`invalid ndjson: line 8: …` for a negative payoutAmount and for
  an empty payoutRef on the PAYOUT_COMPLETE line). No source change:
  the combination was untested, not unimplemented.
- Watchdog `actOnStaleTasks` notify-only benchmark row
  (backlog #686): `bench/bench.ts` adds an
  `actOnStaleTasks notify-only (12 mixed-state tasks, fresh fixture)`
  row — the reminder-loop shape (record the id, dispatch nothing)
  that the demo's notify-only loop uses, previously invisible
  beside the default-ABANDON executor row. One timed pass rebuilds
  the same 12-task watchdog batch fresh (for parity with the other
  executor rows, even though the action mutates nothing), runs
  `actOnStaleTasks` with a notify-only action, and self-checks
  every iteration: 4 notifications in batch order (WD-01, WD-04,
  WD-06, WD-08), every outcome acted with no error and no audit
  entry, and byte-identical states and histories across the whole
  batch. This run: ~2,478 ops/sec (403.58 µs/op), against ~912.1
  ops/sec for the default-ABANDON row — the gap is the dispatch
  plus hash-chained audit entry the notify path skips, with the
  fixture rebuild and byte self-checks still inside the timed
  region. No source change: the path was unmeasured, not
  unimplemented. README Benchmarks table refreshed from this run.
- Payout webhook fan-out x jitterMs benchmark row
  (backlog #685): `bench/bench.ts` adds a
  `deliverPayoutWebhookToMany jitterMs fan-out (4 endpoints)` row
  — the combination the single-endpoint jitter row and the plain
  fan-out row each cover alone. One timed pass is two fan-outs:
  a jittered 4-endpoint fan-out (every endpoint on a 500 / 500 /
  200 script, backoffMs 100, maxAttempts 3, jitterMs 1000) whose
  per-endpoint sleeps must land inside [100, 1100] and
  [200, 1200], and a zero-jitter control fan-out sleeping exactly
  [100, 200] per endpoint; every endpoint must report
  `{ ok: true, attempts: 3, status: 200 }` with exactly 3 fetch
  calls, so a retrying endpoint never consumes or blocks
  another's budget. Each endpoint records its own sleeps,
  because the deliveries run concurrently and a shared recorder
  could not pin per-endpoint windows; the exact [100, 700]
  spread stays pinned by the single-endpoint row, since
  concurrent endpoints share the global `Math.random` and draw
  order is nondeterministic. Every endpoint's final call body
  carries the shared eventId and verifies under its own secret
  (pinned outside the timed loop). No source change: the
  combination was unmeasured, not unimplemented. README
  Benchmarks table refreshed from this run.
- RESUBMIT budget x payoutRef gate combination coverage
  (backlog #684): `test/resubmitPayoutRef.test.ts` (5 cases) pins
  that the two mechanisms are orthogonal — a maxResubmits-1 task
  with requirePayoutRef that has spent its RESUBMIT and reached
  PAYOUT_PENDING still rejects a payout without a ref
  (`payout reference required: …`) with no history residue, no
  seq gap and the RESUBMIT count still 1, and the corrected
  payout with a ref (reusing the failed attempt's idempotency
  key) succeeds; the budget stays exhausted for a second
  RESUBMIT after a full resubmit round, the same round without
  the gate pays out without a ref (control), and fromHistory
  re-attaches both switches together. No source change: the
  combination was untested, not unimplemented.
- SLA overdue x DISPUTE budget combination coverage
  (backlog #683): `test/slaDisputeBudget.test.ts` (6 cases) pins
  that the two mechanisms are orthogonal — an exhausted budget
  never blocks EXPIRE (a budget-1 task that spent its DISPUTE,
  then RESUBMITs into CAPTURING, still expires once overdue, and
  a budget-0 task expires without ever disputing), while being
  overdue never waives the budget (a budget-1 task back in
  REJECTED and overdue still gets `dispute budget exhausted:
  1 of 1`); `expiredTasks` screening is budget-blind, the
  `expireOverdueTasks` watchdog batch expires the CAPTURING
  task and reports the REJECTED one as `invalid transition:
  EXPIRE from REJECTED` (never a budget error), and a snapshot
  round-trip preserves the combination on both sides. No
  source change: the combination was untested, not
  unimplemented — with one honest correction to the backlog
  text, which assumed an overdue task that just disputed could
  EXPIRE, but DISPUTED and REJECTED have no EXPIRE edge, so
  the EXPIRE leg runs in CAPTURING, the state a RESUBMIT
  lands in after the dispute round.
- SLA overdue x RESUBMIT budget combination coverage
  (backlog #676): `test/slaResubmitBudget.test.ts` (6 cases) pins
  that the two mechanisms are orthogonal — an exhausted budget
  never blocks EXPIRE (a budget-1 task that spent its RESUBMIT
  and sits in CAPTURING still expires once overdue, and a
  budget-0 task expires without ever resubmitting), while being
  overdue never waives the budget (a budget-1 task back in
  REJECTED and overdue still gets `resubmit budget exhausted:
  1 of 1`); `expiredTasks` screening is budget-blind, the
  `expireOverdueTasks` watchdog batch expires the CAPTURING
  task and reports the REJECTED one as `invalid transition:
  EXPIRE from REJECTED` (never a budget error), and a snapshot
  round-trip preserves the combination on both sides. No
  source change: the combination was untested, not
  unimplemented — with one honest correction to the backlog
  text, which assumed an overdue REJECTED task could EXPIRE,
  but REJECTED has no EXPIRE edge, so the EXPIRE leg runs in
  CAPTURING, the state a RESUBMIT lands in.
- NDJSON history export x payout fields combination coverage
  (backlog #674): `test/ndjsonPayout.test.ts` (12 cases) pins
  that a PAID task's history — `payoutRef`/`payoutAmount` on its
  PAYOUT_COMPLETE entry — survives NDJSON export and
  `fromHistory` replay with history deep-equal, state PAID,
  and `totalPaidOut` unchanged; zero amount, amount without
  ref, and ref without amount each round-trip; a
  PAYOUT_PENDING history keeps `requirePayoutRef` enforcement
  after the NDJSON hop; and damaged payout lines fail closed
  with the NDJSON line number (`invalid ndjson: line 8: …`
  for negative / non-number amounts and empty refs, line 16
  under blank-line shift), while a payoutAmount rewritten to
  another valid number is caught by the hash chain instead
  (the chain error carries no entry index, so it is not
  retagged with a line number). No source change: the
  combination was untested, not unimplemented.
- A stale-task watchdog reminder loop in the CLI demo (backlog
  #672): a mixed batch — DEMO-057 idle in OPEN past its 7-day
  budget, DEMO-058 freshly active in OPEN, DEMO-059 terminal in
  PAID despite a 22-day dwell — screened by `staleTasks()` and
  walked by `actOnStaleTasks()` with a notify-only action, so
  only DEMO-057 is selected and notified and no task's state or
  history changes. The stale task's SLA deadline is still ahead,
  pinning stale-is-not-overdue, and the segment states plainly
  that the state machine has no REMIND event: the reminder is
  the caller's out-of-band notification, and the disposition is
  the caller's choice. `DemoResult` gains
  `watchdogReminderTasks`, `watchdogReminderSelected`,
  `watchdogReminderResults`, and `watchdogReminderNotifiedIds`,
  and the demo's printed line count grows from 580 to 589.
- A benchmark path for payout webhook delivery-header verification
  (backlog #653): `deliverPayoutWebhook` against a real loopback
  HTTP server answering 500 then 200 (backoffMs 0, no-op sleep,
  default fetch) — one timed pass is one delivery, self-checked on
  every iteration for result { ok: true, attempts: 2, status: 200 }
  with exactly two captured requests, every attempt's
  `Idempotency-Key` and `X-Event-Id` both equal to the body
  `eventId` (the same value across the retry), and both bodies
  byte-identical to the signed body; the captured
  `X-Hub-Signature-256` is pinned equal to the build-time
  signature and verified over the captured body once outside the
  timed loop, pinning both headers outside signature coverage.
  This run measured ~1,466 ops/sec (681.92 µs/op) for the new row
  on Node v24.22.1 / AMD EPYC 9D25. The Benchmarks table is
  refreshed from this run (65 rows). Honest limit: the row is
  local-HTTP-bound, not a measure of delivery logic overhead.
- A jitter backoff segment in the CLI demo (backlog #652):
  `deliverPayoutWebhook` with `jitterMs` over a loopback
  receiver with a recording sleep — one signed webhook
  delivered three times, once per path-scripted script
  (backoffMs 100, maxAttempts 3): the jittered
  500 / 500 / 200 script whose two waits must land
  inside [100, 1100] and [200, 1200] (intervals only,
  never the random draw), the jitterMs 0 control over
  the same script sleeping exactly [100, 200], and the
  429 `Retry-After: 30` script under jitterMs 1000
  waiting exactly [30000] — the receiver's prescribed
  time with no jitter added. The demo's golden output
  and the X-Event-Id segment tests are updated for the
  new closing section.
- A benchmark path for payout webhook jitter backoff (backlog #634):
  `deliverPayoutWebhook` with `jitterMs` over a 500 / 500 / 200
  script (backoffMs 100, maxAttempts 3, injected recording sleep) —
  one timed pass is two deliveries, the jittered script whose two
  sleeps must land inside [100, 1100] and [200, 1200] and the
  zero-jitter control sleeping exactly [100, 200]; the exact
  jittered sleeps [100, 700] under a stubbed `Math.random`
  sequence [0, 0.5] are pinned once outside the timed loop, and
  the stub's restore is asserted. This run measured ~3,720
  ops/sec (268.81 µs/op) for the new row on Node v24.22.1 /
  AMD EPYC 9D25. The Benchmarks table is refreshed from this run
  (64 rows).
- A benchmark path for payout webhook fan-out limits (backlog #628):
  `deliverPayoutWebhookToMany` under `maxEndpoints` /
  `overallDeadlineMs` — the timed loop runs the 50 ms deadline case
  (3 endpoints, two answering 200 at once and one hanging until its
  abort signal fires), self-checking the two kept
  `{ ok: true, attempts: 1, status: 200 }` results, the
  deadline-stopped `{ ok: false, attempts: 1 }` result carrying the
  deadline timeout error, delivered 2 / failed 1 with
  `deadlineExceeded: true`, and exactly 3 fetch calls; the over-cap
  case (3 endpoints under `maxEndpoints: 2`) is pinned once outside
  the timed loop to the exact configuration error with zero fetch
  calls. The new row's throughput is deadline-bound by the pinned
  50 ms wait, not a measure of fan-out overhead. The Benchmarks
  table is refreshed from this run.
- A benchmark self-check for `expireOverdueTasks` audit entries
  (backlog #626, the dataquest mirror of the escrow #625 check):
  `checkExpireResults` now also requires every successful
  outcome's `entry` to equal that task's history last entry on
  seq/event/from/to/at, and requires the failed WD-06 outcome
  (IN_REVIEW, no `EXPIRE` edge) to carry no entry. The
  Benchmarks table is not refreshed for this change: the added
  assertions do not change the measured rows' inputs.
- A benchmark path for minor-unit conversion (backlog #624):
  `toMinorUnits`/`fromMinorUnits` over a fixed 4-vector corpus —
  the finance-pass total (16349 major units ↔ 1634900 minor
  units), zero, a negative amount, and the 0.33 round-trip —
  plus the 0.333 nearest-cent rounding vector, with every vector
  self-checked per iteration in both directions and a fractional
  minor input (1634900.5) pinned once outside the timed loop to
  its exact `minor units must be an integer` fail-fast error.
  This run measured ~11,609,098 ops/sec (0.09 µs/op) for the new
  row on Node v24.22.1 / AMD EPYC 9D25. The Benchmarks table is
  refreshed from this run (62 rows).
- A minor-unit conversion branch in the CLI demo (backlog #623):
  after the `formatMinorUnits` display branch, the demo turns the
  finance-pass total 16349 major units into 1634900 integer cents
  with `toMinorUnits` and back with `fromMinorUnits`, cross-checked
  against `totalPaidOut` itself (not a second hard-coded copy),
  and shows a fractional minor unit (1634900.5) rejected fail-fast
  with `minor units must be an integer, got 1634900.5`. `DemoResult`
  gains `minorUnitsConversion` (`{ major, minor, roundTrip }`) and
  `minorUnitsFractionalError`, and the demo's printed line count
  grows from 568 to 573.
- An audit-entry citation block in the CLI demo's SLA watchdog
  batch execution branch (backlog #616): after the per-task
  result lines, the demo prints each successful
  `expireOverdueTasks` result's `entry` — `entry seq 3 EXPIRE
  ACCEPTED -> EXPIRED at <wall-clock>`, `entry seq 2 EXPIRE OPEN
  -> EXPIRED at <wall-clock>` — with a `no entry — failed
  dispatch appends nothing` line for any failed dispatch, so a
  reader sees the audit record without re-reading
  `task.history`. A fail-fast self-check requires every
  successful entry to equal the task history's last entry
  (seq/event/from/to/at/actor) and every failed outcome to
  carry no entry, and `DemoResult` gains
  `expireExecutionEntryRefs` (one `{ taskId, entry }` per
  expired task, in batch order). Honest limit carried over
  from the segment's own comment: the printed `at` is the
  executor's wall-clock dispatch timestamp — the fixed
  screening now only selects, it does not stamp — so the
  demo tests pin seq/event/from/to/actor and normalize the
  printed `at`, never asserting a wall-clock value; the
  demo's printed line count grows from 565 to 568.
- A benchmark path for minor-unit display formatting (backlog
  #614): `formatMinorUnits` over the fixed 12-vector demo
  corpus — the eleven demo vectors (positive, zero, negative,
  -0 rendering without a minus sign, large, and
  `MAX_SAFE_INTEGER` exact through integer arithmetic) plus
  the finance-pass total (1634900 minor units rendering
  "16349.00") — with every vector self-checked per iteration
  against the demo's pinned strings and a fractional input
  pinned once outside the timed loop to its exact
  `minor units must be an integer` fail-fast error. This run
  measured ~393,323 ops/sec (2.54 µs/op) for the new row on
  Node v24.22.1 / AMD EPYC 9D25. The Benchmarks table is
  refreshed from this run (61 rows).
- A fan-out limits segment in the CLI demo (backlog
  #607): the two call-level guards of
  `deliverPayoutWebhookToMany` that the earlier fan-out
  segments never exercised — 3 endpoints under a
  `maxEndpoints` cap of 2 throw the pinned `3 endpoints
  exceed maxEndpoints 2` configuration error before any
  request, with zero fetch calls; and under an
  `overallDeadlineMs` budget of 50, two endpoints
  answering 200 at once keep their results while the
  hanging endpoint reports the deadline timeout error
  with `deadlineExceeded: true`. Any drift from the
  hand-written expectations fails the demo fast
  (non-zero exit), and the demo's printed line count
  grows from 560 to 565.
- A benchmark path for actor-filter listing (backlog
  #604): `tasksByActor` over a fixed 6-task mixed-actor batch
  — the timed loop filters for "moderator" and self-checks
  the hand-pinned slice [BENCH-ACTOR-01, BENCH-ACTOR-02,
  BENCH-ACTOR-04] in input order holding the same task
  objects (the twice-touched task matches exactly once, the
  anonymous task and the no-history task match nothing),
  with the contributor contrast [BENCH-ACTOR-02,
  BENCH-ACTOR-05] and the empty-actor fail-fast pinned once
  outside the timed loop, mirroring the #589 demo semantics.
  This run measured ~103,611 ops/sec (9.65 µs/op) for the
  new row on Node v24.22.1 / AMD EPYC 9D25. The Benchmarks
  table is refreshed from this run (60 rows).
- An X-Event-Id header segment in the CLI demo (backlog
  #601): one more PAID task (DEMO-055) whose signed payout
  webhook is delivered twice to a real loopback receiver — the
  first delivery and the redelivery of the same webhook object —
  with both captured requests carrying `X-Event-Id` equal to the
  pinned payload `eventId` (`evt_demo_x_event_id_001`) and the
  same requests also carrying `Idempotency-Key` equal to that
  same eventId, teaching that `deliverPayoutWebhook` sends both
  headers on every delivery (one logical event, two header names)
  and that the headers are unsigned transport hints beside the
  verified body's `eventId`, which is the authoritative dedup key.
  The loopback port is ephemeral and never printed, so the
  segment's output is byte-identical across runs. Any drift from
  the hand-written expectations fails the demo fast (non-zero
  exit).
- A benchmark path for state-filter listing (backlog
  #598): `tasksByState` over the fixed 12-task watchdog batch
  — the timed loop filters for OPEN and self-checks the
  hand-pinned slice [WD-01, WD-02, WD-08, WD-12] in input
  order holding the same task objects (the #562
  order-preservation / same-object semantics), with the
  terminal-PAID contrast [WD-03] and the unknown-state
  fail-fast pinned once outside the timed loop. The
  Benchmarks table is refreshed from this run (59 rows).
- An Idempotency-Key header segment in the CLI demo (backlog
  #595): one more PAID task (DEMO-054) whose signed payout
  webhook is delivered twice to a real loopback receiver — the
  first delivery and the redelivery of the same webhook object —
  with both captured requests carrying `Idempotency-Key` equal
  to the pinned payload `eventId`
  (`evt_demo_idempotency_key_001`), teaching that
  `deliverPayoutWebhook` has no separate idempotency-key option
  (the eventId IS the key) and that the header is an unsigned
  transport hint beside the verified body's `eventId`, which is
  the authoritative dedup key. The loopback port is ephemeral
  and never printed, so the segment's output is byte-identical
  across runs. Any drift from the hand-written expectations
  fails the demo fast (non-zero exit).
- A benchmark path for SLA approaching-deadline screening (backlog
  #592): `tasksApproachingDeadline` over a fixed 6-task batch under
  one injected fixed `now` with a 24-hour window — in-window,
  upper-bound-inclusive, lower-bound-exclusive, overdue,
  no-deadline, and terminal-PAID cases — self-checked on every
  iteration for the hand-pinned [AP-01, AP-02] selection, with the
  overdue contrast [AP-03, AP-04] pinned once outside the timed
  loop. The Benchmarks table is refreshed from this run (58 rows).
- An actor-filter branch in the CLI demo (backlog #589): four
  more tasks (DEMO-050–DEMO-053) under fixed-literal timestamps
  showing `tasksByActor()` beside `tasksByState()` on the same
  batch — the moderator slice (DEMO-050, DEMO-051, DEMO-053)
  and the contributor slice (DEMO-051) against the OPEN slice
  (DEMO-050, DEMO-052) — so the demo teaches that the actor
  slice and the state slice are orthogonal: a twice-touched task
  matches once, and an anonymous task matches no actor. Any
  drift from the hand-written expectations fails the demo fast
  (non-zero exit).
- A minor-unit display branch in the CLI demo (backlog #586):
  eleven fixed `formatMinorUnits` vectors (positive, zero, negative,
  large, up to MAX_SAFE_INTEGER) plus the finance-pass total itself —
  1634900 minor units rendered "16349.00" — so the demo shows the
  pinned statement format for settlement amounts instead of leaving
  the display convention to the caller's imagination. Any drift from
  the hand-written expectations fails the demo fast (non-zero exit).
- An `X-Event-Id` header on payout webhook delivery (backlog
  #583): every `deliverPayoutWebhook` attempt — and every endpoint
  in a `deliverPayoutWebhookToMany` fan-out — carries
  `X-Event-Id: <payload eventId>` alongside the existing
  `Idempotency-Key` header (retries reuse the same value; fan-out
  endpoints share the one logical event's id, so they carry the same
  value). The header is the event-dedup counterpart to the
  idempotency header: a gateway that keys only on `X-Event-Id` can
  deduplicate without parsing the body, including when body parsing
  fails. Like `Idempotency-Key` it is a transport-layer hint only —
  it is not covered by the signature, so receivers must verify the
  signature over the raw body and deduplicate on the verified
  body's `eventId`, never on the header alone.
- An approaching-deadline screening branch in the CLI demo (backlog
  #580): four more tasks (DEMO-046–DEMO-049) under the stale
  branch's fixed screening `now` with a 24-hour warning window —
  one deadline 12 hours out, one exactly 24 hours out, one exactly
  at `now`, one a day past — showing the half-open window
  `(now, now + 24h]` semantics beside both screens' subsets:
  `tasksApproachingDeadline()` selects only the first two (the
  upper bound is inclusive) while `expiredTasks()` selects only
  the last two (the lower bound is exclusive, so a deadline
  exactly at `now` is already overdue). The segment fails fast
  (non-zero demo exit) if either subset drifts from the
  hand-written expectation, and both screens are pure.
- A fixed-format minor-unit display helper (backlog #577):
  `formatMinorUnits(minorUnits)` renders integer cents as a bare
  two-decimal string (`10098` → `"100.98"`, `0` → `"0.00"`,
  `-100` → `"-1.00"`), with no thousands separator and no currency
  symbol, so statement and reconciliation text no longer drifts per
  caller. A non-integer input throws the same error as
  `fromMinorUnits`, and the whole/cents split is integer arithmetic,
  so large amounts format exactly.
- An audit entry on stale-patrol outcomes (backlog #571):
  `StaleActionResult` gains an optional `entry` field — a frozen,
  detached copy of the audit entry the action appended — present only
  when the action ran successfully and grew the task's history (the
  default ABANDON dispatch does; a notify-only custom action does not).
  Failed actions omit the field, keeping the failure shape backward
  compatible. This mirrors the `ExpireOverdueResult.entry` added for
  `expireOverdueTasks` (backlog #544), so a stale-patrol report can
  cite the entry without re-reading `task.history`.
- An `Idempotency-Key` header on payout webhook delivery (backlog
  #568): every `deliverPayoutWebhook` attempt — and every endpoint in
  a `deliverPayoutWebhookToMany` fan-out — carries
  `Idempotency-Key: <payload eventId>` (retries reuse the same value;
  fan-out endpoints share the one logical event's id, so they carry
  the same value). The header is a transport-layer idempotency hint
  only: it is not covered by the signature, so receivers must verify
  the signature over the raw body and deduplicate on the verified
  body's `eventId`, never on the header alone.
- An SLA warning-window filter (backlog #565):
  `tasksApproachingDeadline(tasks, withinMs, now)` returns the
  non-terminal tasks whose current-state SLA deadline falls inside the
  half-open window `(now, now + withinMs]`. It is the "warn before it
  is too late" counterpart to `expiredTasks`: a task already past its
  deadline is never reported here (so no task is reported twice), a
  deadline exactly on `now + withinMs` counts as within, and tasks with
  no deadline for their current state or in a terminal state are never
  selected. The call is pure (no mutation or dispatch) and an invalid
  `withinMs` fails fast with an explicit error.
- A generic batch filter (backlog #562): `tasksByState(tasks, state)`
  returns the tasks currently in the given state, in input order.
  It is the generic counterpart to the watchdog screens (`expiredTasks`
  for past-deadline tasks, `staleTasks` for stuck tasks): terminal
  states filter exactly like any other state, the result holds the same
  task objects (not copies), the call is pure (no mutation or dispatch),
  and an unknown state fails fast with an explicit error instead of
  silently returning an empty list.
- Fan-out limits on payout webhook delivery (backlog #559):
  `DeliverPayoutWebhookToManyOptions.maxEndpoints` (a positive
  integer; exceeding it throws a caller configuration error before
  any request is made) and `overallDeadlineMs` (a positive number of
  milliseconds; when the budget expires, every still-in-flight
  endpoint is aborted through a deadline signal composed with that
  endpoint's own signal, so a per-endpoint signal override cannot
  bypass the deadline). Deadline-stopped endpoints report the
  deadline timeout error, already-completed endpoints keep their
  results, and the aggregate result gains `deadlineExceeded: true`
  (false otherwise, including calls with no deadline). Invalid values
  for either option throw before any request. The deadline aborts via
  the fetch signal, so a fetch implementation that ignores its signal
  cannot be force-stopped by it, exactly as with an external abort.
- Opt-in retry jitter on payout webhook delivery (backlog #547):
  `DeliverPayoutWebhookOptions.jitterMs` (default `0` — the delay
  schedule stays exactly the deterministic exponential backoff).
  When greater than `0`, each backoff wait becomes
  `backoffMs * 2^(n-1) + Math.random() * jitterMs`, spreading retries
  that failed together (a thundering herd after the receiver restarts)
  across the `[backoff, backoff + jitterMs]` window. `Math.random` is
  documented as de-synchronization only, never cryptographic; a 429
  `Retry-After` hint is the receiver's own prescribed time and is
  always waited exactly, with no jitter added. Invalid values
  (negative, `NaN`, infinite, non-number) throw a caller configuration
  error before any request is made. `deliverPayoutWebhookToMany`
  forwards the option call-level and accepts a per-endpoint
  `jitterMs` override.
- An auditable watchdog report on `expireOverdueTasks()` (backlog #544):
  `ExpireOverdueResult` gains an optional `entry?: TaskHistoryEntry` —
  on a successful EXPIRE dispatch the outcome now carries a frozen,
  detached copy of the appended EXPIRE audit entry (event, from, to, seq,
  at), so an SLA operations report can cite it per task without
  re-reading `task.history`. Failed dispatches omit the field entirely,
  leaving the `{ task, expired: false, error }` failure shape unchanged
  and backward compatible.
- A history getter defensive-copy benchmark path (backlog #539):
  `npm run bench` now also times one `get history()` call per
  iteration on a fixed task (BENCH-HG) with a pinned 64-entry
  hash-chained history (PUBLISH / ACCEPT / START_CAPTURE / SUBMIT /
  BEGIN_REVIEW / REJECT, then 14 RESUBMIT rounds of RESUBMIT / SUBMIT /
  BEGIN_REVIEW / REJECT, then a final RESUBMIT / SUBMIT, ending in
  SUBMITTED) — the O(n) copy + per-entry Object.freeze tax the
  audit-immutability guarantee costs on every read, previously
  invisible inside the subscribe / replay / snapshot rows, which
  never isolated the getter itself. Per-iteration self-checks pin
  exactly 64 entries, the frozen array and frozen entries, content
  byte-identical to the fixture baseline, and consecutive calls never
  sharing entry references; one-off push / splice / entry-field-write
  probes are pinned to throw (and to leave the internal history
  untouched) outside the timed loop, and a mutation check pins that a
  broken expected entry count exits the bench with code 1. The README
  Benchmarks table is refreshed to this run's real numbers, with the
  honest note that immutability is not free.
- A history getter immutability segment in `npm run demo` (backlog #537):
  the demo now shows the audit trail cannot be rewritten at runtime —
  on a task (DEMO-045) driven PUBLISH -> ACCEPT under fixed timestamps,
  a push of a forged entry, a splice, and an entry.note rewrite on the
  returned snapshot all throw TypeError while the internal history stays
  at exactly 2 unchanged entries; two getter calls return deep-equal but
  reference-independent snapshots; and a later START_CAPTURE dispatch
  leaves the earlier snapshot at 2 entries while the live history grows
  to 3 — the frozen detached copy, with dispatch() the only append path
  (the historyFreeze tests' assertions, shown instead of only asserted).
  The segment is pinned by two new demo tests (structure + print-line
  determinism) plus a mutation check (the getter temporarily returning
  the internal reference turns the new segment test red, restored green),
  and the demo golden output gains seven lines (481 → 488).
- A constructor id fail-fast segment in `npm run demo` (backlog #534):
  the demo now shows the first door of the audit chain — constructing
  `TaskLifecycle` with `""`, `undefined`, or `123` is rejected with the
  pinned `invalid task: id must be a non-empty string` error (the same
  wording `test/constructorId.test.ts` pins), and a legal id (`DEMO-044`)
  then constructs and dispatches `PUBLISH` normally. The segment is
  pinned by two new demo tests (structure + print-line determinism),
  and the demo golden output gains six lines (475 → 481).
- A dispatch explicit-timestamp benchmark path:
  `npm run bench` now also times
  `dispatch("START_CAPTURE", { at })` with a pinned
  canonical ISO-8601 timestamp — one timestamped dispatch
  on a fresh task driven under fixed timestamps to a pinned
  2-entry ACCEPTED history. The injected `at` lands verbatim
  in the history entry, replacing the wall-clock read the
  plain dispatch rows take; this core audit-determinism path
  previously had only unit-test coverage
  (`test/dispatchAt.test.ts`) and no benchmark number. Every
  timed iteration rebuilds the fresh task, dispatches the
  timestamped START_CAPTURE, and self-checks the CAPTURING
  return, the exactly-3-entry history, and the last entry's
  pinned step fields (seq 3, `START_CAPTURE`, `at`
  byte-identical to the injected BASE + 2s value, actor
  "reviewer"). Outside the timed loop, a non-canonical `at`
  is pinned to the exact
  `invalid dispatch options: at must be canonical ISO-8601, got not-a-date`
  error with byte-identical state and history, cross-checking
  the fail-fast rule the dispatchAt unit tests pin. The README
  Benchmarks table is refreshed from a single real run with
  the new row added (~47,114 ops/sec / 21.23 µs/op on this
  machine — machine-local, not a guarantee).

- A policy snapshot round-trip benchmark path:
  `npm run bench` now also times
  `toJSON` → JSON text → `TaskLifecycle.fromJSON`
  over a fixed 10-entry REJECTED snapshot that carries a
  pinned `rolePolicy` (`DISPUTE`/`RESUBMIT` →
  `["contributor"]`) and finite budgets (`maxResubmits` 1
  with 1 of 1 used, `maxDisputes` 2 with 0 used) —
  the persistence combination the plain snapshot row
  never timed (its fixture deliberately carries no policy
  and unlimited budgets). Every timed iteration exports
  the envelope to JSON text and rehydrates it through the
  strict reader, self-checking the restored state and the
  full history entry for entry (hashes included), the
  history-derived used counts, the envelope's
  byte-identical policy and budget fields, and the
  re-export fixed point. Outside the timed loop, an
  unauthorized actor on the policy-covered `DISPUTE` is
  pinned to the exact authorization wording and an
  authorized `RESUBMIT` to the exact budget-exhaustion
  wording — the budget is history-derived, so
  persistence does not reset it — each leaving state and
  history byte-identical. The README Benchmarks table is
  refreshed from a single real run with the new row added.

- A `listenerCount` lifecycle segment in the CLI demo: `npm run demo`
  now acts out the subscription registry's observable surface on a
  dedicated task (DEMO-043) — listenerCount pinned at 0 with no
  subscriptions, 2 after two collectors subscribe, 1 after one
  unsubscribes, 0 after the survivor unsubscribes, and still 0 after a
  second call of the same unsubscribe (idempotent). Between the two
  unsubscribes, one fixed-timestamp PUBLISH proves the surviving
  listener still receives its notification while the departed
  collector stays silent. The demo's `DemoResult` carries the new
  task, the pinned timeline, and both collectors' notifications; the
  demo test suite pins the timeline, the notifications, and the
  segment's printed lines verbatim, and the golden demo output and
  README test count are refreshed to match.

- A dispatch `maxResubmits` retry-budget benchmark
  path: `npm run bench` now also times
  `dispatch("RESUBMIT")` on a fresh task constructed
  with `maxResubmits: 2` and driven through
  `PUBLISH` → `ACCEPT` → `START_CAPTURE` → `SUBMIT` →
  `BEGIN_REVIEW` → `REJECT` to a pinned 6-entry
  REJECTED history under fixed timestamps — the
  history-derived retry cap every resubmit cycle pays
  (transition check first, then the budget gates the
  RESUBMIT before any history is appended),
  previously invisible inside the plain dispatch row,
  whose tasks carry no budget, and inside the snapshot
  row, where `maxResubmits` appears only as a fixture
  field. Every timed iteration rebuilds a fresh
  budgeted task (the RESUBMIT dispatch spends one
  budget unit and advances the task to CAPTURING, so
  the rebuild cost is inside the timed region) and
  checks the return is CAPTURING, the history grew by
  exactly one entry to 7, and the last entry is the
  pinned step (seq 7, `RESUBMIT`, REJECTED →
  CAPTURING, at BASE + 6s, actor "contributor").
  Outside the timed loop, a third RESUBMIT after two
  full resubmit rounds is pinned to throw exactly
  `resubmit budget exhausted: 2 of 2 RESUBMITs already
  used` and to leave state and history byte-identical
  (compared through the canonical NDJSON serializer),
  a budget of 0 is pinned to make the first RESUBMIT
  throw at once, a task built without the option is
  pinned to run repeated resubmit rounds (the
  pre-budget default), and illegal budgets (-1 and 1.5)
  are pinned to throw their exact `invalid option`
  errors at construction, with an illegal snapshot
  budget pinned to its exact `invalid snapshot` error.
  The README Benchmarks table is refreshed from one
  real run (the new path measured 11,258 ops/sec on
  2026-10-23). No network and no randomness. Bench
  only; no library behavior change.

- A dispatch `rolePolicy` authorization benchmark
  path: `npm run bench` now also times
  `dispatch("ACCEPT")` on a fresh task constructed
  with `rolePolicy: { ACCEPT: ["reviewer"] }` and
  driven through `PUBLISH` to a pinned 1-entry OPEN
  history under fixed timestamps — the event-level
  RBAC check every dispatch into a policy-covered
  event pays (transition check first, then the
  allowlist gates the actor before any history is
  appended), previously invisible inside the plain
  dispatch row, whose tasks carry no policy, and
  inside the snapshot row, where `rolePolicy`
  appears only as a fixture field. Every timed
  iteration rebuilds a fresh policy-carrying task
  (the ACCEPT dispatch advances it, so the rebuild
  cost is inside the timed region) and checks the
  return is ACCEPTED, the history grew by exactly
  one entry to 2, and the last entry is the pinned
  step (seq 2, `ACCEPT`, at BASE + 1s, actor
  "reviewer"). Outside the timed loop, an
  unauthorized actor ("viewer") is pinned to throw
  exactly
  `actor not authorized for ACCEPT: "viewer" is not in [reviewer]`
  and to leave state and history byte-identical
  (compared through the canonical NDJSON
  serializer), a missing actor is pinned to throw
  exactly
  `actor not authorized for ACCEPT: policy requires an actor in [reviewer]`
  the same untouched way, and a task built without
  a policy is pinned to advance the same actorless
  ACCEPT with no authorization check (the
  pre-RBAC default). The README Benchmarks table is
  refreshed from one real run (the new path measured
  66,701 ops/sec on 2026-10-23). No network and no
  randomness. Bench only; no library behavior change.

- A stale patrol CLI demo segment: `npm run demo` now
  closes with five further tasks screened by
  `staleTasks()` alone at the stale branches' fixed
  `now` under a patrol budget map — the
  `maxAgeByState` parameter itself (DRAFT / OPEN /
  PAID at 7 days each, IN_REVIEW deliberately
  absent), which the earlier stale branches only
  ever passed under local names. Exactly one task
  is stale (an OPEN task at 21 days of dwell); the
  other four are each excluded for a different
  pinned reason — exactly at the budget (7 days,
  not strictly past), terminal (PAID, despite
  carrying a patrol budget), no history (a fresh
  DRAFT task has no measurable dwell) and unmapped
  state (IN_REVIEW carries no budget) — with a
  notify-only disposition through `actOnStaleTasks()`
  that records the notified id and dispatches
  nothing, and a fail-fast check pinning the exact
  `invalid maxAgeByState: unknown state "BOGUS"`
  configuration error. The demo tests gain two
  cases for the segment (in-process verdicts with
  independent reproduction, and byte-identical
  determinism), for 582 tests in total.
- A dispatch `expectedSeq` optimistic-concurrency
  CLI demo segment: `npm run demo` now closes with
  five dedicated tasks under fixed timestamps acting
  out the `dispatch(event, { expectedSeq })` guard —
  a task driven to a pinned 2-entry ACCEPTED history
  advances exactly one step under `START_CAPTURE`
  with `expectedSeq: 2`, its last entry hand-pinned
  (seq 3, START_CAPTURE, ACCEPTED -> CAPTURING, the
  pinned instant and actor); a second task at the
  same history rejects the same dispatch with a
  stale `expectedSeq: 1` with exactly
  `dispatch conflict: expected seq 1 but task is at seq 2`,
  its state and history byte-identical afterwards
  through the canonical NDJSON serializer; a fresh
  task advances under `expectedSeq: 0`, the guard
  for an empty history; `-1` and `1.5` throw exactly
  their pinned
  `invalid dispatch options: expectedSeq must be a non-negative integer, got …`
  configuration errors and append nothing; and a
  task dispatched with no `expectedSeq` at all
  advances exactly as before the guard existed.
  Honest limit: the guard is a single-process
  optimistic lock against the in-memory history —
  cross-process writers still need compare-and-swap
  in the durable store itself. The demo tests gain
  two cases for the segment (in-process verdicts
  with independent reproduction, and byte-identical
  determinism), for 580 tests in total. No network
  and no randomness. Demo only; no library behavior
  change.

- A payout webhook `timeoutMs` timeout benchmark
  path: `npm run bench` now also times
  `deliverPayoutWebhook` delivering the fixed signed
  webhook to the single-target endpoint through an
  injected hanging fake fetch with `timeoutMs` pinned
  at 10 and `maxAttempts: 1` — the per-attempt deadline
  every delivery to a slow or hung receiver pays,
  previously invisible inside the plain single-target
  row, whose fake fetch answers 200 immediately and
  never reaches the timer at all. The fake never
  answers on its own and only settles when the
  per-attempt abort fires, so the pinned short timeout
  is the only thing that can end the attempt. Every
  timed iteration checks the reported result is
  exactly
  `{ ok: false, attempts: 1, error: "webhook delivery timed out after 10ms" }`
  with no status, after exactly one fetch call — the
  timeout is reported, never thrown, per this module's
  convention. Outside the timed loop, an illegal
  `timeoutMs` of 0 is pinned to throw exactly
  `cannot deliver payout webhook: timeoutMs must be a positive number, got 0`
  before any request (zero fetch calls), and a
  generous `timeoutMs` of 5000 over an
  immediately-200 fake is pinned to the unchanged
  normal delivery
  `{ ok: true, attempts: 1, status: 200 }` after
  exactly one fetch call. Honest limit: the timeout
  wait itself is the object under test, at its pinned
  short length of 10 ms, and no elapsed duration is
  asserted anywhere. The README Benchmarks table is
  refreshed from one real run (the new path measured
  88.8 ops/sec on 2026-10-22). No network and no
  randomness. Bench only; no library behavior change.

- A payout webhook fan-out per-endpoint timeout
  override CLI demo segment: `npm run demo` now
  closes with the main task's payout event fanned
  out by `deliverPayoutWebhookToMany` to three fixed
  endpoints (one shared fixed `now` / `eventId`, each
  endpoint signed with its own secret, all delivery
  through injected fetches) in three pinned forms —
  under a loose call-level `timeoutMs: 5000`, the
  slow endpoint's per-endpoint override of 50 (with
  its own hanging injected fetch) cuts every attempt
  off at 50 ms and its result is exactly
  `{ ok: false, attempts: 3, error: "webhook delivery timed out after 50ms" }`
  after 3 fetch calls, while the endpoints without an
  override still succeed and the results stay in
  input order; an invalid per-endpoint override of
  0 lands as exactly
  `{ ok: false, attempts: 0, error: "cannot deliver payout webhook: timeoutMs must be a positive number, got 0" }`
  for that endpoint alone, with zero fetch calls to
  it; and a fan-out with no override anywhere
  delivers all three endpoints unchanged. The 50 ms
  waits are the behaviour under test itself, at
  their pinned short length — no elapsed wall-clock
  duration is asserted. The demo tests gain two
  cases for the segment (in-process verdicts with
  independent reproduction, and byte-identical
  determinism), for 578 tests in total. No real
  network and no randomness. Demo only; no library
  behavior change.

- A dispatch `maxDisputes` dispute-budget benchmark
  path: `npm run bench` now also times
  `dispatch("DISPUTE")` on a fresh task constructed
  with the pinned budget `maxDisputes: 1` and driven
  under fixed timestamps to a pinned 6-entry history
  (PUBLISH, ACCEPT, START_CAPTURE, SUBMIT,
  BEGIN_REVIEW, REJECT) in REJECTED — the appeal-round
  cap every moderation deployment pays on a contested
  rejection, previously invisible inside the plain
  dispatch row, whose tasks carry no budget, and
  inside the snapshot row, where `maxDisputes` appears
  only as a fixture field, never as a timed
  constructor option. Every timed iteration rebuilds
  the fresh task (the DISPUTE dispatch spends the
  single budget unit and mutates it, so the rebuild
  cost is inside the timed region) and checks the
  DISPUTED return, the exactly-7-entry history, and
  the last entry's pinned fields (seq 7, `DISPUTE`,
  at BASE + 6s, the pinned actor). Outside the timed
  loop, a second DISPUTE after one full appeal round
  is pinned to throw exactly
  `dispute budget exhausted: 1 of 1 DISPUTEs already used`
  and leave state and history byte-identical (compared
  through the canonical NDJSON serializer), a budget
  of 0 is pinned to make the first DISPUTE throw
  `dispute budget exhausted: 0 of 0 DISPUTEs already used`
  at once, a task built without the option is pinned
  to run repeated appeal rounds (the pre-budget
  default), a snapshot round-trip is pinned to keep
  the budget exhausted (the used count is
  history-derived, so it does not reset), and illegal
  budgets (-1 and 1.5) are pinned to throw their exact
  configuration errors
  (`invalid option: maxDisputes must be a non-negative integer or Infinity, got -1`
  and the same with `got 1.5`), with an illegal
  snapshot budget pinned to
  `invalid snapshot: maxDisputes must be a non-negative integer or Infinity, got -1`.
  The README Benchmarks table is refreshed from one
  real run (the new path measured 20,692 ops/sec on
  2026-10-22). No network, no randomness, and no wall
  clock. Bench only; no library behavior change.

- A dispatch `expectedSeq` optimistic-concurrency
  benchmark path: `npm run bench` now also times
  `dispatch("START_CAPTURE", { expectedSeq: 2 })` on a
  fresh task driven under fixed timestamps to a pinned
  2-entry history (PUBLISH, ACCEPT) in ACCEPTED — the
  stale-snapshot guard every concurrent writer pays
  before any other dispatch check, previously invisible
  inside the plain dispatch row, whose dispatches never
  carry the guard. Every timed iteration rebuilds the
  fresh task (the guarded dispatch mutates it, so the
  rebuild cost is inside the timed region) and checks
  the CAPTURING return, the exactly-3-entry history,
  and the last entry's pinned fields (seq 3,
  `START_CAPTURE`, at BASE + 2s, the pinned actor).
  Outside the timed loop, a stale `expectedSeq: 1` is
  pinned to throw exactly
  `dispatch conflict: expected seq 1 but task is at seq 2`
  and leave state and history byte-identical (compared
  through the canonical NDJSON serializer),
  `expectedSeq: 0` on an empty history is pinned to
  advance, illegal values (-1 and 1.5) are pinned to
  throw their exact configuration errors
  (`invalid dispatch options: expectedSeq must be a non-negative integer, got -1`
  and the same with `got 1.5`), and dispatch without
  `expectedSeq` is pinned to behave unchanged. The
  README Benchmarks table is refreshed from one real
  run (the new path measured 25,988 ops/sec on
  2026-10-22). No network, no randomness, and no wall
  clock. Bench only; no library behavior change.

- A payout webhook `timeoutMs` CLI demo segment:
  `npm run demo` now closes with the main task's
  signed webhook delivered by `deliverPayoutWebhook`
  under a pinned per-attempt `timeoutMs` in three
  forms. A hanging injected fetch — one that only
  settles when its abort signal fires — under
  `timeoutMs: 50` and `maxAttempts: 1` is cut off by
  the per-attempt `AbortController`, and the timeout
  is reported, never thrown, as exactly
  `{ ok: false, attempts: 1, error: "webhook delivery timed out after 50ms" }`
  after exactly one fetch call. A `timeoutMs` of 0
  throws the pinned configuration error
  (`cannot deliver payout webhook: timeoutMs must be a positive number, got 0`)
  before any request, with zero fetch calls. The
  same endpoint under a loose `timeoutMs: 5000`
  answers 200 at once and reports the unchanged
  success shape
  (`{ ok: true, attempts: 1, status: 200 }`). The
  50 ms wait is the behaviour under test itself, at
  its pinned short length — no elapsed wall-clock
  duration is asserted. The demo tests gain two
  cases for the segment (in-process verdicts with
  independent reproduction, and byte-identical
  determinism), for 576 tests in total. No real
  network and no randomness. Demo only; no library
  behavior change.

- A preseeded idempotency keys CLI demo segment:
  `npm run demo` now closes with a dedicated task
  (DEMO-031) constructed with a pinned
  `idempotencyKeys` seed
  (`["demo-seed-publish", "demo-seed-publish",
  "demo-seed-accept"]`) and driven under fixed
  timestamps, plus a seed-free task (DEMO-032). The
  duplicate seed entry is deduped (first occurrence
  wins), so the opening snapshot carries exactly
  `["demo-seed-publish", "demo-seed-accept"]` — the
  re-attachment path for `fromHistory()`, whose
  audit log cannot carry the key set. An ACCEPT
  dispatched from DRAFT under the seeded key
  `demo-seed-accept` — an event with no edge from
  DRAFT — returns DRAFT as a complete no-op: the
  transition is not validated, nothing is appended,
  and no listener is notified. The same ACCEPT
  event under the fresh key `demo-fresh-accept`
  (after a fresh-key PUBLISH) advances to ACCEPTED
  and consumes its key, so the closing snapshot
  lists the seed keys followed by the two fresh
  keys. A construction attempt with an empty-string
  seed is rejected with the pinned error
  (`invalid option: idempotencyKeys entries must be
  non-empty strings, got ""`), and the seed-free
  task dispatches keylessly with no snapshot key
  field, pinning the unchanged pre-seeding default.
  The demo tests gain two cases for the segment
  (in-process verdicts with independent
  reproduction, and byte-identical determinism),
  for 574 tests in total. No network, no
  randomness, and no wall clock. Demo only; no
  library behavior change.

- A payout webhook `maxFutureSkewMs` future-skew
  benchmark path: `npm run bench` now also times
  `verifyPayoutWebhook` over the fixed signed webhook
  with `{ maxFutureSkewMs: 300000, now }` and the
  receiver `now` injected 60 seconds before signing —
  the future side of the two-sided freshness window
  every freshness-checking receiver pays after the
  signature matches (a legitimately-signed payload
  dated further in the future than the window fails
  closed even though a `maxAgeMs`-only check would
  pass it — a negative age always passes — and its
  signature alone would verify forever, so without
  this bound a far-future timestamp gains a
  near-unbounded replay window), previously
  invisible inside the plain verify row and the
  `maxAgeMs` row, whose options never bound the
  future direction at all. Its per-iteration
  self-check pins the verdict to exactly `true` (a
  future skew of 60,000 ms inside the 5-minute
  window); outside the timed loop, a payload 1 ms
  beyond the window is pinned to return `false`, a
  payload skewed exactly `maxFutureSkewMs` is pinned
  to still verify (the boundary is inclusive — only
  `at - now > maxFutureSkewMs` fails), the two-sided
  window formed with `maxAgeMs` is pinned on all
  three sides (inside both bounds verifies, beyond
  the future bound returns `false`, beyond the age
  bound returns `false`), and an illegal
  `maxFutureSkewMs` of -1 is pinned to throw the
  exact configuration error
  (`cannot verify payout webhook: maxFutureSkewMs must be a finite non-negative number, got -1`).
  The README Benchmarks table is refreshed from one
  real run and gains the new row
  (`verifyPayoutWebhook maxFutureSkewMs future-skew window` at
  ~51,430 ops/sec on that run).
  No network, no randomness, and no wall clock —
  the signing time and every receiver `now` are
  injected fixed instants. Benchmark only; no
  library behavior change.

- A payout webhook `maxAgeMs` freshness-window
  benchmark path: `npm run bench` now also times
  `verifyPayoutWebhook` over the fixed signed webhook
  with `{ maxAgeMs: 300000, now }` and the receiver
  `now` injected 60 seconds after signing — the
  opt-in replay bound every freshness-checking
  receiver pays after the signature matches (a
  legitimately-signed payload older than the window
  fails closed even though its signature alone would
  verify forever), previously invisible inside the
  plain verify row, whose options never carry a
  freshness window at all. Its per-iteration
  self-check pins the verdict to exactly `true` (an
  age of 60,000 ms inside the 5-minute window);
  outside the timed loop, a payload aged 1 ms past
  the window is pinned to return `false`, a payload
  aged exactly `maxAgeMs` is pinned to still verify
  (the boundary is inclusive — only
  `now - at > maxAgeMs` fails), and an illegal
  `maxAgeMs` of -1 is pinned to throw the exact
  configuration error
  (`cannot verify payout webhook: maxAgeMs must be a finite non-negative number, got -1`).
  The README Benchmarks table is refreshed from one
  real run and gains the new row
  (`verifyPayoutWebhook maxAgeMs freshness window` at
  ~100,078 ops/sec on that run).
  No network, no randomness, and no wall clock —
  the signing time and every receiver `now` are
  injected fixed instants. Benchmark only; no
  library behavior change.

- A payout webhook `AbortSignal` pre-abort benchmark
  path: `npm run bench` now also times
  `deliverPayoutWebhook` delivering the fixed signed
  webhook through an injected counting fake fetch
  with an external `signal` aborted before the call —
  the deterministic cancellation guard every
  externally-signalled delivery pays before it starts
  (a pre-aborted signal makes zero fetch calls and
  the abort is reported, never thrown), previously
  invisible inside the single-target delivery row,
  whose script never carries a signal at all. Its
  per-iteration self-check pins the reported result
  to exactly
  `{ ok: false, attempts: 0, error: "payout webhook delivery aborted" }`
  with no status, and the counting fetch to exactly
  zero calls; outside the timed loop, a
  non-`AbortSignal` signal value is pinned to throw
  the exact configuration error
  (`cannot deliver payout webhook: signal must be an AbortSignal, got bench-not-a-signal`)
  before any request, and a signal that never aborts
  is pinned to leave the normal delivery unchanged
  (`{ ok: true, attempts: 1, status: 200 }` after
  exactly one fetch call). The README Benchmarks
  table is refreshed from one real run and gains
  the new row
  (`deliverPayoutWebhook AbortSignal pre-abort` at
  ~1,249,972 ops/sec on that run).
  No network, no randomness, no real sleep, and no
  wall clock. Benchmark only; no library behavior
  change.

- An event-level RBAC CLI demo segment:
  `npm run demo` now closes with a dedicated task
  (DEMO-029) constructed with a pinned `rolePolicy`
  (PUBLISH: [researcher], ACCEPT: [contributor],
  ARBITRATE_APPROVE / ARBITRATE_REJECT:
  [senior-moderator]) and driven under fixed
  timestamps. PUBLISH by contributor and an
  actor-less PUBLISH are both rejected with the
  pinned `actor not authorized for …` errors,
  leaving DRAFT with zero history entries; the
  allowlisted researcher publishes and the
  allowlisted contributor accepts; the uncovered
  events run with no actor at all to DISPUTED;
  arbitration by contributor and actor-less
  arbitration are likewise rejected with no trace,
  and the senior moderator then arbitrates to
  APPROVED. A second task (DEMO-030) built without
  any policy is driven to DISPUTED and arbitrated
  actor-less, pinning the unchanged pre-policy
  default. The segment prints the honest limit
  itself: an allowlist is an authorization check
  on the actor name, not identity authentication.
  The demo tests gain two cases for the segment
  (in-process verdicts with independent
  reproduction, and byte-identical determinism),
  for 572 tests in total. No network, no
  randomness, and no wall clock. Demo only; no
  library behavior change.

- A dispatch payout-reference enforcement benchmark
  path: `npm run bench` now also times
  `dispatch("PAYOUT_COMPLETE", { payoutRef })` on a
  fresh task constructed with
  `{ requirePayoutRef: true }` and driven through the
  pinned lifecycle steps to PAYOUT_PENDING under fixed
  timestamps — the settlement-reconciliation guard
  every enforced payout pays (a `PAYOUT_COMPLETE`
  without a non-empty `payoutRef` is rejected at
  dispatch time, before any audit entry is written),
  previously invisible inside the plain dispatch row,
  whose tasks never enable the option. Because the
  dispatch settles its task, every iteration rebuilds
  a fresh enforced task and the reported numbers
  include that rebuild cost. Its per-iteration
  self-check pins the dispatch return to PAID, the
  history to exactly 8 entries, and the last entry to
  the pinned settlement fields (seq 8,
  `PAYOUT_COMPLETE`, at the pinned timestamp, carrying
  the pinned payoutRef verbatim); outside the timed
  loop, a ref-less dispatch on an enforced task is
  pinned to throw the exact pinned
  `payout reference required: …` error and leave state
  and history untouched, and a default task (option
  unset) is pinned to still settle without a
  reference. The README Benchmarks table is refreshed
  from one real run and gains the new row
  (`dispatch requirePayoutRef (with payoutRef)` at
  ~13,903 ops/sec on that run).
  No network, no randomness, and no wall clock.
  Benchmark only; no library behavior change.

- A payout webhook `maxRetryDelayMs` Retry-After cap
  benchmark path: `npm run bench` now also times
  `deliverPayoutWebhook` delivering the fixed signed
  webhook through an injected fake fetch that answers
  429 with a pinned `Retry-After: 30` hint (30000 ms)
  on the first attempt and 200 on the second, with
  `backoffMs` 100, an injected recording sleep, and
  `maxRetryDelayMs` 5000 — the runaway-hint guard
  (`Math.min(hinted, maxRetryDelayMs)`) every hinted
  retry pays, previously invisible inside the
  single-target row, whose 200-immediately script
  never retries at all. Its per-iteration self-check
  pins the result to `{ ok: true, attempts: 2,
  status: 200 }`, exactly two captured calls with
  byte-identical signed bodies, and the recording
  sleep receiving exactly the clamped 5000 ms;
  outside the timed loop, a 429 without a hint is
  pinned to fall back to the 100 ms exponential-
  backoff base, a below-cap hint (`Retry-After: 2`)
  is pinned to be honored exactly at 2000 ms, and a
  500 carrying a `Retry-After` header is pinned to be
  ignored as a hint (only 429 hints are read). The
  README Benchmarks table is refreshed from one real
  run and gains the new row
  (`deliverPayoutWebhook maxRetryDelayMs cap` at
  ~27,444 ops/sec on that run). No network, no
  randomness, and no real waiting. Benchmark only;
  no library behavior change.

- A keyed audit hash-chain CLI demo segment:
  `npm run demo` now closes with a dedicated task
  (DEMO-028) constructed with a pinned `auditSecret`
  and driven PUBLISH -> SUBMIT under fixed timestamps,
  so every audit link is HMAC-SHA256 keyed by that
  secret instead of plain SHA-256. The segment prints
  and asserts the four fail-closed verdicts of
  `verifyHistoryChain(history, { auditSecret })`:
  the correct secret verifies the 4-entry history,
  a wrong secret returns `false`, a detached tampered
  copy (the middle START_CAPTURE entry gaining a
  `payoutAmount` of 999) returns `false` under the
  correct secret while the original history still
  verifies afterwards, and the same keyed history
  verified with no secret at all returns `false`.
  The secrets themselves are never printed. The demo
  tests gain two cases for the segment (in-process
  verdicts with independent reproduction, and
  byte-identical determinism), for 570 tests in
  total. No network, no randomness, and no wall
  clock. Demo only; no library behavior change.

- A payout webhook secret-rotation verification
  benchmark path: `npm run bench` now also times
  `verifyPayoutWebhook` with the rotation candidate
  set `{ secrets: [new, old] }` over the fixed webhook
  fixture (signed with the old secret at the fixed
  timestamp / `eventId`, so the matching candidate is
  the second one tried) — the steady-state receiver
  cost inside a rotation window, which pays one failed
  HMAC trial before the match and was previously
  invisible inside the single-secret verify row. Its
  per-iteration self-check pins the verdict to
  exactly `true`; outside the timed loop, a candidate
  pair in which neither secret matches is pinned to
  return `false` (all-mismatch fails closed, no
  throw), and an empty `secrets` array is pinned to
  throw the exact configuration error. The README
  Benchmarks table is refreshed from one real run and
  gains the new row (`verifyPayoutWebhook (secrets
  rotation, 2 candidates)` at ~55,723 ops/sec on that
  run). No network, no randomness, and no wall clock.
  Benchmark only; no library behavior change.

- A dispatch idempotency dedupe benchmark path:
  `npm run bench` now also times `dispatch` with a
  pinned `idempotencyKey` over a fresh task per
  iteration — one keyed `PUBLISH` that appends exactly
  one entry and consumes the key, plus the same event
  under the same key again, which returns the current
  state and appends nothing — the retry-safety cost
  previously invisible inside the plain dispatch row,
  which never carries a key. Its per-iteration
  self-check pins both returns, the exactly-one-entry
  history with a gap-free seq, the consumed-key
  snapshot holding exactly the pinned key, and exactly
  one listener notification; outside the timed loop,
  the same key under a different event is pinned to
  dedupe, a stale retry after the task moved on is
  pinned to answer with the current state, a failed
  dispatch is pinned to consume no key (the corrected
  retry under the same key executes), and two keyless
  dispatches are pinned to append two entries. The
  README Benchmarks table is refreshed from one real
  run and gains the new row (`dispatch idempotency
  dedupe (keyed dispatch + duplicate)` at ~59,303
  ops/sec on that run). No network, no randomness, and
  no wall clock. Benchmark only; no library behavior
  change.

- A keyed hash-chain verification benchmark path:
  `npm run bench` now also times
  `verifyHistoryChain(history, { auditSecret })` over a
  fixed 8-entry history chained under a pinned audit
  secret (the same lifecycle steps and fixed timestamps
  as the unkeyed fixture, with every link HMAC-SHA256
  instead of plain SHA-256) — the keyed tamper-evidence
  cost previously invisible inside the unkeyed
  `verifyHistoryChain` row. Its per-iteration self-check
  pins the verdict to exactly `true` with the genesis
  and successor links pinned; outside the timed loop, a
  wrong secret is pinned to return `false`, a detached
  tampered copy is pinned to return `false`, and the
  same keyed history verified without a secret is
  pinned to return `false` (fail-closed). The README
  Benchmarks table is refreshed from one real run and
  gains the new row (`verifyHistoryChain auditSecret
  (8 entries, keyed)` at ~14,765 ops/sec on that run).
  No network, no randomness, and no wall clock.
  Benchmark only; no library behavior change.

- A dispatch idempotency key segment closing the CLI
  demo: a dedicated task (DEMO-026) dispatches under
  fixed timestamps with pinned `idempotencyKey`s — its
  `PUBLISH` under `demo-idem-publish` lands OPEN with
  one history entry, and the same event under the same
  key returns OPEN and appends nothing (its listener
  is not notified again); after an `ACCEPT` under a
  second key moves it to ACCEPTED, a `START_CAPTURE`
  under the old publish key (a different, would-be
  legal event) and the stale `PUBLISH` under that same
  old key both return ACCEPTED without throwing, and
  the listener ends with exactly `[PUBLISH, ACCEPT]`.
  A second dedicated task (DEMO-027) first fails an
  `ACCEPT` from DRAFT under `demo-idem-retry` with the
  pinned error `invalid transition: ACCEPT from DRAFT`,
  which consumes no key, so the corrected `PUBLISH`
  under the same key succeeds, and a final keyless
  `ACCEPT` appends normally. All forms are asserted
  outside the printed lines against hand-written
  expectations. Fixed timestamps only: no network, no
  randomness. Demo and tests only; no library behavior
  change.

- A payout reference enforcement segment closing the
  CLI demo: a dedicated task constructed with
  `requirePayoutRef: true` (DEMO-024) is driven to
  PAYOUT_PENDING under fixed timestamps and its
  `PAYOUT_COMPLETE` without a `payoutRef` is rejected
  with the pinned error
  `payout reference required: PAYOUT_COMPLETE must carry a non-empty payoutRef when requirePayoutRef is enabled`,
  leaving its state at PAYOUT_PENDING and its history
  at 7 entries; the same dispatch with the pinned
  `payoutRef` `xfer-demo-require-ref` then settles it
  to PAID and the history's last entry (seq 8) carries
  that reference verbatim. A second dedicated task
  under the default (DEMO-025, the option unset) still
  settles without a reference. All three forms are
  asserted outside the printed lines against
  hand-written expectations. Fixed timestamps only: no
  network, no randomness. Demo and tests only; no
  library behavior change.

- A payout webhook freshness window segment closing
  the CLI demo: one fixed notification is built from
  the main task at a pinned signing time
  (`2026-03-28T09:00:00.000Z`, eventId
  `evt_demo_freshness`) and the same body and signature
  are verified with `verifyPayoutWebhook` under
  injected receiver clocks. Inside the `maxAgeMs`
  window (3600000 ms, receiver 30 minutes after
  signing) it verifies; exactly at the window boundary
  it still verifies — the boundary is inclusive, only
  `now - at > maxAgeMs` fails; two hours after signing
  it fails closed even though the signature alone still
  verifies; and with the receiver two hours behind the
  payload, a `maxFutureSkewMs` of 3600000 ms also fails
  it closed. All four verdicts are asserted outside the
  printed lines against hand-written expectations.
  Fixed timestamp, injected clocks only: no network,
  no randomness. Demo and tests only; no library
  behavior change.

- A payout webhook AbortSignal segment closing the
  CLI demo: the main task's signed webhook is delivered
  with `deliverPayoutWebhook` under an external
  `AbortSignal` in two pinned forms. A signal aborted
  before the call makes zero fetch calls and is
  reported — never thrown — as
  `{ ok: false, attempts: 0, error: "payout webhook delivery aborted" }`;
  a signal aborted inside the backoff sleep after a
  first 500 answer (the abort fired from inside the
  injected hanging sleep itself, the deterministic
  trigger that proves the wait was entered) cuts the
  pending 30000 ms wait short, starts no second
  attempt, and reports
  `{ ok: false, attempts: 1, status: 500, error: "payout webhook delivery aborted" }`.
  Both forms are asserted outside the printed lines
  against hand-written expectations. Fake fetches and
  a hanging fake sleep only: no network, no real wait,
  no wall-clock trigger. Demo and tests only; no
  library behavior change.

- A payout webhook secret rotation segment closing
  the CLI demo: two fixed notifications are built from
  the main task under a fixed signing time — one signed
  with a new secret, one with the old — and both verify
  under `verifyPayoutWebhook`'s rotation shape
  `{ secrets: [new, old] }`, so an in-flight old-signed
  notification still passes inside the window and a
  new-signed one passes as soon as the new secret is
  listed. The segment also shows the window's edges
  failing closed — the new-signed notification under
  the old secret alone, and both under an unrelated
  secret list — and the pinned configuration error
  thrown when the positional secret and `secrets` are
  passed together, all asserted outside the printed
  lines against hand-written expectations. Fixed
  secrets, fixed timestamp, no network, no randomness.
  Demo and tests only; no library behavior change.

- A payout event dedupe checkAndRecord miss/evict
  benchmark path: `npm run bench` now also times
  `PayoutEventDedupe.checkAndRecord()` in its
  first-sighting direction on a fresh dedupe rebuilt on
  every iteration (a capacity of 100 under an injected
  fixed clock, recording a deterministic sequence of 250
  brand-new ids on every pass, so every call is a miss
  and the 150 records beyond capacity force LRU
  evictions of the oldest surviving ids) — the cost a
  receiver pays for every genuinely new payout event,
  previously invisible inside the steady-state duplicate
  hit row. Its per-iteration self-check pins the stats
  to the hand-written expectation
  (`{ size: 100, hits: 0, misses: 250, evictions: 150 }`
  — size pinned at capacity); outside the timed loop, a
  probe pins that the oldest surviving id still records
  as a duplicate hit and an already-evicted id records
  as a new event again. The README Benchmarks table is
  refreshed from one real run and gains the new row
  (`PayoutEventDedupe checkAndRecord (miss/evict, 250
  new ids, capacity 100)` at ~1,995 ops/sec on that
  run). No network, no randomness, and no wall clock.
  Benchmark only; no library behavior change.

- A payout webhook 429 Retry-After delivery segment
  closing the CLI demo: the main task's signed webhook is
  delivered with `deliverPayoutWebhook` to one fixed
  endpoint through an injected fake fetch scripted to
  answer 429 with a pinned `Retry-After: 30` header on the
  first attempt and 200 on the retry, with a recording
  fake sleep in place of a real wait. The recorded sleep
  is exactly `[5000]` — the parsed hint (30 s = 30000 ms)
  clamped to the segment's `maxRetryDelayMs` (5000),
  never the exponential backoff (`backoffMs` 100) — and
  the demo asserts outside the printed lines that the
  delivery reports `{ ok: true, attempts: 2, status: 200 }`,
  both wire calls carry the byte-identical signed body,
  and the captured wire body verifies under the demo
  secret. The demo tests pin the segment against
  hand-written expectations, including an independent
  in-test 429 delivery. Demo and tests only; no library
  behavior change.

- A payout event dedupe stats benchmark path:
  `npm run bench` now also times
  `PayoutEventDedupe.stats()` on a fixed dedupe (7 ids
  recorded under an injectable clock that advances only
  while the fixture is built, with a 60-second TTL and a
  capacity of 6 — one id LRU-evicted during construction,
  one id expired at the stats instant but still sitting in
  the map, and 5 live ids) — the observability snapshot a
  receiver's monitoring polls on every tick, previously
  read only as an incidental fixture self-check inside the
  other dedupe paths. Its per-iteration self-check pins
  the snapshot to the hand-written expectation
  (`{ size: 5, hits: 1, misses: 7, evictions: 1 }` — size
  counts only the live ids, so the expired id still
  sitting in the map is excluded); outside the timed loop, a
  mutated detached snapshot is pinned to leave a re-read
  unchanged and an empty dedupe is pinned to report
  all-zero stats. The README Benchmarks table is
  refreshed from one real run and gains the new row
  (`PayoutEventDedupe.stats (5 live entries, 1 expired)`
  at ~2,814,391 ops/sec on that run). No network, no
  randomness, and no wall clock. Benchmark only; no
  library behavior change.

- A payout event dedupe clear benchmark path:
  `npm run bench` now also times
  `PayoutEventDedupe.clear()` on a fresh dedupe rebuilt
  on every iteration (1,000 fixed ids recorded under an
  injected fixed clock, plus one duplicate hit on the
  first id, so the stats about to be zeroed read
  `{ size: 1000, hits: 1, misses: 1000, evictions: 0 }`) —
  the window-reset path a receiver pays on key rotation,
  for test isolation, or for a deliberate dedupe-window
  reset, previously measured only on the demo side. Its
  per-iteration self-check pins the size and every
  counter at zero right after the clear and pins that
  the first id records as a new event again; outside the
  timed loop, clearing an empty dedupe is pinned as a
  harmless no-op. Because `clear()` mutates the store,
  the reported numbers include the fixture-rebuild cost
  (prefill plus clear). The README Benchmarks table is
  refreshed from one real run and gains the new row
  (`PayoutEventDedupe.clear (1,000 recorded ids, fresh
  fixture)` at ~6,963 ops/sec on that run). No network,
  no randomness, and no wall clock. Benchmark only; no
  library behavior change.

- A payout dedupe clear reset segment closing the CLI
  demo: a fresh `PayoutEventDedupe` under an injected
  fixed clock records one fixed payout `eventId` (new on
  first sight, a duplicate on immediate redelivery, stats
  pinned at `{ size: 1, hits: 1, misses: 1, evictions: 0 }`),
  then `clear()` drops every recorded id and resets the
  counters — size and stats print back at all zero — and
  the same `eventId` is recorded again as a new event,
  with the counters re-accumulating from zero
  (`{ size: 1, hits: 0, misses: 1, evictions: 0 }`): the
  explicit reset a receiver uses on key rotation, for
  test isolation, or to reset a dedupe window, instead of
  waiting for TTL expiry. The demo tests pin the segment
  against hand-written expectations, including an
  independent in-test clear script. Demo and tests only;
  no library behavior change.

- A payout event dedupe snapshot export benchmark path:
  `npm run bench` now also times
  `PayoutEventDedupe.exportSnapshot()` on a fixed dedupe
  (6 ids recorded under an injectable clock that advances
  only while the fixture is built, with a 60-second TTL —
  the first id recorded exactly one TTL before the export
  instant, so it is expired at export time, and 5 later ids
  with staggered first-seen times all still live) — the
  export direction a receiver pays before every restart,
  previously visible only as an incidental fixture
  construction for the restore row. Its per-iteration
  self-check pins the snapshot to the hand-written
  expectations (`v` is 1, exactly the 5 live entries in
  recorded order, the first and last entries pinned in
  full, the expired id absent); outside the timed loop, a
  mutated detached copy is pinned to leave a re-export
  unchanged, and an empty dedupe is pinned to export
  `{ v: 1, entries: [] }`. The README Benchmarks table is
  refreshed from one real run and gains the new row
  (`PayoutEventDedupe.exportSnapshot (5 live entries, 1
  expired)` at ~637,912 ops/sec on that run, against
  ~1,847 ops/sec for one 1,000-entry restore pass). No
  network, no randomness, and no wall clock after fixture
  construction. Benchmark only; no library behavior
  change.

- A payout dedupe stats observability segment closing
  the CLI demo: a fresh `PayoutEventDedupe` under an
  injected fixed clock with a small `maxEntries` (3)
  runs a pinned script (a new `eventId`, its immediate
  redelivery, two more new ids that fill the store, and
  a fourth new id that evicts the least recently seen
  one), printing `stats()` — `{ size, hits, misses,
  evictions }` — after every step; a returned stats
  object is then mutated (hits set to 999) and the store
  still reads `{ size: 3, hits: 1, misses: 4, evictions:
  1 }`, showing the snapshot is a detached copy, not a
  live view. The demo tests pin the segment against
  hand-written expectations, including an independent
  in-test counter script and detached-copy check. Demo
  and tests only; no library behavior change.

- A payout dedupe snapshot persistence segment closing
  the CLI demo: a fresh `PayoutEventDedupe` under an
  injected fixed clock records two fixed payout
  `eventId`s (each new on first sight, a duplicate on
  immediate redelivery), exports them with
  `exportSnapshot()` (only the snapshot version and
  entry count are printed, never the full entries),
  round-trips the snapshot through JSON text, and
  restores it with `PayoutEventDedupe.restore()` — the
  restored store's observability counters start at
  zero, yet both ids still read as duplicates and an
  unseen id reads as new — and a detached copy of the
  snapshot with its version rewritten to 2 is rejected
  with the exact invalid-snapshot error
  (`PayoutEventDedupe: invalid snapshot: unsupported
  snapshot version 2 (expected 1)`). The demo tests pin
  the segment against hand-written expectations,
  including an independent in-test round-trip and
  version rejection. Demo and tests only; no library
  behavior change.

- A subscribe `onError` error routing benchmark path:
  `npm run bench` now also times `subscribe` with one
  fixed throwing listener and a collecting `onError`
  hook over the full `DRAFT -> PAID` lifecycle on a
  fresh task per iteration — the failure-visibility
  side of the collecting-listener subscribe row,
  previously unmeasured (the bench's subscribe paths
  never routed a listener error). Its per-iteration
  self-check pins that every dispatch succeeded, the
  history count and the routed report count both equal
  the dispatch count (8), every report carries the
  pinned listener message, and the first report's
  context is the hand-pinned PUBLISH DRAFT -> OPEN;
  outside the timed loop, a probe pins that a throwing
  `onError` hook is swallowed too and the non-function
  `onError` rejection is pinned to its exact message
  (`invalid subscribe: onError must be a function, got
  string`, registering nothing). The README Benchmarks
  table is refreshed from one real run and gains the
  new row (`subscribe onError (full lifecycle, 1
  throwing listener)` at ~925.4 ops/sec on that run,
  against ~6,392 ops/sec for the collecting-listener
  subscribe pass). No network, no randomness, and no
  wall clock. Benchmark only; no library behavior
  change.

- A subscribe `onError` error routing segment closing
  the CLI demo: a dedicated task (DEMO-022) carries a
  listener that throws `Error("demo listener failure")`
  on every notification, subscribed with a collecting
  `onError` hook; a short fixed-timestamp chain
  (PUBLISH / ACCEPT / START_CAPTURE) is dispatched and
  the demo prints the routed count (3) and the first
  report's dispatch context (PUBLISH DRAFT -> OPEN),
  asserting outside the printed lines that all
  dispatches returned normally, the audit history is
  complete, every routed context matches the
  hand-pinned chain, and — on a probe task (DEMO-023)
  — that a throwing `onError` hook is swallowed too.
  The demo tests pin the segment against hand-written
  expectations, including independent in-test routing
  and probe tasks. Demo and tests only; no library
  behavior change.

- A single-target payout webhook delivery benchmark path:
  `npm run bench` now also times `deliverPayoutWebhook`
  delivering the bench's signed webhook to one fixed
  endpoint through an injected fake `fetchImpl` that
  answers 200 immediately, with `backoffMs` 0 and an
  injected no-op `sleepImpl` — the steady-state cost of
  one signed POST, previously visible only inside the
  4-endpoint fan-out row's numbers. Its per-iteration
  self-check pins the reported result (`{ ok: true,
  attempts: 1, status: 200 }`), exactly one captured
  call to the pinned URL, and a captured body
  byte-identical to the signed body whose
  `X-Hub-Signature-256` equals the `buildPayoutWebhook`
  product's signature and verifies over the captured
  body; outside the timed loop, a persistent-500 script
  is pinned to the reported (never thrown)
  retry-exhaustion shape (`{ ok: false, attempts: 3,
  status: 500, error: "server responded with status
  500" }` after exactly 3 calls under the default
  `maxAttempts`). The README Benchmarks table is
  refreshed from one real run and gains the new row
  (`deliverPayoutWebhook (single endpoint)` at ~53,958
  ops/sec on that run, against ~3,913 ops/sec for one
  4-endpoint fan-out pass). No network, no randomness,
  and no real waiting. Benchmark only; no library
  behavior change.

- A single-target payout webhook delivery segment closing
  the CLI demo: the main task's signed webhook is delivered
  with `deliverPayoutWebhook` to one fixed endpoint
  (`https://payouts.example.com/hooks/payout`) through an
  injected fake fetch scripted to answer 500 then 200, with
  `backoffMs` 0 and a no-op `sleepImpl` (no network, no real
  waiting). The demo prints the delivery result (`ok`,
  2 attempts, status 200) — noting that a 429 `Retry-After`
  hint would have set the retry's delay, clamped to
  `maxRetryDelayMs`, while the 500 fell back to exponential
  backoff — and asserts outside the printed lines that the
  result matches the hand-pinned contract, that both
  captured wire calls carry the byte-identical signed body
  and the webhook's own signature, and that the captured
  wire body verifies under the demo secret with
  `verifyPayoutWebhook`; the demo tests pin the segment
  against hand-written expectations, including an
  independent in-test redelivery of the same webhook.
  Demo and tests only; no library behavior change.

- A transition-table pure object construction benchmark
  path: `npm run bench` now also times `transitionTable()`
  with no arguments — the plain-object edge list in
  declaration order, without any serialization, that the
  JSON export and the diagram both derive from — whose
  cost was previously invisible inside the JSON row's
  construction-plus-serialization total. Its
  per-iteration self-check pins the output to the
  hand-written expectations in the bench comments (all
  19 edges written out in full in declaration order —
  the list pinned by the committed snapshot — with
  every edge's keys in from / event / to order,
  spot-checked against the `transitionTableJson` edge
  set through the shared pinned first edge, payout edge
  (index 14), and last edge); outside the timed loop,
  the full edge set is compared to the parsed JSON edge
  set edge for edge and a hand-pinned non-existent edge
  (`DRAFT` / `PAYOUT_COMPLETE` / `PAID`) is confirmed
  absent from both. The README Benchmarks table is
  refreshed from one real run and gains the new row
  (`transitionTable (19 edges)` at ~91,351 ops/sec on
  that run, against ~11,489 ops/sec for the JSON row —
  the serialization share of the export is now
  separable from the pure construction cost). No
  network, no randomness, and no wall clock. Benchmark
  only; no library behavior change.

- A single-step transition dispatch benchmark path:
  `npm run bench` now also times `benchTransition` —
  restoring a fixed OPEN snapshot (one `PUBLISH` entry
  at the fixed base instant) and dispatching exactly
  one legal step (`ACCEPT` with the quoted amount 125,
  pinned at `BASE + 1s`) on every iteration — the
  steady-state cost of a single dispatch (restore plus
  one hash-chained audit append), previously visible
  only inside the full-lifecycle aggregate. Its
  per-iteration self-check pins the hand-written
  expectations in the bench comments (the state
  advances exactly one step, OPEN to ACCEPTED; the
  history grows by exactly one entry; the appended
  entry's `seq` continues the snapshot's `seq` with no
  gap — cross-checked against the transition table);
  outside the timed loop, an exhaustive
  pure-`transition()` check pins all 13 states x 15
  events (the 19 legal edges return their hand-pinned
  targets, every other pair throws exactly
  `invalid transition: <event> from <state>`), and the
  illegal `PAYOUT_COMPLETE` dispatch from OPEN is
  pinned to be rejected with that same message,
  leaving the restored task untouched. The README
  Benchmarks table is refreshed from one real run and
  gains the new row (`benchTransition (single step,
  snapshot restore)` at ~26,157 ops/sec on that run).
  No network, no randomness, and no wall clock: every
  dispatch timestamp is fixed. Benchmark only; no
  library behavior change.

- An SLA deadline write benchmark path:
  `npm run bench` now also times
  `setSlaDeadline` / `clearSlaDeadline` as one
  write–overwrite–clear cycle on a shared fixed OPEN
  task (set the current state's deadline from a `Date`
  at `2026-05-01T09:00:00.000Z`, overwrite it from an
  ISO string at `2026-06-01T09:00:00.000Z`, then clear
  it — the clear restores the fixture's initial
  no-deadline state, so the same task serves every
  iteration) — the write side of the existing
  `getSlaDeadline` read path, whose cost was
  previously invisible inside the watchdog totals.
  Its per-iteration self-check pins every read-back
  to the hand-written expectations in the bench
  comments (the set and overwritten deadlines read
  back exactly, the cleared state reads back
  `undefined`, and the task stays in OPEN with its
  single PUBLISH entry throughout — the writes are
  configuration, never a dispatch; cross-checked
  against the SLA tests); outside the timed loop,
  exhaustive checks on separate probe tasks pin the
  per-state and clear-all forms, the normalized-ISO
  storage of a non-ISO parseable input, the setter's
  one rejection (an unparseable deadline, rejected
  with exactly `invalid SLA deadline: not-a-date`,
  leaving the stored value untouched), and that
  setting a deadline on a terminal (ABANDONED) task
  is stored rather than rejected — the setter has
  no state guard. The README Benchmarks table is
  refreshed from one real run and gains the new row
  (`setSlaDeadline + clearSlaDeadline (OPEN task
  write cycle)` at ~194,121 ops/sec on that run).
  No network, no randomness, and no wall clock:
  every dispatch timestamp and every deadline is
  fixed. Benchmark only; no library behavior change.
- A dispatch note length guard benchmark path:
  `npm run bench` now also times the `MAX_NOTE_LENGTH`
  boundary in `dispatch()` over a fixed 2-case corpus
  (a note of exactly 32768 characters accepted on a
  fresh task, and a note of 32769 characters rejected)
  — the audit-history anti-inflation guard every
  dispatch pays, whose cost was previously invisible
  inside the dispatch totals. Its per-iteration
  self-check pins both cases to the hand-written
  expectations in the bench comments (the at-limit
  dispatch lands in OPEN with exactly 1 history entry
  whose stored note length is 32768; the over-limit
  dispatch is rejected with exactly `invalid dispatch
  options: note must be at most 32768 characters, got
  32769`, leaving the fresh task in DRAFT with 0
  history entries; cross-checked against the
  actor/note hardening tests); the notes are
  presented only by length and are never printed.
  The README Benchmarks table is refreshed from one
  real run and gains the new row
  (`MAX_NOTE_LENGTH note guard (2-case corpus)` at
  ~6,908 ops/sec on that run). No network, no
  randomness, and no wall clock: every dispatch
  timestamp is fixed. Benchmark only; no library
  behavior change.
- An SLA deadline clearing segment closing the CLI
  demo: a dedicated task (DEMO-021) sits in ACCEPTED
  carrying fixed SLA deadlines for three states —
  ACCEPTED at `2026-03-25T09:00:00.000Z`, CAPTURING at
  `2026-03-26T09:00:00.000Z`, and SUBMITTED at
  `2026-03-27T09:00:00.000Z` — and is overdue at the
  fixed screening instant `2026-03-25T10:00:00.000Z`.
  `clearSlaDeadline("ACCEPTED")` clears only the current
  state's deadline: its read-back is `undefined` and the
  `isOverdue` verdict at the same instant turns `false`,
  while the CAPTURING and SUBMITTED deadlines read back
  untouched; `clearSlaDeadline()` with no argument then
  clears every remaining deadline (all three states read
  back `undefined`). Clearing is configuration, not a
  dispatch — the task stays in ACCEPTED with its 2
  history entries throughout. The segment itself asserts
  all of this outside the printed lines against the
  hand-pinned deadlines and verdicts (cross-checked
  against the `clearSlaDeadline` source and the SLA
  tests). `runDemo()` returns the dedicated task, the
  hand-pinned deadlines, and the before / after verdicts
  and read-backs; the demo tests pin them against
  hand-written expectations cross-checked against an
  independent in-test task, the exact printed lines in
  the golden output, and the segment's printed-line
  determinism across two runs. No network, no
  randomness, and no wall clock (fixed timestamps
  throughout). Demo and tests only; no library behavior
  change.
- An SLA deadline-read benchmark path: `npm run bench`
  now also times `getSlaDeadline(state)` over all 13
  states on one fixed ACCEPTED task carrying a deadline
  for exactly two states (OPEN at
  `2026-02-01T09:00:00.000Z` and ACCEPTED at
  `2026-03-01T09:00:00.000Z`) — the read a watchdog pays
  on every poll tick before it may judge overdue, whose
  cost was previously invisible inside the watchdog /
  `isOverdue` totals. Its per-iteration self-check pins
  every returned value to the hand-written expectations
  in the bench comments (the two set states return their
  fixed ISO deadlines, the other eleven states return
  `undefined`, and the no-argument form returns the
  current ACCEPTED state's deadline; cross-checked
  against the SLA tests); outside the timed loop, an
  exhaustive check on a separate probe task pins that
  overwriting a deadline reads back the new value and
  leaves the timed fixture untouched. The README
  Benchmarks table is refreshed from one real run and
  gains the new row (`getSlaDeadline (13 states, 2 set)`
  at ~681,379 ops/sec on that run). No network, no
  randomness, and no wall clock: every dispatch
  timestamp and every deadline is fixed. Benchmark
  only; no library behavior change.
- A terminal-state judgement segment closing the CLI
  demo: the standalone `isTerminal(state)` is called over
  all 13 states in transition-table declaration order and
  every verdict is printed with that state's outgoing-edge
  count — only PAID / ABANDONED / EXPIRED are terminal
  (3 of 13, each with 0 outgoing edges; the other ten
  states carry 1–3 outgoing edges, 19 edges in total). The
  segment itself asserts all of this outside the printed
  lines against the hand-pinned verdicts and counts
  (cross-checked against the `TERMINAL` set in the source
  and the `isTerminal` tests) and cross-checks the two
  views against each other: the isTerminal set equals,
  state for state, the set of states with no outgoing edge
  in `transitionTable()`, whose from/to enumeration is
  exactly the 13 listed states; the main task's PAID state
  reads terminal under both the standalone function and
  the instance getter. `runDemo()` returns the per-state
  verdicts, the terminal set, and the no-outgoing-edge
  set; the demo tests pin them against hand-written
  expectations cross-checked against an independent
  in-test recomputation, the exact printed lines in the
  golden output, and the segment's printed-line
  determinism across two runs. No network, no randomness,
  and no wall clock (the segment reads only the transition
  table). Demo and tests only; no library behavior change.
- Envelope-rejection benchmark self-checks for the JSON
  snapshot round-trip: the `toJSON + fromJSON snapshot
  round-trip (8 entries)` path in `npm run bench` (timed
  since the snapshot bench commit, but previously
  self-checked only on the positive fidelity side — the
  restored state, the full history entry for entry, and
  the re-export fixed point) now also pins, outside the
  timed loop, the strict snapshot reader's rejection
  side: a detached copy whose `v` is rewritten from 1 to
  2 is rejected with exactly `invalid snapshot:
  unsupported snapshot version 2`, and a detached copy
  carrying one extra top-level field is rejected with
  exactly `invalid snapshot: unknown field
  "benchExtraField"`; the intact fixture is pinned to
  restore afterwards, proving both tamper copies were
  detached. No network, no randomness, and no wall-clock
  reads. The README Benchmarks table is not refreshed in
  this change: the timed path set is unchanged (this
  strengthens an existing path's self-check rather than
  adding a path). Benchmark only; no library behavior
  change.
- A standalone overdue judgement segment closing the CLI
  demo: `isOverdue(task, now)` is called on three dedicated
  tasks (DEMO-018 in ACCEPTED with an ACCEPTED-state SLA
  deadline of 2026-03-24T09:00:00.000Z, DEMO-019 in ACCEPTED
  with no deadline, and DEMO-020 in ABANDONED with an
  ABANDONED-state deadline) at fixed instants, and its five
  boundary verdicts are printed — before the deadline
  `false`, exactly at the deadline `true` (the boundary is
  inclusive: `now >= deadline`), after the deadline `true`,
  the no-deadline task `false`, and the terminal task past
  its deadline `false`. The segment itself asserts all of
  this outside the printed lines against the hand-pinned
  verdicts (cross-checked against the `isOverdue` source
  and the SLA tests), and the predicate mutates nothing —
  DEMO-018 is still ACCEPTED when the segment ends.
  `runDemo()` returns the three dedicated tasks, the
  deadline, and the five verdicts in case order; the demo
  tests pin them against hand-written expectations
  cross-checked against an independent in-test task, the
  exact printed lines in the golden output, and the
  segment's printed-line determinism across two runs. No
  network, no randomness, and no wall clock (fixed
  timestamps throughout). Demo and tests only; no library
  behavior change.
- A note length limit segment closing the CLI demo: a
  dedicated task (DEMO-017) is dispatched under a fixed
  timestamp with a note of exactly `MAX_NOTE_LENGTH`
  (32768) characters — the dispatch succeeds, the task
  lands in OPEN with one history entry storing a note of
  that length, and only the length is printed, never the
  note itself — and a following dispatch with a
  32769-character note is rejected with `invalid dispatch
  options: note must be at most 32768 characters, got
  32769`, leaving state and history untouched. The segment
  itself asserts all of this outside the printed lines
  against the hand-pinned limit and error text
  (cross-checked against the dispatch source and the
  actor/note hardening tests). `runDemo()` returns the
  dedicated task, the limit, the boundary and over-limit
  lengths, the rejection error, and the post-rejection
  state and history length; the demo tests pin them
  against hand-written expectations cross-checked against
  an independent in-test dispatch, the exact printed lines
  in the golden output, and the segment's printed-line
  determinism across two runs. No network, no randomness,
  and no wall clock (fixed timestamps throughout). Demo
  and tests only; no library behavior change.
- Full-fidelity benchmark self-checks for hash-chain
  verification: the `verifyHistoryChain (8 entries)` path in
  `npm run bench` (timed since the first bench commit, but
  previously self-checked only on the boolean verdict for
  the intact history) now pins, on every iteration, the
  fixture's genesis link (the first entry's `prevHash`
  equal to `GENESIS_PREV_HASH`) and every successor link
  (each entry's `prevHash` equal to its predecessor's
  `hash`). Outside the timed loop, a detached tampered copy
  (the middle `SUBMIT` entry gaining a `payoutAmount` of
  999 it never carried) is pinned to return false, and the
  intact fixture is pinned to verify afterwards. No
  network, no randomness, and no wall-clock reads. The
  README Benchmarks table is not refreshed in this change:
  the timed path set is unchanged, and repeated real runs
  on this shared host swung too widely this round to
  publish a stable whole-table refresh. Benchmark only;
  no library behavior change.
- A snapshot version envelope segment closing the CLI demo:
  the main task snapshot's `v` field is printed and asserted
  equal to the imported `SNAPSHOT_VERSION` (1), a detached
  copy retagged `v: 2` is passed to
  `TaskLifecycle.fromJSON()` and its rejection is printed
  (`invalid snapshot: unsupported snapshot version 2` — a
  future format is refused, not silently misread), and the
  original snapshot is read back afterwards to show it
  still restores DEMO-001 in PAID. The segment itself
  asserts all three shapes outside the printed lines
  against the hand-pinned version and error text
  (cross-checked against the snapshot-version tests).
  `runDemo()` returns the snapshot version, the
  future-version rejection error, and the restored state;
  the demo tests pin them against hand-written
  expectations cross-checked against an independent
  in-test `fromJSON()` call, the exact printed lines in
  the golden output, and the segment's printed-line
  determinism across two runs. No network, no
  randomness, and no wall clock. Demo and tests only; no
  library behavior change.
- A single-task payout reconciliation detail segment closing
  the CLI demo: `payoutMismatch()` is called on the
  reconciliation branch's two settled tasks one at a time —
  the mismatched task (ACCEPT quote 4000, settled 3750.5)
  prints its full detail `{ quoted: 4000, paid: 3750.5,
  delta: -249.5 }`, and the task that settled exactly as
  quoted (2500 against 2500) prints the no-mismatch form,
  `undefined`. The segment itself asserts both shapes
  outside the printed lines against the hand-pinned amounts
  (delta = paid − quoted, rounded to cents; negative is an
  underpayment). `runDemo()` returns the detail object and
  the settled task's undefined result; the demo tests pin
  them against hand-written expectations cross-checked
  against an independent in-test `payoutMismatch()` call,
  the exact printed lines in the golden output, and the
  segment's printed-line determinism across two runs. No
  network, no randomness, and no wall clock. Demo and
  tests only; no library behavior change.
- Full-fidelity benchmark self-checks for the event-sourced
  rebuild: the `fromHistory (8-entry history)` path in
  `npm run bench` (timed since the first bench commit, but
  previously self-checked only on the rebuilt task's final
  state) now pins, on every iteration, the rebuilt task's
  id and state and its full history against the source
  history entry for entry (hashes included; compared
  field-wise and through the canonical NDJSON serializer,
  because rehydration normalizes history-entry key order).
  Outside the timed loop, a detached tampered copy (the
  `PAYOUT_COMPLETE` entry's `payoutAmount` altered from
  125 to 126) is pinned to be rejected with the hash-chain
  error, and the intact fixture is pinned to rebuild
  afterwards. No network, no randomness, and no
  wall-clock reads. The README Benchmarks table is
  refreshed from one real run. Benchmark only; no library
  behavior change.
- Benchmark coverage for the JSON snapshot round-trip:
  `toJSON()` + `TaskLifecycle.fromJSON()` over the fixed
  full-lifecycle task (8-entry history) now appears in
  `npm run bench` — the persistence path every restart
  pays (plain-JSON envelope export plus strict rehydration
  through the untrusted-snapshot reader). Per-iteration
  self-checks pin the restored state and the full history
  to the hand-written expectations in the bench comments
  (entry for entry, hashes included), the history-derived
  used RESUBMIT / DISPUTE counts (0 on both sides — the
  used counts are derived from the history, never stored),
  and the re-export fixed point at the same serialized
  byte length; outside the timed loop, a JSON text
  round-trip (`JSON.stringify` / `JSON.parse`) is pinned
  to restore identically. No network, no randomness, and
  no wall-clock reads. The README Benchmarks table is
  refreshed from one real run. Benchmark only; no library
  behavior change.
- A JSON snapshot round-trip segment closing the CLI demo:
  the main task is exported with `toJSON()`, serialized with
  `JSON.stringify` (the demo prints the serialized byte
  count — exact on every run, because the only varying
  fields, the main task's wall-clock timestamps and the
  hashes over them, are fixed-length), parsed back, and
  restored with `TaskLifecycle.fromJSON()`. The segment
  itself asserts the hand-pinned expectations outside the
  printed lines: snapshot `v` 1, state `PAID`, 12 history
  entries, the finite `maxResubmits` budget of 2 stored in
  the envelope, the restored state and full history equal
  to the original entry for entry (hashes included), the
  history-derived used RESUBMIT count at 1 of 2 on both
  sides, and an identical re-export at the same serialized
  length (the round-trip is a fixed point; `fromJSON`
  normalizes history-entry key order, values and hashes
  unchanged). `runDemo()` returns the snapshot text,
  its byte length, the restored task, and the used count;
  the demo tests pin them against hand-written expectations
  cross-checked against an independent in-test round-trip,
  the exact printed lines in the golden output, and the
  segment's printed-line determinism across two runs. No
  network, no randomness, and no new wall clock. Demo and
  tests only; no library behavior change.
- Benchmark coverage for dispatch subscription notification:
  `subscribe()` with one fixed collecting listener over the
  full `DRAFT → PAID` lifecycle (8 dispatches) now appears in
  `npm run bench`. The task is rebuilt fresh on every
  iteration because dispatch mutates it, so the number
  includes the fixture-rebuild cost. Per-iteration
  self-checks pin the notification sequence to the
  hand-written expectations in the bench comments (exactly 8
  notifications in dispatch order, each `(event, from, to)`
  triple in place, each carried entry equal to the history
  entry with the same `seq`, field for field, cross-checked
  against the subscribe tests); outside the timed loop, an
  unsubscribe check pins that a further dispatch notifies
  nobody and an isolation check pins that a throwing listener
  neither breaks a dispatch nor starves its peer. No network,
  no randomness, and no wall-clock reads. The README
  Benchmarks table is refreshed from one real run. Benchmark
  only; no library behavior change.
- A README diagram sync check segment closing the CLI demo:
  `readmeDiagramInSync()` — imported directly from
  `src/diagram.ts` (it is not re-exported from the package
  entry, the same import the benchmark uses) — reads this
  repo's README and reports whether it embeds the exact
  `stateDiagram()` block generated in the previous segment,
  and the demo prints that verdict plus the checked file and
  the CLI `--check` equivalent. The segment itself asserts
  the hand-pinned expectation (`true` — the in-sync state
  the test suite pins via the CLI `--check` test and the
  README drift test) outside the printed verdict.
  `runDemo()` returns the verdict; the demo tests pin it
  against hand-written expectations cross-checked against
  the library check itself and the README-embedded copy, the
  exact printed lines in the golden output, and the
  segment's printed-line determinism across two runs. The
  only file read is this repo's `README.md`; no network, no
  randomness, and no wall clock. Demo and tests only; no
  library behavior change.
- Benchmark coverage for SLA overdue judgement:
  `isOverdue(task, now)` over a fixed corpus of 4 tasks now
  appears in `npm run bench`. All four tasks sit in ACCEPTED
  under one injected fixed `now`
  (`2026-10-04T00:00:00.000Z`): one already past its deadline,
  one whose deadline is exactly `now`, one whose deadline is
  still ahead, and one with no SLA deadline at all.
  Per-iteration self-checks pin every returned value to the
  hand-written expectations in the bench comments (`true` /
  `true` / `false` / `false`, cross-checked against the SLA
  tests; the exactly-at case pins the inclusive boundary —
  `now >= deadline`, not `>`), and an exhaustive check runs
  once outside the timed loop. No network, no randomness,
  and no wall-clock reads. The README Benchmarks table is
  refreshed from one real run. Benchmark only; no library
  behavior change.
- A state diagram generation segment closing the CLI demo:
  `stateDiagram()` renders the transition table as the Mermaid
  stateDiagram-v2 block the README embeds verbatim, and the
  demo prints a generation summary — the 24-line total and
  19-edge count plus the first, second, initial, first-edge,
  last-edge, and last lines. The segment itself asserts the
  pinned shape outside the printed summary (first line is the
  mermaid fence, the block carries the `stateDiagram-v2`
  header, and the edge-line count equals the transition
  table's edge count). `runDemo()` returns the full generated
  text and the edge-line count; the demo tests pin the block
  against hand-written expectations cross-checked against
  the library generator and the README-embedded copy, the
  exact printed lines in the golden output, and the segment's
  printed-line determinism across two runs. No network, no
  randomness, and no wall clock. Demo and tests only; no
  library behavior change.
- Benchmark coverage for the README diagram sync check:
  `readmeDiagramInSync()` with no arguments now appears in
  `npm run bench`, imported directly from `src/diagram.ts`
  (it is not re-exported from the package entry). To make
  that import side-effect free, the diagram CLI now runs
  only when executed directly — the same guard
  `src/demo.ts` uses — with no change to the CLI's behavior
  or output. Per-iteration self-checks pin the return value
  to the hand-written expectation in the bench comments
  (exactly `true` — the in-sync state the test suite pins
  via the CLI `--check` test and the README drift test),
  and an exhaustive check runs once outside the timed loop.
  The only file read is this repo's `README.md`; no network
  and no wall-clock reads. The README Benchmarks table is
  refreshed from one real run. Benchmark and diagram CLI
  guard only; no library behavior change.
- A transition-table JSON export segment closing the CLI demo:
  `transitionTableJson()` exports the whole transition table
  as canonical JSON, and the demo prints an export summary —
  the 19-edge total plus the first, payout (index 14), and
  last edges parsed back from the export text, with the
  per-edge `from, event, to` key order confirmed on every
  edge. `runDemo()` returns the raw export text and the
  parsed-back edges; the demo tests pin the structured
  results against hand-written expectations cross-checked
  against the committed transition-table snapshot file, the
  exact printed lines in the golden output, and the segment's
  printed-line determinism across two runs. No network, no
  randomness, and no wall clock. Demo and tests only; no
  library behavior change.
- Benchmark coverage for state diagram generation:
  `stateDiagram()` with no arguments now appears in
  `npm run bench`. Per-iteration self-checks pin the output
  to the hand-written expectations in the bench comments
  (exactly 24 lines — the opening fence, the
  `stateDiagram-v2` / direction / initial lines, the
  19 edges — the count pinned by the committed snapshot —
  and the closing fence — with all 13 states present, the
  first edge DRAFT / PUBLISH / OPEN, the payout edge
  PAYOUT_PENDING / PAYOUT_COMPLETE / PAID present, and the
  last edge DISPUTED / ARBITRATE_REJECT / REJECTED in
  place), and an exhaustive check runs once outside the
  timed loop. No network and no wall-clock reads. The
  README Benchmarks table is refreshed from one real run.
  Benchmark only; no library behavior change.
- Benchmark coverage for transition-table JSON export:
  `transitionTableJson()` with no arguments now appears in
  `npm run bench`. Per-iteration self-checks parse the output
  back and pin it to the hand-written expectations in the bench
  comments (exactly 19 edges — the count pinned by the committed
  snapshot — with the first edge DRAFT / PUBLISH / OPEN, the
  payout edge PAYOUT_PENDING / PAYOUT_COMPLETE / PAID present,
  and the last edge DISPUTED / ARBITRATE_REJECT / REJECTED in
  place, and a trailing newline on the raw text), and an
  exhaustive check runs once outside the timed loop. No network
  and no wall-clock reads. The README Benchmarks table is
  refreshed from one real run. Benchmark only; no library
  behavior change.
- A standalone history parsing segment closing the CLI demo:
  a fixed JSON text carrying the same five-entry
  PUBLISH..BEGIN_REVIEW chain that opens the main task (fixed
  timestamps, hashless legacy form) is parsed with
  `parseHistory()` alone — no `TaskLifecycle` instance
  involved — printed entry by entry, and compared against the
  main task's own history prefix on one line; a detached copy
  whose third entry's `from` is rewritten is rejected with the
  chain-break error, asserted outside the printed parse and
  reported on one closing line. `runDemo()` returns the parsed
  entries, the prefix-match verdict, and the rejection message;
  the demo tests pin the structured results against
  hand-written expectations cross-checked by an independent
  re-parse, the exact printed lines in the golden output, and
  the segment's printed-line determinism across two runs. No
  network, no randomness, and no wall clock. Demo and tests
  only; no library behavior change.
- Benchmark coverage for terminal-state judgement:
  `isTerminal(state)` over all 13 states (in transition-table
  declaration order) now appears in `npm run bench`.
  Per-iteration self-checks pin every returned value to the
  hand-written truth table in the bench comments (only the
  terminal states PAID / ABANDONED / EXPIRED return `true`; the
  other ten states return `false`), and an exhaustive check
  runs once outside the timed loop. No network and no
  wall-clock reads. The README Benchmarks table is refreshed
  from one real run. Benchmark only; no library behavior change.
- An allowed-events listing segment closing the CLI demo:
  `allowedEvents(state)` is run over all 13 states in
  transition-table order and printed as one line per state — the
  query a task-list UI or a watchdog consults to decide what a
  task can do next. The three terminal states (PAID / ABANDONED /
  EXPIRED) return the empty list, and the main task's own PAID
  state is called out on its own line as that same empty set.
  The query is pure — no task instance, no dispatch, no
  mutation — so the segment adds no network, no randomness, and
  no wall clock. `runDemo()` returns the per-state listing plus
  the main task's (empty) allowed set; the demo tests pin the
  structured results against hand-written expectations
  cross-checked against the transition table, the exact printed
  lines in the golden output, and the segment's printed-line
  determinism across two runs. Demo and tests only; no library
  behavior change.
- A payout Retry-After parsing segment in the CLI demo: a fixed
  6-value corpus (`"2"`, `"  30 "`, a future HTTP-date, a past
  HTTP-date, `"banana"`, and `null`) is parsed with
  `parsePayoutRetryAfter()` under the fan-out segment's shared
  fixed instant (2026-03-20T09:00:00.000Z) reused as `nowMs` — no
  new instant, no network, no randomness, no wall clock.
  Delay-seconds normalize to milliseconds (2000 / 30000, the
  second value trimmed first), the future date yields its exact
  5000 ms delta, the past date clamps to 0, and the garbage and
  absent values return `undefined` (the caller's fallback to
  exponential backoff). A closing line ties the corpus to the
  fan-out segment: the risk endpoint answered 500, so its
  retries used backoff; had it answered 429 with a `Retry-After`
  header, the parsed wait (clamped to `maxRetryDelayMs`) would
  have set the next attempt's delay. `runDemo()` returns the six
  parsed results in corpus order; the demo tests pin the
  structured results (cross-checked by an independent re-parse
  of the same corpus under the same fixed now), the exact
  printed lines in the golden output, and the segment's
  printed-line determinism across two runs. Demo and tests only;
  no library behavior change.
- Benchmark coverage for standalone history parsing:
  `parseHistory(history)` over the fixed 8-entry chained
  history now appears in `npm run bench`. Per-iteration
  self-checks pin the returned entry count and the last
  entry's `seq` / state to the hand-written expectations
  (8 entries, last `seq` 8, final state PAID), and a detached
  tampered copy (its `PAYOUT_COMPLETE` entry's `payoutAmount`
  altered from 125 to 126) is rejected once, outside the timed
  loop, with the hash-chain error. No network and no
  wall-clock reads. The README Benchmarks table is refreshed
  from one real run. Benchmark only; no library behavior change.
- An SLA watchdog batch execution branch in the CLI demo:
  three more tasks (`DEMO-014` / `DEMO-015` / `DEMO-016`) rebuild
  the SLA screening branch's batch fresh from the same fixed
  literals — the executor mutates its inputs and the original
  SLA tasks are already settled (`DEMO-001` PAID, `DEMO-002`
  EXPIRED) — and are executed under the very same fixed
  screening `now` (2026-03-06T09:00:00.000Z, reused from the SLA
  branch; no new screening instant, no network, no randomness)
  with `expireOverdueTasks()`. `DEMO-014` mirrors `DEMO-002`'s
  setup exactly (ACCEPTED, deadline 2026-03-03) and `DEMO-015`
  sits in OPEN past its 2026-03-04 deadline: both are screened
  by `expiredTasks()` and both are expired by the executor, so
  the screening subset and the execution's acted set agree.
  `DEMO-016` (ACCEPTED, deadline 2026-03-10, still ahead) is
  never attempted and produces no result entry (2 attempted,
  2 expired, 0 failed). The executor takes no action callback,
  so its EXPIRE entries carry the library defaults (no actor, a
  wall-clock audit timestamp); the segment prints no history for
  the rebuilt tasks and none of those timestamps, so every
  printed line is a fixed literal or derived from one.
  `runDemo()` returns the three tasks, the pre-execution
  screening subset and the per-task results; the demo tests pin
  the structured results (cross-checked by an independent batch
  driven from the same fixed literals through the same
  executor), the exact printed lines in the golden output, and
  the segment's printed-line determinism across two runs. Demo
  and tests only; no library behavior change.
- Benchmark coverage for the allowed-events query:
  `allowedEvents(state)` over all 13 states (in transition-table
  declaration order) now appears in `npm run bench`. Per-iteration
  self-checks pin every returned list to the hand-written
  expectations in the bench comments (each non-terminal state
  returns exactly its outgoing events; the terminal states PAID /
  ABANDONED / EXPIRED return an empty list), and an exhaustive
  check runs once outside the timed loop. No network and no
  wall-clock reads. The README Benchmarks table is refreshed
  from one real run. Benchmark only; no library behavior change.
- An audit hash-chain segment in the CLI demo, printed right
  after the main task's history: `verifyHistoryChain` runs on
  the intact 12-entry history (genesis-linked, every hash
  recomputes — verdict `true`); a detached copy whose
  `PAYOUT_COMPLETE` entry's `payoutAmount` is altered from
  10098.5 to 10099.5 is detected (verdict `false` — the stored
  hash no longer recomputes from the altered canonical
  content); and the original history re-verifies `true`
  afterwards, proving the tamper check never touched it. This
  is the verify-before-replay check an auditor runs before
  trusting a persisted history (the demo's closing segment
  replays that same history). `runDemo()` returns the three
  structured values (`historyChainVerified`,
  `tamperedChainVerified`, `tamperedPayoutAmount`); the demo
  tests pin them (cross-checked by a hand-built tamper in the
  test itself), the exact printed lines in the golden output,
  and the segment's determinism across two runs (it prints no
  timestamps or hashes). Demo and tests only; no library
  behavior change.
- A stale-task batch execution branch in the CLI demo: four
  more tasks (`DEMO-010` / `DEMO-011` / `DEMO-012` / `DEMO-013`)
  are driven under fixed-literal timestamps and executed at the
  screening branch's fixed `now` (2026-03-22T09:00:00.000Z; no
  network, no randomness, no wall clock) with `actOnStaleTasks()`
  under 7-day dwell budgets for ACCEPTED, CAPTURING and
  SUBMITTED, using a custom action that dispatches `ABANDON`
  with the fixed execution instant as its audit timestamp.
  `DEMO-010` has sat in SUBMITTED for 12 days (stale, but
  SUBMITTED has no ABANDON edge) and is placed first on purpose:
  its action fails with `invalid transition: ABANDON from
  SUBMITTED`, it is left untouched, and the batch keeps going —
  `DEMO-011` (ACCEPTED for 17 days) and `DEMO-012` (CAPTURING
  for 14 days) are both abandoned, while `DEMO-013` (ACCEPTED
  for 1 day, within budget) is never attempted and produces no
  result entry (3 attempted, 2 acted, 1 failed). `runDemo()`
  returns the four tasks and the per-task results; the demo
  tests pin the structured results (cross-checked by an
  independent batch rebuilt from hand-written histories and run
  through the same executor), the exact printed lines, and the
  segment's byte-identical determinism across two runs. Demo
  and tests only; no library behavior change.
- A stale-task dwell screening branch in the CLI demo: three
  more tasks (`DEMO-007` / `DEMO-008` / `DEMO-009`) are driven
  under fixed-literal timestamps and screened at one fixed `now`
  (2026-03-22T09:00:00.000Z; no network, no randomness, no wall
  clock). `DEMO-007` has sat in OPEN for 21 days — past the
  7-day OPEN dwell budget, so `staleTasks()` selects it — but
  its OPEN SLA deadline (2026-03-25) is still ahead, so
  `expiredTasks()` does not; `DEMO-008` has sat in IN_REVIEW
  for 1 day — within the 5-day IN_REVIEW dwell budget, so not
  stale — but its IN_REVIEW SLA deadline (2026-03-21T12:00)
  has passed, so `expiredTasks()` selects it; `DEMO-009` has
  sat in OPEN for 1 day with no SLA deadline and is selected
  by neither screen. The branch prints each task's dwell
  beside its per-state budget and the two screens' subsets
  side by side — the same batch reads differently under the
  dwell lens than under the deadline lens — and both screens
  are pure, so no task is dispatched or mutated. `runDemo()`
  returns the three tasks and both subsets; the demo tests
  pin the structured results (cross-checked by an independent
  re-screening under the same fixed `now` and budgets), the
  exact printed lines, and the segment's byte-identical
  determinism across two runs. Demo and tests only; no
  library behavior change.
- A multi-endpoint fan-out delivery segment in the CLI demo:
  after the batch segment, the main task's payout event is
  delivered with `deliverPayoutWebhookToMany` to three fixed
  endpoints (billing / risk / notifications) under one shared
  fixed `now` (2026-03-20T09:00:00.000Z) and one shared
  `eventId`, each endpoint signed with its own demo secret,
  through an injected fake `fetchImpl` (no real network) and a
  no-op `sleepImpl` with `backoffMs: 0` (no real sleeps). The
  risk endpoint answers 500 on every attempt and fails after
  the default 3 attempts while the other two succeed on their
  first attempt — the results print in input order (2
  delivered, 1 failed) with a shared-event check line.
  `runDemo()` is now async and returns the fan-out result plus
  the wire calls the fake fetch received; the demo tests pin
  the structured results (cross-checked against the recorded
  wire bodies and signatures, each verifying only under its
  own endpoint's secret), the exact printed lines, and the
  segment's byte-identical determinism across two runs. Demo
  and tests only; no library behavior change.
- Benchmark coverage for per-task payout mismatch judgement:
  `payoutMismatch()` over a fixed set of 5 tasks (settled exactly
  as quoted, settled for a different amount, missing quote,
  missing settled amount, and one non-PAID task; fixed dispatch
  timestamps) now appears in `npm run bench`. Per-iteration
  self-checks pin every returned value to the hand-written
  expectations in the bench comments (the mismatched task's delta
  is computed by hand; the other four shapes yield `undefined`),
  and an exhaustive check runs once outside the timed loop. No
  network and no wall-clock reads. The README Benchmarks table
  is refreshed from one real run. Benchmark only; no library
  behavior change.
- A dispatch subscription branch in the CLI demo: a sixth task
  (`DEMO-006`) is created under fixed-literal timestamps
  (2026-03-19; no network, no randomness, no wall clock) and a
  collecting listener is subscribed before any dispatch. The
  listener receives the first three dispatches in order —
  `PUBLISH` DRAFT → OPEN, `ACCEPT` OPEN → ACCEPTED,
  `START_CAPTURE` ACCEPTED → CAPTURING — each `(event, from, to)`
  matching the audit history entry with the same seq; after
  `unsubscribe`, a further `SUBMIT` dispatch moves the task to
  SUBMITTED but produces no new notification. `runDemo()` returns
  the task, the collected notifications, the history-match
  verdict, and the post-unsubscribe notification count, and the
  demo tests pin the structured results (cross-checked against
  the task history), the exact printed lines, and the segment's
  byte-identical determinism across two runs. Demo and tests
  only; no library behavior change.
- Benchmark coverage for payout Retry-After parsing:
  `parsePayoutRetryAfter()` over a fixed 11-value corpus
  (delay-seconds, a future HTTP-date, a past HTTP-date, signed
  numbers, garbage, and absent values) under an injected fixed
  `nowMs` now appears in `npm run bench`. Per-iteration
  self-checks pin every returned value to the hand-written
  expectations in the bench comments (a past date clamps to 0,
  signed values are rejected, absent / garbage values yield
  `undefined`), and an exhaustive check runs once outside the
  timed loop. No network and no wall-clock reads. The README
  Benchmarks table is refreshed from one real run. Benchmark
  only; no library behavior change.
- An event-sourcing replay segment closing the CLI demo: the main
  task's 12-entry audit history is exported with
  `historyToNdjson()`, printed in full (one canonical JSON entry
  per line), parsed back with `historyFromNdjson()`, and replayed
  with `TaskLifecycle.fromHistory()` — the replayed task lands in
  the same PAID state with a history deep-equal to the original's,
  last entry included, and re-exporting it reproduces the NDJSON
  byte for byte. `runDemo()` returns the NDJSON text and the
  replayed task, and the demo tests pin the structured round-trip
  (cross-checked against an independent parse + replay), the
  exact printed lines, and the segment's agreement across two
  runs once the main task's own timestamps and derived hash-chain
  links are normalized. Demo and tests only; no library behavior
  change.
- A receiver-side dedupe segment in the CLI demo: after the single
  payout webhook is built and verified, its `eventId` is fed
  through a `PayoutEventDedupe` under an injected fixed clock
  (starting 2026-03-18T09:00:00.000Z, advanced by hand — no wall
  clock). The first delivery is a new event and the payout is
  booked, a redelivery of the same `eventId` is reported as a
  duplicate and skipped, and once the clock advances by exactly
  the demo TTL (60,000 ms; the library default is 3,600,000 ms)
  the same id is accepted again at the TTL boundary.
  `runDemo()` returns the three `checkAndRecord` outcomes, and
  the demo tests pin the structured results (cross-checked
  against an independent dedupe instance under the same clock),
  the exact printed lines, and the segment's determinism across
  two runs. Demo and tests only; no library behavior change.
- A reconciliation screening branch in the CLI demo: after the
  batch webhook segment, two more tasks are driven to PAID under
  fixed-literal timestamps, each with one deliberate flaw —
  `DEMO-004` settles exactly as quoted but its `PAYOUT_COMPLETE`
  entry carries no `payoutRef`, and `DEMO-005` settles under a
  `payoutRef` for 3750.5 against an `ACCEPT` quote of 4000. All
  five demo tasks are then screened with `unreconciledPayouts()` /
  `mismatchedPayouts()` / `totalPaidOut()`: each flawed task is
  flagged by exactly one screen, the main task by neither, and the
  paid-out total prints the hand-computed 16349
  (10098.5 + 2500 + 3750.5; the EXPIRED and REJECTED tasks
  contribute nothing). `runDemo()` returns both branch tasks, both
  screening results, and the total, and the demo tests pin the
  structured results, the exact screening lines, and the segment's
  determinism across two runs. Demo and tests only; no library
  behavior change.
- Benchmark coverage for payout event dedupe restore:
  `PayoutEventDedupe.restore()` rebuilding a dedupe from a
  1,000-entry snapshot (the persisted JSON-round-tripped form, all
  entries live at load under the default TTL and capacity) now
  appears in `npm run bench`, next to the existing duplicate-hit
  path. Per-iteration self-checks pin the restored size and the
  zeroed observability counters to the hand-written expectations in
  the bench comments and spot-check the first / middle / last
  snapshot ids as duplicates; an exhaustive all-ids check (1,000
  hits, unseen-id first-sighting semantics intact) runs once
  outside the timed loop. The README Benchmarks table is refreshed
  from one real run. Benchmark only; no library behavior change.
- A batch payout webhook segment in the CLI demo: after the
  single-build webhook section, the demo runs `buildPayoutWebhooks`
  over all three demo tasks (the PAID main task plus the EXPIRED SLA
  branch task and the REJECTED dispute branch task) under the shared
  demo secret, one shared fixed `now`, and a deterministic
  `eventId` factory, so the segment is byte-identical on every run.
  The PAID task's webhook is printed with its per-item `eventId` and
  verified with `verifyPayoutWebhook`; each non-PAID task prints
  only `{ taskId, error }`, and the closing summary states the
  per-item isolation rule — a non-PAID task fails only itself and
  never blocks later tasks (the third task is still attempted after
  the second errors). `runDemo()` returns the batch results and
  their per-item verification outcomes, and the demo tests pin the
  structured results, the exact error text, and the segment's
  determinism across two runs. Demo and tests only; no library
  behavior change.

- A DISPUTE appeal branch in the CLI demo: a third task (`DEMO-003`)
  is rejected in QA, the contributor DISPUTEs the rejection into
  DISPUTED, and a moderator's ARBITRATE_REJECT lands it back in
  REJECTED (not a terminal state), with the full audit history
  printed. The demo task carries `maxDisputes: 1` and uses 1 of the
  1 — the demo source and output state explicitly that the library
  default is unlimited, so the budget is not mistaken for a built-in
  cap — and the demo tests pin the branch's transition lines, its
  fixed-literal timestamps, and the fact that a second DISPUTE throws
  `dispute budget exhausted` without leaving a trace. The main
  DRAFT → PAID chain and the SLA watchdog branch are unchanged, and
  the payout webhook section still closes the demo. Demo and tests
  only; no library behavior change.
- Benchmark coverage for watchdog execution: `expireOverdueTasks()`
  and `actOnStaleTasks()` (with its default ABANDON action) over the
  same fixed batch of 12 mixed-state tasks as the watchdog screening
  paths now appear in `npm run bench`. Both executors dispatch and
  mutate the tasks they act on, so every timed iteration rebuilds the
  batch fresh — the reported numbers include that rebuild cost and
  are a conservative floor for the pure executor cost. Per-iteration
  self-checks pin the hand-counted outcomes written out in the bench
  comments (3 of the 4 overdue tasks expire, the IN_REVIEW one fails
  in isolation; 1 of the 4 stale actions succeeds, the rest fail in
  isolation) and the resulting task states, and the README
  Benchmarks table is refreshed from one real run. Benchmark only;
  no library behavior change.
- The CLI demo is now an importable `runDemo()` (same shape as the
  sibling demos): it returns both demo tasks, the SLA screening
  result, the built payout webhook with its verification outcome,
  and the exact printed `lines`, with printing kept behind the
  direct-execution guard. `npm run demo` output is unchanged — a
  golden test pins the pre-refactor output line for line, normalizing
  only the values that already varied between any two runs (the main
  task's wall-clock timestamps and the webhook `at` / `eventId` /
  signature derived from them) — and the demo tests now assert the
  structured payload/history values in-process, keeping one
  subprocess smoke test for the CLI entry point. Refactor and tests
  only; no library behavior change.
- Batch payout webhook building: `buildPayoutWebhooks(tasks, secret, opts?)`
  returns one `{ taskId, webhook }` / `{ taskId, error }` result per
  input task, in input order — a non-PAID task fails only itself and
  never blocks later tasks, while call-level configuration errors
  (empty secret, invalid shared `now`, non-function `eventIdFactory`,
  non-array `tasks`) throw for the whole batch. The batch shares the
  `now` timestamp and the `eventId` generation strategy
  (`eventIdFactory`, default `crypto.randomUUID()`), never the
  `eventId` value: each task is a distinct payout with its own
  `eventId`, and each built webhook verifies exactly as a single
  `buildPayoutWebhook` build does. Building is a signing primitive
  only — no delivery, queueing, or retry is added.
- A payout webhook field-set audit (README "Payout webhooks"): the
  payload's fields were checked one by one against the audit history
  and escrow's settlement payload — every identifier/settlement
  field derivable from the same history (`taskId`, `payoutRef`,
  `payoutAmount`, `quotedAmount`) is already carried, so no field
  was invented; the README documents each field's source, escrow
  counterpart, and omission rule, and new snapshot tests pin the
  exact field set and canonical key order (tampering with, stripping,
  or adding any field fails verification). Documentation and tests
  only; no behavior change.
- A README FAQ section answering the positioning questions honestly:
  this is an off-chain reproduction of the case study's lifecycle
  rules, not the real DataQuest platform backend; `PAID` records a
  dispatched `PAYOUT_COMPLETE`, not a verified external payment; SLA
  deadlines are advisory and expiry stays an explicit `EXPIRE` event;
  the payout webhook is a signed notification, not a payment; and
  snapshots/NDJSON are export formats, not built-in storage.
  Documentation only; no behavior change.
- Payout webhook payloads now carry `quotedAmount` (the owed amount
  from the last `ACCEPT` audit entry, derived exactly as
  `payoutMismatch()` derives it), placed after `payoutAmount` in the
  signed canonical key order and omitted as a whole key when the last
  `ACCEPT` entry carries no quote. Receivers can recompute the
  quoted-vs-settled comparison locally; the field only carries data,
  adjudication stays with the receiver.
- Benchmark coverage for the NDJSON audit-log round-trip:
  `historyToNdjson` export and `historyFromNdjson` import (per-line
  parsing interleaved with full hash-chain re-verification) now appear
  in `npm run bench` alongside the existing paths, with the README
  Benchmarks table refreshed from one real run.
- Benchmark coverage for payout reconciliation screening:
  `mismatchedPayouts` and `unreconciledPayouts` over a fixed batch of
  12 PAID tasks (hand-counted screening expectations as bench
  self-checks) now appear in `npm run bench`, with the README
  Benchmarks table refreshed from one real run.
- Benchmark coverage for payout webhook fan-out delivery:
  `deliverPayoutWebhookToMany` to 4 endpoints through an injected
  deterministic fake fetch (immediate 200 — no network, no real sleep;
  per-iteration self-checks pin one result per endpoint, all
  delivered, one shared `eventId`, and one byte-identical body, with a
  one-time check that each copy verifies under its endpoint's own
  secret) now appears in `npm run bench`, with the README Benchmarks
  table refreshed from one real run. This measures the library's
  fan-out overhead only, not network throughput.
- A `package.json` `exports` map for the package root
  (`.` → `types`/`import`/`default` under `dist/src/`), alongside a
  correction of `main`/`types`, which previously pointed at a
  non-existent `dist/index.js` instead of the real `dist/src/` build
  layout. Package self-reference import smoke tests pin the declared
  shape, the consistency with `main`/`types`, and that every declared
  entry file exists after a build.
- Continuous integration: a GitHub Actions workflow runs the test
  suite on push and on pull requests, on Node 20 and 22.
- The CLI demo (`npm run demo`) now exercises the reject→resubmit
  loop: the first submission is REJECTed in QA and RESUBMITted (the
  demo task is constructed with `maxResubmits: 2` and uses 1 of the 2;
  the library default remains unlimited), then passes on re-review
  and continues to PAID. Demo tests pin the new transition lines, the
  REJECT-before-RESUBMIT-before-APPROVE ordering, and the 12-entry
  audit history. Demo and documentation only; no behavior change.
- The CLI demo (`npm run demo`) now continues past the PAID state:
  it builds the signed payout webhook for the settled task with a
  clearly labelled demo-only secret (not a real credential), prints
  the payload fields and signature a receiver would see, and verifies
  it with `verifyPayoutWebhook`, printing the verification result.
  Demo tests pin the new output lines.
- The CLI demo (`npm run demo`) now includes an SLA watchdog branch:
  a second task (DEMO-002) whose ACCEPTED-state SLA deadline is
  already past at a fixed screening instant is found by
  `expiredTasks()` screening over both demo tasks, shown to still be
  ACCEPTED (the deadline is advisory and never expires a task by
  itself), and then explicitly dispatched `EXPIRE` by a watchdog
  actor into the EXPIRED terminal state, with its audit history
  printed. Every branch timestamp is a fixed literal or the injected
  screening `now` — the branch reads no wall clock. Demo tests pin
  the screening line, the EXPIRE transition, the fixed timestamps,
  and the EXPIRED end state. Demo and tests only; no behavior change.
- Benchmark coverage for the `PayoutEventDedupe` duplicate-hit hot
  path (repeat `check`/`record` on an already-seen `eventId`) now
  appears in `npm run bench`, with the README Benchmarks table
  refreshed from one real run.
- Benchmark coverage for batch payout webhook building:
  `buildPayoutWebhooks()` over a batch of tasks now appears in
  `npm run bench` alongside the single-build path, with the README
  Benchmarks table refreshed from one real run.
- Benchmark coverage for the payout reconciliation total:
  `totalPaidOut()` over the same fixed batch of 12 PAID tasks as the
  screening paths now appears in `npm run bench`, with a per-iteration
  self-check pinning the returned total to the hand-computed sum of
  the batch's recorded `payoutAmount`s (1986, written out in the bench
  comments), and the README Benchmarks table refreshed from one real
  run.
- Benchmark coverage for watchdog screening: `expiredTasks()` and
  `staleTasks()` over a fixed batch of 12 mixed-state tasks under one
  injected fixed `now` (with per-state dwell budgets) now appear in
  `npm run bench`, with per-iteration self-checks pinning both
  selections to the hand-counted expectations written out in the bench
  comments (4 expired, 4 stale), and the README Benchmarks table
  refreshed from one real run.
- Package discoverability metadata: `package.json` now declares
  `keywords` (`task-lifecycle`, `state-machine`, `event-sourcing`,
  `sla`, `webhooks`, `payments`, `typescript`, `zero-dependency`).

- A pure `replay()` terminal-state derivation in the CLI demo:
  `npm run demo`'s closing event-sourcing replay segment now also
  feeds the NDJSON round-tripped DEMO-001 history to the stateless
  `replay()` function (no instance, no snapshot envelope), prints
  the derived final state (`PAID`), and cross-checks it three ways
  — `replay()` vs the live task's `state` vs the
  `TaskLifecycle.fromHistory()` instance's state — plus pins the
  empty-history `DRAFT` sentinel. The demo's `DemoResult` carries
  the new `replayDerivedState` field; the demo test suite pins the
  derivation, the three-way agreement, and both printed lines
  verbatim (a mutated expectation turns the test red); the golden
  demo output and the README demo description and test count are
  refreshed to match.
- Integer minor-unit denomination for payout amounts (backlog #558):
  `dispatch()` now rejects `payoutAmount`/`quotedAmount` values with
  more than 2 decimal places — a sub-cent value throws
  `invalid dispatch options: … must be a minor-unit amount (at most 2
  decimal places)` before anything is appended, so no amount that
  cannot be stored as integer cents enters the audit trail.
  `totalPaidOut()` accumulates integer minor units via the new exported
  `toMinorUnits()` helper (with `fromMinorUnits()` as its inverse) and
  returns the total in major units, so binary-float error cannot
  accumulate across a batch. Only new writes are gated: the parse side
  deliberately still accepts legacy sub-cent amounts, and a legacy
  webhook payload carrying a float amount still builds and verifies
  (the verify path is untouched); stored fields stay major-unit
  numbers, so no existing amount changes meaning.

### Fixed

- De-flaked the history parser fuzz timing guard: the per-call 50ms
  wall-clock assertion in `historyParserFuzz` could fail under parallel
  load (a 101.6ms scheduler pause on sub-millisecond work). The guard
  now asserts the corpus median against the same 50ms budget, plus a
  1000ms catastrophic worst-case bound, so a systematic per-call
  slowdown still fails while a single pause does not. Tests only; no
  behavior change.
- Corrected the `PayoutWebhookPayload.eventId` JSDoc, which still described
  the retrying delivery layer as future work: `deliverPayoutWebhook` retries
  and `deliverPayoutWebhookToMany` fan-out re-POST the same logical event
  under the same `eventId` today, and receivers deduplicate on it (see
  `PayoutEventDedupe`). Documentation only; no behavior change.
- De-flaked the replay equal-timestamp test: it previously rewrote an
  already-chained history entry's `at` to match its predecessor without
  recomputing the hash chain (`at` is part of the canonical hash
  input), so it only passed when the first two wall-clock dispatches
  happened to land in the same millisecond. The equal timestamps are
  now built through dispatch's `at` injection so the entries are
  chained consistently from birth, and the decreasing-timestamp case
  is built on a hashless legacy history so only the non-decreasing
  rule can reject it. Tests only; no behavior change.
- De-flaked the payout webhook `AbortSignal` tests: aborts are now
  triggered from injected stub events (the stub fetch / sleep being
  called) instead of wall-clock timers racing the delivery attempts.
  Tests only; no behavior change.

### Tests

- Package entry smoke tests: `package.json` `main`/`types` are pinned
  to the real `dist/src/` build layout, every declared entry file is
  asserted to exist after a build, importing through the declared
  main entry is asserted to expose a usable core API, and the README
  Quickstart is asserted to import from that same entry path.

### Documentation

- A `CONTRIBUTING.md` covering prerequisites (Node ≥ 20, npm only),
  setup, the build-then-test flow, the demo/diagram/bench entry
  points, the repository's hard rules, and the pre-submit checks.

### Changed

- `expireOverdueTasks()` now signs its EXPIRE dispatches with the
  `system` actor (backlog #550). The watchdog's audit entries were
  previously anonymous, so a later reader could not tell a
  watchdog-driven expiry apart from a human-driven one; the entries
  now carry the same `system` attribution that `actOnStaleTasks` uses
  for its default ABANDON action. This is a behavior change: any
  reader that pinned `actor === undefined` on executor-produced EXPIRE
  entries must expect `"system"` instead.

### Fixed

- `totalPaidOut()` no longer returns `Infinity` for a legacy giant
  amount (backlog #838, the read-side mirror of escrow #837's
  `settleRelease` overflow fix): a legacy snapshot only checks that
  `payoutAmount` is finite and ≥ 0, so a rehydrated `1e308` entry
  converted to `Infinity` minor units and poisoned the reconciliation
  total. The helper now throws
  `total paid out computation overflowed: inputs too large` after any
  addition that overflows — a single overflowing entry is caught at
  its own addition, and a batch whose individually finite amounts sum
  past the finite range is caught the same way — so no partial total
  is ever returned. Legacy snapshot acceptance is unchanged: old
  audit logs stay readable; only summing them fails, loudly.
  `test/totalPaidOutOverflow.test.ts` pins the legacy-snapshot and
  legacy-history paths, batch-position independence, the
  accumulation-only case, unchanged normal/empty/cent-exact totals,
  large-but-finite amounts, and the non-PAID exclusion.

## [0.1.0]

The only version declared in `package.json`. Entries cover the commit
history from the initial commit (2026-10-02) through 2026-10-10.

### Added

- Task lifecycle state machine (DataQuest reproduction): typed states,
  events, transition table, `allowedEvents` / `isTerminal` helpers.
- SLA deadlines per state with an `isOverdue` helper.
- CLI demo script (`npm run demo`) walking the DRAFT→PAID path, and an
  `npm run diagram` CLI that regenerates/verifies the mermaid state diagram.
- JSON snapshot persistence (`toJSON` / `fromJSON`) with strict validation,
  a snapshot schema version (`v: 1`) with legacy pass-through, and snapshot
  export/restore for the payout dedupe helper.
- Event-sourced replay from the audit history log, and NDJSON history
  export/import for event streams.
- Audit-history SHA-256 hash chain for tamper evidence, with an optional
  keyed HMAC mode.
- Event-level RBAC policy for dispatch.
- Retry and dispute budgets: `TaskLifecycleOptions.maxResubmits` for RESUBMIT
  and a `maxDisputes` appeal-round budget for DISPUTE.
- Watchdog helpers: `expiredTasks`, `staleTasks`, the `expireOverdueTasks()`
  executor, and `actOnStaleTasks()` for stale-task handling.
- Dispatch subscription hooks for notification fan-out, including an
  `onError` observability hook for `subscribe()`, dispatch timestamp
  injection for deterministic audit tests, and dispatch actor/note input
  validation.
- Dispatch idempotency keys, persisted in snapshots.
- Optimistic concurrency via `DispatchOptions.expectedSeq`.
- Settlement support: `payoutRef` reference on dispatch audit entries,
  `payoutAmount` + `totalPaidOut` amount reconciliation,
  `unreconciledPayouts()` screening, `quotedAmount` with payout mismatch
  reconciliation, and opt-in up-front payout-reference enforcement
  (`TaskLifecycleOptions.requirePayoutRef`).
- Payout webhook module: PAYOUT_COMPLETE settlement webhook signing,
  `deliverPayoutWebhook` with retry/backoff, multi-endpoint fan-out
  delivery, multi-secret rotation for verification, opt-in `maxAgeMs`
  freshness and `maxFutureSkewMs` future-timestamp bounds, external
  `AbortSignal` support, and the `PayoutEventDedupe` receiver-side
  eventId deduplication helper.
- Benchmark script (`npm run bench`) for dispatch, replay, chain
  verification, and payout webhooks.

### Fixed

- Freeze the `history` getter against runtime tampering.
- Reject empty/non-string ids in the `TaskLifecycle` constructor.
- Reject empty actors and oversized notes in dispatch/`parseHistory`.
- Reject unknown fields in snapshot and history parsing (fail-closed).
- Keep the webhook backoff timer and the per-attempt timeout timer ref'd
  so an awaited delivery always settles.

### Tests

- Transition-table JSON snapshot plus `allowedEvents`/`isTerminal` coverage.
- Audit history integrity tests (seq increment, from/to chain, ISO
  timestamps).
- Deterministic random-walk invariant tests with a fixed seed.
- A test that executes the README Quickstart code block.
- Seeded fuzz coverage for the history, NDJSON, and snapshot parsers.

### Documentation

- Mermaid state diagram generated from the transition table.
- `SECURITY.md` describing trust boundaries and the caller-trust model.
- README history-entry fields and snapshot shape kept in sync with the code.
- MIT `LICENSE` file; package published to GitHub Packages as the scoped
  `@toniadreal/dataquest-task-lifecycle` package.
